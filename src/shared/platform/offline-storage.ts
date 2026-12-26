import Storage from 'expo-sqlite/kv-store';

import type { KeyValueStorage } from '@/core/storage/storage';

/** Native storage for the offline cache, the sync queue and device settings. It survives closing the app. */
export function createOfflineStorage(): KeyValueStorage {
  return Storage;
}
