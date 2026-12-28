/**
 * Platform-agnostic key-value storage contract (R5: pure TypeScript).
 * Never store JWTs, refresh tokens, or credentials here — only non-secret offline cache & sync queues.
 */
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<string[]>;
}

/** In-memory storage implementation (used in tests and as a safe fallback). */
export class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }

  async getAllKeys(): Promise<string[]> {
    return [...this.map.keys()];
  }
}

const PREFIX = 'cc_offline_v1:';

/** User-isolated cache key so switching accounts on the same device never leaks data. */
export function userScopedKey(userId: string, namespace: string): string {
  return `${PREFIX}${userId}:${namespace}`;
}

export async function clearUserScopedStorage(storage: KeyValueStorage, userId: string): Promise<void> {
  const keys = await storage.getAllKeys();
  const targetPrefix = `${PREFIX}${userId}:`;
  const medReminderKey = `cc_med_reminders:${userId}`;
  for (const k of keys) {
    if (k.startsWith(targetPrefix) || k === medReminderKey) {
      await storage.removeItem(k);
    }
  }
}

export async function readJson<T>(storage: KeyValueStorage, key: string): Promise<T | null> {
  const raw = await storage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeJson<T>(storage: KeyValueStorage, key: string, value: T): Promise<void> {
  await storage.setItem(key, JSON.stringify(value));
}
