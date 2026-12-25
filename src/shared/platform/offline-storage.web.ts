import { MemoryStorage, type KeyValueStorage } from '@/core/storage/storage';

const DB_NAME = 'ClinicCareOfflineDB';
const STORE_NAME = 'kv';

interface IdbLike {
  open(name: string, version: number): IDBOpenDBRequest;
}

class IndexedDbStorage implements KeyValueStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly fallback = new MemoryStorage();

  private openDb(): Promise<IDBDatabase | null> {
    const idb = (globalThis as { indexedDB?: IdbLike }).indexedDB;
    if (!idb) return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        try {
          const req = idb.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => {
            this.dbPromise = null;
            reject(req.error);
          };
          req.onblocked = () => {
            this.dbPromise = null;
            reject(new Error('IndexedDB open blocked'));
          };
        } catch (err) {
          this.dbPromise = null;
          reject(err);
        }
      });
    }
    return this.dbPromise.catch(() => {
      this.dbPromise = null;
      return null;
    });
  }

  async getItem(key: string): Promise<string | null> {
    const db = await this.openDb();
    if (!db) return this.fallback.getItem(key);
    try {
      return await new Promise<string | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
        req.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      });
    } catch {
      this.dbPromise = null;
      return this.fallback.getItem(key);
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.setItem(key, value);
      return;
    }
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      if (!ok) await this.fallback.setItem(key, value);
    } catch {
      this.dbPromise = null;
      await this.fallback.setItem(key, value);
    }
  }

  async removeItem(key: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.removeItem(key);
      return;
    }
    try {
      const ok = await new Promise<boolean>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      if (!ok) await this.fallback.removeItem(key);
    } catch {
      this.dbPromise = null;
      await this.fallback.removeItem(key);
    }
  }

  async getAllKeys(): Promise<string[]> {
    const db = await this.openDb();
    if (!db) return this.fallback.getAllKeys();
    try {
      return await new Promise<string[]>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAllKeys();
        req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
        req.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      });
    } catch {
      this.dbPromise = null;
      return this.fallback.getAllKeys();
    }
  }
}

/** Web offline storage adapter backed by IndexedDB (with automatic MemoryStorage fallback). */
export function createOfflineStorage(): KeyValueStorage {
  return new IndexedDbStorage();
}
