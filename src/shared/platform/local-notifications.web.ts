import { batchRemindersForOsSchedule } from '@/core/domain/medication-rules';
import type { MedicationReminder } from '@/core/domain/types';

export type NotificationPermissionState = 'granted' | 'denied' | 'unsupported';

/** Browsers cannot schedule a local notification: it only appears while this page stays open. */
export const REMINDERS_NEED_OPEN_APP = true;

interface WebNotificationCtor {
  new (title: string, options?: { body?: string; tag?: string }): unknown;
  permission: 'default' | 'granted' | 'denied';
  requestPermission(): Promise<'default' | 'granted' | 'denied'>;
}

const notificationApi = () => (globalThis as { Notification?: WebNotificationCtor }).Notification;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** setTimeout overflows after about 24 days; later doses are picked up by the next sync. */
const MAX_WAIT_MS = 24 * 3_600_000;

/** Only call from a user action: browsers ignore prompts that open by themselves. */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  const api = notificationApi();
  if (!api) return 'unsupported';
  if (api.permission !== 'default') return api.permission;
  try {
    return (await api.requestPermission()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function remindersAreExact(): Promise<boolean> {
  return true;
}

export async function requestExactReminders(): Promise<void> {}

export async function cancelAllMedicationNotifications(): Promise<void> {
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
}

export async function syncLocalMedicationNotifications(
  reminders: readonly MedicationReminder[],
): Promise<{ scheduled: number; deferred: number }> {
  await cancelAllMedicationNotifications();
  const api = notificationApi();
  if (api?.permission !== 'granted') return { scheduled: 0, deferred: 0 };
  const { batch, remainingCount } = batchRemindersForOsSchedule(reminders, new Date(), 50);
  for (const r of batch) {
    const wait = Date.parse(`${r.scheduled_date}T${r.scheduled_time}:00+07:00`) - Date.now();
    if (wait <= 0 || wait > MAX_WAIT_MS) continue;
    timers.set(
      r.id,
      setTimeout(() => {
        timers.delete(r.id);
        try {
          new api('Đến giờ uống thuốc', { body: [r.medication_name, r.dosage].filter(Boolean).join(' · '), tag: `med-${r.id}` });
        } catch {
          // Mobile browsers only allow notifications from a service worker.
        }
      }, wait),
    );
  }
  return { scheduled: timers.size, deferred: remainingCount + batch.length - timers.size };
}

export function subscribeNotificationTaps(_open: (path: string) => void): () => void {
  return () => {};
}
