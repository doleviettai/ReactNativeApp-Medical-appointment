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
import { isActive, slotInstant } from '../domain/appointment-rules';
import type {
  Appointment,
  OfflineDoctorBundle,
  OfflinePatientBundle,
  SyncMutationType,
  SyncQueueItem,
  TimeSlot,
} from '../domain/types';
import { AppError, errorCode } from '../errors';
import {
  clearUserScopedStorage,
  readJson,
  userScopedKey,
  writeJson,
  type KeyValueStorage,
} from '../storage/storage';

export const DEFAULT_MAX_RETRY_ATTEMPTS = 5;
export const BASE_BACKOFF_MS = 2_000;
export const MAX_BACKOFF_MS = 60_000;

/** Computes exponential backoff delay (ms): 2s, 4s, 8s, 16s, 32s (capped at 60s). */
export function computeBackoffMs(attempts: number, baseMs = BASE_BACKOFF_MS, maxMs = MAX_BACKOFF_MS): number {
  const safeAttempt = Math.max(1, Math.floor(attempts));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
}

export type QrValidity =
  | { valid: true; token: string; expiresAt: string | null }
  | { valid: false; reason: 'NO_SERVER_TOKEN' | 'CANCELLED_OR_DONE' | 'EXPIRED' };

/**
 * Validates whether an offline QR check-in code may be shown.
 * - Only valid when previously issued by the server.
 * - Marked invalid if appointment is cancelled/completed/no_show or past expiration.
 */
export function evaluateCheckinQr(
  appointment: Appointment,
  slot: TimeSlot,
  now: Date = new Date(),
): QrValidity {
  if (!isActive(appointment.status)) {
    return { valid: false, reason: 'CANCELLED_OR_DONE' };
  }
  if (!appointment.checkin_qr_token) {
    return { valid: false, reason: 'NO_SERVER_TOKEN' };
  }
  const expiresMs = appointment.checkin_qr_expires_at
    ? Date.parse(appointment.checkin_qr_expires_at)
    : slotInstant(slot, true) + 30 * 60_000;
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
export function buildQrMatrix(token: string, size = 11): boolean[][] {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const setFinder = (r0: number, c0: number) => {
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
      const inFinder =
        (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);
      if (inFinder) continue;
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      grid[r][c] = (state & 1) === 1;
    }
  }
  return grid;
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof AppError) return err.code === 'NETWORK_ERROR';
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return msg.includes('network') || msg.includes('timeout') || msg.includes('offline') || msg.includes('fetch');
  }
  return false;
}

export type SyncExecutor = (item: SyncQueueItem) => Promise<void>;

export interface SyncRunSummary {
  processed: number;
  synced: number;
  failed: number;
  deferred: number;
}

const QUEUE_NS = 'sync_queue';
const PATIENT_BUNDLE_NS = 'patient_bundle';
const DOCTOR_BUNDLE_NS = 'doctor_bundle';

/** Returns milliseconds until the earliest pending item's next_retry_at, or null if none. */
export function getNextRetryDelayMs(queue: SyncQueueItem[], now: Date = new Date()): number | null {
  let earliestMs: number | null = null;
  for (const item of queue) {
    if (item.status !== 'pending' || !item.next_retry_at) continue;
    const target = Date.parse(item.next_retry_at);
    if (!Number.isFinite(target)) continue;
    if (earliestMs === null || target < earliestMs) {
      earliestMs = target;
    }
  }
  if (earliestMs === null) return null;
  return Math.max(0, earliestMs - now.getTime());
}

export class OfflineSyncManager {
  private readonly activeRuns = new Map<string, Promise<SyncRunSummary>>();

  constructor(private readonly storage: KeyValueStorage) {}

  async getQueue(userId: string): Promise<SyncQueueItem[]> {
    return (await readJson<SyncQueueItem[]>(this.storage, userScopedKey(userId, QUEUE_NS))) ?? [];
  }

  async saveQueue(userId: string, queue: SyncQueueItem[]): Promise<void> {
    await writeJson(this.storage, userScopedKey(userId, QUEUE_NS), queue);
  }

  /** Enqueues a mutation with idempotency deduplication. */
  async enqueue(input: {
    userId: string;
    idempotencyKey: string;
    type: SyncMutationType;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  }): Promise<SyncQueueItem> {
    const queue = await this.getQueue(input.userId);
    const existing = queue.find((q) => q.idempotency_key === input.idempotencyKey);
    if (existing) return existing;

    const now = new Date().toISOString();
    const item: SyncQueueItem = {
      id: `sq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      user_id: input.userId,
      idempotency_key: input.idempotencyKey,
      type: input.type,
      payload: input.payload,
      status: 'pending',
      attempts: 0,
      max_attempts: input.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS,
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
  async processQueue(
    userId: string,
    executor: SyncExecutor,
    options: { now?: Date; forceRetryFailed?: boolean } = {},
  ): Promise<SyncRunSummary> {
    const existing = this.activeRuns.get(userId);
    if (existing) return existing;

    const run = this.runQueueLocked(userId, executor, options).finally(() => {
      this.activeRuns.delete(userId);
    });
    this.activeRuns.set(userId, run);
    return run;
  }

  private async runQueueLocked(
    userId: string,
    executor: SyncExecutor,
    options: { now?: Date; forceRetryFailed?: boolean } = {},
  ): Promise<SyncRunSummary> {
    const now = options.now ?? new Date();
    const queue = await this.getQueue(userId);
    const summary: SyncRunSummary = { processed: 0, synced: 0, failed: 0, deferred: 0 };

    for (const item of queue) {
      if (item.status === 'synced') continue;
      if (item.status === 'failed' && !options.forceRetryFailed) continue;
      if (item.status === 'failed' && options.forceRetryFailed && item.error_kind === 'business') {
        // Business rule errors (e.g., SLOT_TAKEN) must not be blindly retried.
        continue;
      }
      if (
        !options.forceRetryFailed &&
        item.next_retry_at &&
        Date.parse(item.next_retry_at) > now.getTime()
      ) {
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
      } catch (err) {
        const network = isNetworkError(err);
        const code = errorCode(err);
        item.last_error = code;
        item.error_kind = network ? 'network' : 'business';
        item.updated_at = new Date().toISOString();

        if (!network || item.attempts >= item.max_attempts) {
          item.status = 'failed';
          item.next_retry_at = null;
          summary.failed++;
        } else {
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

  async savePatientBundle(bundle: OfflinePatientBundle): Promise<void> {
    await writeJson(this.storage, userScopedKey(bundle.userId, PATIENT_BUNDLE_NS), bundle);
  }

  async getPatientBundle(userId: string): Promise<OfflinePatientBundle | null> {
    return readJson<OfflinePatientBundle>(this.storage, userScopedKey(userId, PATIENT_BUNDLE_NS));
  }

  async saveDoctorBundle(bundle: OfflineDoctorBundle): Promise<void> {
    await writeJson(this.storage, userScopedKey(bundle.userId, DOCTOR_BUNDLE_NS), bundle);
  }

  async getDoctorBundle(userId: string): Promise<OfflineDoctorBundle | null> {
    return readJson<OfflineDoctorBundle>(this.storage, userScopedKey(userId, DOCTOR_BUNDLE_NS));
  }

  /** Clears all cached bundles and queues for a user (must be called on logout). */
  async clearUserData(userId: string): Promise<void> {
    await clearUserScopedStorage(this.storage, userId);
  }
}
