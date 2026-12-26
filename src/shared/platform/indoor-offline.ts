import { env } from '@/core/config/env';
import { connectSavedIndoorMaps, type SavedIndoorMaps } from '@/core/data/indoor-repository';
import { createOfflineStorage } from '@/shared/platform/offline-storage';

/** One entry per Supabase project: branch ids such as `b1` exist in more than one of them. */
const KEY = `cliniccare:indoor-maps:${env.supabaseUrl}`;

let connected = false;

/** Supabase mode: keeps the last published map of each opened branch for use without a connection. */
export async function connectOfflineIndoorMaps(): Promise<void> {
  if (connected) return;
  connected = true;
  const storage = createOfflineStorage();
  let stored: SavedIndoorMaps = {};
  try {
    stored = JSON.parse((await storage.getItem(KEY)) ?? '{}') as SavedIndoorMaps;
  } catch {
    // Unreadable copy: the next download replaces it.
  }
  connectSavedIndoorMaps(stored, (maps) => {
    void Promise.resolve(storage.setItem(KEY, JSON.stringify(maps))).catch(() => undefined);
  });
}
