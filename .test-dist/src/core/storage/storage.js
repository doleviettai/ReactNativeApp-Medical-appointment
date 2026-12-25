"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemoryStorage = void 0;
exports.userScopedKey = userScopedKey;
exports.clearUserScopedStorage = clearUserScopedStorage;
exports.readJson = readJson;
exports.writeJson = writeJson;
/** In-memory storage implementation (used in tests and as a safe fallback). */
class MemoryStorage {
    map = new Map();
    async getItem(key) {
        return this.map.get(key) ?? null;
    }
    async setItem(key, value) {
        this.map.set(key, value);
    }
    async removeItem(key) {
        this.map.delete(key);
    }
    async getAllKeys() {
        return [...this.map.keys()];
    }
}
exports.MemoryStorage = MemoryStorage;
const PREFIX = 'cc_offline_v1:';
/** User-isolated cache key so switching accounts on the same device never leaks data. */
function userScopedKey(userId, namespace) {
    return `${PREFIX}${userId}:${namespace}`;
}
async function clearUserScopedStorage(storage, userId) {
    const keys = await storage.getAllKeys();
    const targetPrefix = `${PREFIX}${userId}:`;
    for (const k of keys) {
        if (k.startsWith(targetPrefix)) {
            await storage.removeItem(k);
        }
    }
}
async function readJson(storage, key) {
    const raw = await storage.getItem(key);
    if (!raw)
        return null;
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
async function writeJson(storage, key, value) {
    await storage.setItem(key, JSON.stringify(value));
}
