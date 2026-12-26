import {
  applySyncedBranchSnapshot,
  registerBranchPersistListener,
  type BranchSyncSnapshot,
} from '@/core/data/branch-repository';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

const CENTRAL_BRANCHES_KEY = 'cliniccare:central:branches:v1';
const storage = createOfflineStorage();

let initialized = false;

/**
 * Native centralized branch sync adapter.
 * Hydrates the latest persisted clinic locations on app startup / foreground / reconnect,
 * and persists every Admin update so all roles read the same latest coordinates.
 */
export async function hydrateBranchLocations(): Promise<boolean> {
  try {
    const raw = await storage.getItem(CENTRAL_BRANCHES_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<BranchSyncSnapshot>;
    return applySyncedBranchSnapshot(parsed);
  } catch {
    return false;
  }
}

export function initBranchLocationSync(): () => void {
  if (!initialized) {
    initialized = true;
    registerBranchPersistListener(async (snapshot) => {
      try {
        await storage.setItem(CENTRAL_BRANCHES_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota errors
      }
    });
  }
  void hydrateBranchLocations();
  return () => {
    // Native listener stays registered for app lifetime
  };
}
