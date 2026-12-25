"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OfflineSyncManager = exports.MAX_BACKOFF_MS = exports.BASE_BACKOFF_MS = exports.DEFAULT_MAX_RETRY_ATTEMPTS = void 0;
exports.computeBackoffMs = computeBackoffMs;
exports.evaluateCheckinQr = evaluateCheckinQr;
exports.buildQrMatrix = buildQrMatrix;
exports.isNetworkError = isNetworkError;
exports.getNextRetryDelayMs = getNextRetryDelayMs;
/**
 * Pure TypeScript Offline-First & Background Sync Engine (R5).
 *
 * Guarantees:
 * - User-isolated cache keys (no cross-account data leaks).
 * - Exponential backoff with max retry cap.
 * - Separates retryable network errors from terminal business errors.
 * - Idempotency keys prevent duplicate records on retry.
 * - Medical conflict policy: never blind LWW; appointments & check-in require server validation.
 */
const appointment_rules_1 = require("../domain/appointment-rules");
const errors_1 = require("../errors");
const storage_1 = require("../storage/storage");
exports.DEFAULT_MAX_RETRY_ATTEMPTS = 5;
exports.BASE_BACKOFF_MS = 2_000;
exports.MAX_BACKOFF_MS = 60_000;
/** Computes exponential backoff delay (ms): 2s, 4s, 8s, 16s, 32s (capped at 60s). */
function computeBackoffMs(attempts, baseMs = exports.BASE_BACKOFF_MS, maxMs = exports.MAX_BACKOFF_MS) {
    const safeAttempt = Math.max(1, Math.floor(attempts));
    return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
}
/**
 * Validates whether an offline QR check-in code may be shown.
 * - Only valid when previously issued by the server.
 * - Marked invalid if appointment is cancelled/completed/no_show or past expiration.
 */
