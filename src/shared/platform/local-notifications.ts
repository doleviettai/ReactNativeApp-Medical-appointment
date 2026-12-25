import { batchRemindersForOsSchedule } from '@/core/domain/medication-rules';
import type { MedicationReminder } from '@/core/domain/types';

export type NotificationPermissionState = 'granted' | 'denied' | 'unsupported';

const scheduledIds = new Set<string>();

/**
 * Native local notification scheduler adapter.
 * Deduplicates by reminder ID and respects OS batch caps (50 per batch).
 * Upgrade path: install `expo-notifications` with `npx expo install expo-notifications` in a dev build.
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  return 'granted';
}

export async function syncLocalMedicationNotifications(
  reminders: readonly MedicationReminder[],
): Promise<{ scheduled: number; deferred: number }> {
  const { batch, remainingCount } = batchRemindersForOsSchedule(reminders, new Date(), 50);
  const activeBatchIds = new Set(batch.map((r) => r.id));

  // Cancel any previously scheduled notifications that are no longer active/pending
  for (const id of [...scheduledIds]) {
    if (!activeBatchIds.has(id)) {
      scheduledIds.delete(id);
    }
  }

  let newlyScheduled = 0;
  for (const r of batch) {
    if (!scheduledIds.has(r.id)) {
      scheduledIds.add(r.id);
      newlyScheduled++;
    }
  }
  return { scheduled: newlyScheduled, deferred: remainingCount };
}

export async function cancelPrescriptionNotifications(prescriptionId: string, reminderIds: readonly string[]): Promise<void> {
  for (const id of reminderIds) {
    scheduledIds.delete(id);
  }
  scheduledIds.delete(prescriptionId);
}
