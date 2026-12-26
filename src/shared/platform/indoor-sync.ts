import {
  applySyncedIndoorSnapshot,
  registerIndoorPersistListener,
  type IndoorSyncSnapshot,
} from '@/core/data/indoor-repository';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

const INDOOR_CACHE_KEY = 'cliniccare:central:indoor-maps:v1';
const storage = createOfflineStorage();

let initialized = false;
let lastSyncedAtIso: string | null = null;

export function getIndoorOfflineSyncedAt(): string | null {
  return lastSyncedAtIso;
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
