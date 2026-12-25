import { MemoryStorage, type KeyValueStorage } from '@/core/storage/storage';

/**
 * Native offline storage adapter.
 * Uses MemoryStorage by default (zero extra native binary dependency, works in Expo Go).
 * Replace with `expo-sqlite` or `react-native-mmkv` when building a custom dev client.
 * Never store JWTs or refresh tokens here (use `expo-secure-store` for credentials).
 */
export function createOfflineStorage(): KeyValueStorage {
  return new MemoryStorage();
}
