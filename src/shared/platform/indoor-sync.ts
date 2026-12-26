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
const storage = createOfflineStorage();

let initialized = false;
let lastSyncedAtIso: string | null = null;

export function getIndoorOfflineSyncedAt(branchId: string): string | null {
  return isRemote() ? indoorMapSavedAt(branchId) : lastSyncedAtIso;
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
  if (!initialized) {
    initialized = true;
    registerIndoorPersistListener(async (snapshot) => {
      lastSyncedAtIso = snapshot.syncedAt;
      try {
        await storage.setItem(INDOOR_CACHE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota errors
      }
    });
  }
  void hydrateIndoorMaps();
  return () => {};
}
