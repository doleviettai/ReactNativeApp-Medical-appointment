import { batchRemindersForOsSchedule } from '@/core/domain/medication-rules';
import type { MedicationReminder } from '@/core/domain/types';

export type NotificationPermissionState = 'granted' | 'denied' | 'unsupported';

interface WebNotificationCtor {
  permission: 'default' | 'granted' | 'denied';
  requestPermission(): Promise<'default' | 'granted' | 'denied'>;
}

const scheduledIds = new Set<string>();

/** Web Notification API adapter (only prompts on user interaction; gracefully handles unsupported browsers). */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  const Notif = (globalThis as { Notification?: WebNotificationCtor }).Notification;
  if (!Notif) return 'unsupported';
  if (Notif.permission === 'granted') return 'granted';
  if (Notif.permission === 'denied') return 'denied';
  try {
    const result = await Notif.requestPermission();
    return result === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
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
