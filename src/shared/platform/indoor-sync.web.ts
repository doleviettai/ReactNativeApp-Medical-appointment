import {
  applySyncedIndoorSnapshot,
  indoorMapSavedAt,
  registerIndoorPersistListener,
  type IndoorSyncSnapshot,
} from '@/core/data/indoor-repository';
import { isRemote } from '@/core/data/remote';
import { connectOfflineIndoorMaps } from '@/shared/platform/indoor-offline';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

const INDOOR_CACHE_KEY = 'cliniccare:central:indoor-maps:v1';
const CHANNEL_NAME = 'cliniccare-indoor-map-sync';
const storage = createOfflineStorage();

interface BroadcastChannelLike {
  postMessage(msg: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  close(): void;
}

type BroadcastChannelCtor = new (name: string) => BroadcastChannelLike;

let channel: BroadcastChannelLike | null = null;
let initialized = false;
let lastSyncedAtIso: string | null = null;

export function getIndoorOfflineSyncedAt(branchId: string): string | null {
  return isRemote() ? indoorMapSavedAt(branchId) : lastSyncedAtIso;
}

function getChannel(): BroadcastChannelLike | null {
  if (channel) return channel;
  const Ctor = (globalThis as { BroadcastChannel?: BroadcastChannelCtor }).BroadcastChannel;
  if (!Ctor) return null;
  try {
    channel = new Ctor(CHANNEL_NAME);
    return channel;
  } catch {
    return null;
  }
}

export async function hydrateIndoorMaps(): Promise<boolean> {
  try {
    const raw = await storage.getItem(INDOOR_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<IndoorSyncSnapshot>;
    if (parsed.syncedAt) lastSyncedAtIso = parsed.syncedAt;
    return applySyncedIndoorSnapshot(parsed);
  } catch {
    return false;
  }
}

export function initIndoorMapSync(): () => void {
  // Everything below shares demo data between tabs and restarts; with Supabase the server does that.
  if (isRemote()) {
    void connectOfflineIndoorMaps();
    return () => {};
  }
  const ch = getChannel();
  if (ch) {
    ch.onmessage = (ev) => {
      const data = ev.data as { type?: string; snapshot?: Partial<IndoorSyncSnapshot> } | null;
      if (data?.type === 'INDOOR_MAP_UPDATED' && data.snapshot) {
        if (data.snapshot.syncedAt) lastSyncedAtIso = data.snapshot.syncedAt;
        applySyncedIndoorSnapshot(data.snapshot);
      }
    };
  }

  if (!initialized) {
    initialized = true;
    registerIndoorPersistListener(async (snapshot) => {
      lastSyncedAtIso = snapshot.syncedAt;
      try {
        await storage.setItem(INDOOR_CACHE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage errors
      }
      try {
        getChannel()?.postMessage({ type: 'INDOOR_MAP_UPDATED', snapshot });
      } catch {
        // Ignore broadcast errors
      }
    });
  }

  void hydrateIndoorMaps();
  return () => {};
}
