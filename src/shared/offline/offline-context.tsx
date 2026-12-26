import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import {
  executeSyncQueueItem,
  fetchDoctorOfflineBundle,
  fetchPatientOfflineBundle,
} from '@/core/data/offline-repository';
import { subscribe as subscribeDb } from '@/core/data/clinic-repository';
import { refreshRemote } from '@/core/data/remote';
import type {
  OfflineDoctorBundle,
  OfflinePatientBundle,
  SyncMutationType,
  SyncQueueItem,
} from '@/core/domain/types';
import { getNextRetryDelayMs, OfflineSyncManager } from '@/core/offline/sync-engine';
import { hydrateBranchLocations, initBranchLocationSync } from '@/shared/platform/branch-sync';
import { initIndoorMapSync } from '@/shared/platform/indoor-sync';
import { getInitialOnlineState, subscribeNetworkStatus } from '@/shared/platform/network';
import { createOfflineStorage } from '@/shared/platform/offline-storage';
import { useSession } from '@/shared/session/session';

interface OfflineContextValue {
  /** Effective connectivity state (respects simulated offline mode too). */
  isOnline: boolean;
  /** Pretends to be offline; only offered with demo data (see SyncStatusBanner). */
  simulatedOffline: boolean;
  setSimulatedOffline: (offline: boolean) => void;
  syncing: boolean;
  lastSyncedAt: string | null;
  queue: SyncQueueItem[];
  patientBundle: OfflinePatientBundle | null;
  doctorBundle: OfflineDoctorBundle | null;
  syncNow: (forceRetryFailed?: boolean) => Promise<void>;
  enqueueMutation: (input: {
    idempotencyKey: string;
    type: SyncMutationType;
    payload: Record<string, unknown>;
  }) => Promise<SyncQueueItem | null>;
}

const OfflineContext = createContext<OfflineContextValue | null>(null);