function evaluateCheckinQr(appointment, slot, now = new Date()) {
    if (!(0, appointment_rules_1.isActive)(appointment.status)) {
        return { valid: false, reason: 'CANCELLED_OR_DONE' };
    }
    if (!appointment.checkin_qr_token) {
        return { valid: false, reason: 'NO_SERVER_TOKEN' };
    }
    const expiresMs = appointment.checkin_qr_expires_at
        ? Date.parse(appointment.checkin_qr_expires_at)
        : (0, appointment_rules_1.slotInstant)(slot, true) + 30 * 60_000;
    if (Number.isFinite(expiresMs) && now.getTime() > expiresMs) {
        return { valid: false, reason: 'EXPIRED' };
    }
    return {
        valid: true,
        token: appointment.checkin_qr_token,
        expiresAt: appointment.checkin_qr_expires_at ?? new Date(expiresMs).toISOString(),
    };
}
/** Deterministic 11x11 binary QR-like visual matrix derived from the server token (for cross-platform RN rendering). */
function buildQrMatrix(token, size = 11) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    const grid = Array.from({ length: size }, () => Array(size).fill(false));
    const setFinder = (r0, c0) => {
        for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) {
                grid[r0 + r][c0 + c] = r === 0 || r === 2 || c === 0 || c === 2 || (r === 1 && c === 1);
            }
        }
    };
    setFinder(0, 0);
    setFinder(0, size - 3);
    setFinder(size - 3, 0);
    let state = hash >>> 0;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            const inFinder = (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);
            if (inFinder)
                continue;
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            grid[r][c] = (state & 1) === 1;
        }
    }
    return grid;
}
function isNetworkError(err) {
    if (err instanceof errors_1.AppError)
        return err.code === 'NETWORK_ERROR';
    if (err instanceof Error) {
        const msg = err.message.toLowerCase();
        return msg.includes('network') || msg.includes('timeout') || msg.includes('offline') || msg.includes('fetch');
    }
    return false;
}
const QUEUE_NS = 'sync_queue';
const PATIENT_BUNDLE_NS = 'patient_bundle';
const DOCTOR_BUNDLE_NS = 'doctor_bundle';
/** Returns milliseconds until the earliest pending item's next_retry_at, or null if none. */
function getNextRetryDelayMs(queue, now = new Date()) {
    let earliestMs = null;
    for (const item of queue) {
        if (item.status !== 'pending' || !item.next_retry_at)
            continue;
        const target = Date.parse(item.next_retry_at);
        if (!Number.isFinite(target))
            continue;
        if (earliestMs === null || target < earliestMs) {
            earliestMs = target;
        }
    }
    if (earliestMs === null)
        return null;
    return Math.max(0, earliestMs - now.getTime());
}
class OfflineSyncManager {
    storage;
    activeRuns = new Map();
    constructor(storage) {
        this.storage = storage;
    }
    async getQueue(userId) {
        return (await (0, storage_1.readJson)(this.storage, (0, storage_1.userScopedKey)(userId, QUEUE_NS))) ?? [];
    }
    async saveQueue(userId, queue) {
        await (0, storage_1.writeJson)(this.storage, (0, storage_1.userScopedKey)(userId, QUEUE_NS), queue);
    }
    /** Enqueues a mutation with idempotency deduplication. */
    async enqueue(input) {
        const queue = await this.getQueue(input.userId);
        const existing = queue.find((q) => q.idempotency_key === input.idempotencyKey);
        if (existing)
            return existing;
        const now = new Date().toISOString();
        const item = {
            id: `sq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            user_id: input.userId,
            idempotency_key: input.idempotencyKey,
            type: input.type,
            payload: input.payload,
            status: 'pending',
            attempts: 0,
            max_attempts: input.maxAttempts ?? exports.DEFAULT_MAX_RETRY_ATTEMPTS,
            next_retry_at: null,
            last_error: null,
            error_kind: null,
            created_at: now,
            updated_at: now,
        };
        queue.push(item);
        await this.saveQueue(input.userId, queue);
        return item;
    }
    /** Flushes eligible pending items in FIFO order with per-user serialization, backoff & error classification. */
    async processQueue(userId, executor, options = {}) {
        const existing = this.activeRuns.get(userId);
        if (existing)
            return existing;
        const run = this.runQueueLocked(userId, executor, options).finally(() => {
            this.activeRuns.delete(userId);
        });
        this.activeRuns.set(userId, run);
        return run;
    }
    async runQueueLocked(userId, executor, options = {}) {
        const now = options.now ?? new Date();
        const queue = await this.getQueue(userId);
        const summary = { processed: 0, synced: 0, failed: 0, deferred: 0 };
        for (const item of queue) {
            if (item.status === 'synced')
                continue;
            if (item.status === 'failed' && !options.forceRetryFailed)
                continue;
            if (item.status === 'failed' && options.forceRetryFailed && item.error_kind === 'business') {
                // Business rule errors (e.g., SLOT_TAKEN) must not be blindly retried.
                continue;
            }
            if (!options.forceRetryFailed &&
                item.next_retry_at &&
                Date.parse(item.next_retry_at) > now.getTime()) {
                summary.deferred++;
                continue;
            }
            item.status = 'syncing';
            item.attempts += 1;
            item.updated_at = now.toISOString();
            summary.processed++;
            try {
                await executor(item);
                item.status = 'synced';
                item.last_error = null;
                item.error_kind = null;
                item.next_retry_at = null;
                item.updated_at = new Date().toISOString();
                summary.synced++;
            }
            catch (err) {
                const network = isNetworkError(err);
                const code = (0, errors_1.errorCode)(err);
                item.last_error = code;
                item.error_kind = network ? 'network' : 'business';
                item.updated_at = new Date().toISOString();
                if (!network || item.attempts >= item.max_attempts) {
                    item.status = 'failed';
                    item.next_retry_at = null;
                    summary.failed++;
                }
                else {
                    item.status = 'pending';
                    const delayMs = computeBackoffMs(item.attempts);
                    item.next_retry_at = new Date(now.getTime() + delayMs).toISOString();
                    summary.deferred++;
                }
            }
        }
        // Re-read latest queue before saving so items enqueued concurrently during execution are never overwritten.
        const latestQueue = await this.getQueue(userId);
        const updatedById = new Map(queue.map((it) => [it.id, it]));
        const mergedQueue = latestQueue.map((it) => updatedById.get(it.id) ?? it);
        await this.saveQueue(userId, mergedQueue);
        return summary;
    }
    async savePatientBundle(bundle) {
        await (0, storage_1.writeJson)(this.storage, (0, storage_1.userScopedKey)(bundle.userId, PATIENT_BUNDLE_NS), bundle);
    }
    async getPatientBundle(userId) {
        return (0, storage_1.readJson)(this.storage, (0, storage_1.userScopedKey)(userId, PATIENT_BUNDLE_NS));
    }
    async saveDoctorBundle(bundle) {
        await (0, storage_1.writeJson)(this.storage, (0, storage_1.userScopedKey)(bundle.userId, DOCTOR_BUNDLE_NS), bundle);
    }
    async getDoctorBundle(userId) {
        return (0, storage_1.readJson)(this.storage, (0, storage_1.userScopedKey)(userId, DOCTOR_BUNDLE_NS));
    }
    /** Clears all cached bundles and queues for a user (must be called on logout). */
    async clearUserData(userId) {
        await (0, storage_1.clearUserScopedStorage)(this.storage, userId);
    }
}
exports.OfflineSyncManager = OfflineSyncManager;