const storage = createOfflineStorage();
const manager = new OfflineSyncManager(storage);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const nativeOnline = useSyncExternalStore(
    (onStoreChange) => subscribeNetworkStatus(() => onStoreChange()),
    getInitialOnlineState,
    () => true,
  );
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [patientBundle, setPatientBundle] = useState<OfflinePatientBundle | null>(null);
  const [doctorBundle, setDoctorBundle] = useState<OfflineDoctorBundle | null>(null);

  const prevUserIdRef = useRef<string | null>(null);
  const activeUserIdRef = useRef<string | null>(user?.id ?? null);
  const syncInFlightRef = useRef(false);
  const isOnline = nativeOnline && !simulatedOffline;
  const isOnlineRef = useRef(isOnline);
  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);
  useEffect(() => {
    activeUserIdRef.current = user?.id ?? null;
  }, [user]);

  // Initialize centralized clinic branch & indoor map persistence & realtime sync on app start
  useEffect(() => {
    const stopBranch = initBranchLocationSync();
    const stopIndoor = initIndoorMapSync();
    return () => {
      stopBranch();
      stopIndoor();
    };
  }, []);

  // Load cached data when user logs in; purge previous user's cache when logging out / switching accounts
  useEffect(() => {
    const prevId = prevUserIdRef.current;
    const nextId = user?.id ?? null;
    if (prevId && prevId !== nextId) {
      void manager.clearUserData(prevId);
      setQueue([]);
      setPatientBundle(null);
      setDoctorBundle(null);
      setLastSyncedAt(null);
    }
    prevUserIdRef.current = nextId;

    if (!user) return;
    let cancelled = false;
    (async () => {
      const [cachedQueue, pBundle, dBundle] = await Promise.all([
        manager.getQueue(user.id),
        user.role === 'patient' ? manager.getPatientBundle(user.id) : Promise.resolve(null),
        user.role === 'doctor' ? manager.getDoctorBundle(user.id) : Promise.resolve(null),
      ]);
      if (cancelled || activeUserIdRef.current !== user.id) return;
      setQueue(cachedQueue);
      setPatientBundle(pBundle);
      setDoctorBundle(dBundle);
      setLastSyncedAt(pBundle?.syncedAt ?? dBundle?.syncedAt ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const syncNow = useCallback(
    async (forceRetryFailed = false) => {
      if (!user || !isOnlineRef.current || syncInFlightRef.current) return;
      const syncUserId = user.id;
      const syncUserRole = user.role;
      syncInFlightRef.current = true;
      setSyncing(true);
      try {
        await hydrateBranchLocations();
        await manager.processQueue(
          syncUserId,
          (item) => executeSyncQueueItem(item, isOnlineRef.current),
          { forceRetryFailed },
        );
        if (activeUserIdRef.current !== syncUserId) return;
        const updatedQueue = await manager.getQueue(syncUserId);
        if (activeUserIdRef.current !== syncUserId) return;
        setQueue(updatedQueue);

        if (syncUserRole === 'patient') {
          const bundle = await fetchPatientOfflineBundle(syncUserId);
          if (activeUserIdRef.current !== syncUserId) return;
          await manager.savePatientBundle(bundle);
          setPatientBundle(bundle);
          setLastSyncedAt(bundle.syncedAt);
        } else if (syncUserRole === 'doctor') {
          const bundle = await fetchDoctorOfflineBundle(syncUserId);
          if (activeUserIdRef.current !== syncUserId) return;
          await manager.saveDoctorBundle(bundle);
          setDoctorBundle(bundle);
          setLastSyncedAt(bundle.syncedAt);
        } else {
          setLastSyncedAt(new Date().toISOString());
        }
      } catch {
        // No connection or server error: keep the last saved copy; the next trigger syncs again.
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [user],
  );

  // Back online: screens that failed or show old data reload by themselves.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (isOnline && wasOffline.current) refreshRemote();
    wasOffline.current = !isOnline;
  }, [isOnline]);

  // Auto-sync when connectivity returns or user changes while online
  useEffect(() => {
    if (!user || !isOnline) return;
    const timer = setTimeout(() => void syncNow(false), 0);
    return () => clearTimeout(timer);
  }, [user, isOnline, syncNow]);

  // Schedule automatic retry when deferred items reach their next_retry_at backoff timestamp
  useEffect(() => {
    if (!user || !isOnline) return;
    const delayMs = getNextRetryDelayMs(queue);
    if (delayMs === null) return;
    const timer = setTimeout(() => {
      if (isOnlineRef.current && activeUserIdRef.current === user.id) {
        void syncNow(false);
      }
    }, delayMs + 50);
    return () => clearTimeout(timer);
  }, [user, isOnline, queue, syncNow]);

  // Auto-sync when app returns to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && user && isOnlineRef.current) {
        void syncNow(false);
      }
    });
    return () => sub.remove();
  }, [user, syncNow]);

  // Refresh cached bundle when repository emits a change while online (avoid recursive triggers during syncNow)
  useEffect(() => {
    if (!user) return;
    return subscribeDb(() => {
      if (isOnlineRef.current && !syncInFlightRef.current) {
        void syncNow(false);
      }
    });
  }, [user, syncNow]);

  const enqueueMutation = useCallback(
    async (input: { idempotencyKey: string; type: SyncMutationType; payload: Record<string, unknown> }) => {
      if (!user) return null;
      const item = await manager.enqueue({ userId: user.id, ...input });
      const updated = await manager.getQueue(user.id);
      setQueue(updated);
      if (isOnlineRef.current) {
        void syncNow(false);
      }
      return item;
    },
    [user, syncNow],
  );

  const value = useMemo<OfflineContextValue>(
    () => ({
      isOnline,
      simulatedOffline,
      setSimulatedOffline,
      syncing,
      lastSyncedAt,
      queue,
      patientBundle,
      doctorBundle,
      syncNow,
      enqueueMutation,
    }),
    [
      isOnline,
      simulatedOffline,
      syncing,
      lastSyncedAt,
      queue,
      patientBundle,
      doctorBundle,
      syncNow,
      enqueueMutation,
    ],
  );

  return <OfflineContext value={value}>{children}</OfflineContext>;
}

export function useOffline(): OfflineContextValue {
  const ctx = use(OfflineContext);
  if (!ctx) throw new Error('useOffline must be used inside <OfflineProvider>');
  return ctx;
}
