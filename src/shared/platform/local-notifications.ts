import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { batchRemindersForOsSchedule } from '@/core/domain/medication-rules';
import type { MedicationReminder } from '@/core/domain/types';

export type NotificationPermissionState = 'granted' | 'denied' | 'unsupported';

/** Reminders ring even when the app is closed. */
export const REMINDERS_NEED_OPEN_APP = false;

const CHANNEL = 'medication';
const PREFIX = 'med-';
/** iOS keeps at most 64 pending notifications per app. */
const BATCH = 50;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Creates the high-priority channel; returns undefined to use the default channel (iOS, or when creation fails). */
async function ensureChannel(): Promise<string | undefined> {
  if (Platform.OS !== 'android') return undefined;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Nhắc uống thuốc',
      // eslint-disable-next-line import/namespace -- exported at runtime; the lint resolver misses re-exported enums
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 400, 200, 400],
    });
    return CHANNEL;
  } catch {
    // Seen in Expo Go on Android 17: a missed dose reminder is worse than one in the default channel.
    return undefined;
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  // Android 13+ only shows the permission prompt once a channel exists.
  await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  const result = current.granted ? current : await Notifications.requestPermissionsAsync();
  return result.granted ? 'granted' : 'denied';
}

/**
 * Android 14+ turns "Alarms & reminders" off for new apps; without it a reminder can be up to an hour late.
 * Other platforms and versions always deliver on time.
 */
export async function remindersAreExact(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  return (await Notifications.getExactAlarmPermissionsAsync()).granted;
}

/** Opens the system screen where the user allows exact reminders. */
export async function requestExactReminders(): Promise<void> {
  if (Platform.OS === 'android') await Notifications.requestExactAlarmPermissionsAsync();
}

/** Includes how it was scheduled, so reminders are replaced once exact delivery is allowed. */
const identifier = (r: MedicationReminder, exact: boolean) =>
  `${PREFIX}${r.id}-${r.scheduled_date}-${r.scheduled_time}${exact ? '-exact' : ''}`;

async function scheduledMedicationIds(): Promise<string[]> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  return all.map((n) => n.identifier).filter((id) => id.startsWith(PREFIX));
}

// One change at a time, so a sync cannot re-add notifications while sign-out removes them.
let last: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const next = last.then(task, task);
  last = next.catch(() => undefined);
  return next;
}

/** Makes the phone's scheduled notifications match the pending reminders. */
export function syncLocalMedicationNotifications(
  reminders: readonly MedicationReminder[],
): Promise<{ scheduled: number; deferred: number }> {
  return inOrder(async () => {
    const { granted } = await Notifications.getPermissionsAsync();
    if (!granted) return { scheduled: 0, deferred: 0 };
    const channelId = await ensureChannel();
    const { batch, remainingCount } = batchRemindersForOsSchedule(reminders, new Date(), BATCH);
    const exact = await remindersAreExact();
    const wanted = new Map(batch.map((r) => [identifier(r, exact), r]));
    const existing = new Set(await scheduledMedicationIds());

    for (const id of existing) {
      if (!wanted.has(id)) await Notifications.cancelScheduledNotificationAsync(id);
    }
    for (const [id, r] of wanted) {
      // Clinic time is always Vietnam time, whatever the phone's time zone is.
      const date = new Date(`${r.scheduled_date}T${r.scheduled_time}:00+07:00`);
      if (existing.has(id) || date.getTime() <= Date.now()) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: id,
        content: {
          title: 'Đến giờ uống thuốc',
          body: [r.medication_name, r.dosage].filter(Boolean).join(' · '),
          sound: true,
          data: { url: '/client/medications' },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, ...(channelId ? { channelId } : {}), delivery: 'alarmClock' },
      });
    }
    return { scheduled: wanted.size, deferred: remainingCount };
  });
}

export function cancelAllMedicationNotifications(): Promise<void> {
  return inOrder(async () => {
    for (const id of await scheduledMedicationIds()) await Notifications.cancelScheduledNotificationAsync(id);
  });
}

/** Calls `open` with the in-app path when the user taps a notification (also the tap that started the app). */
export function subscribeNotificationTaps(open: (path: string) => void): () => void {
  const handle = (response: Notifications.NotificationResponse | null) => {
    const url = response?.notification.request.content.data?.url;
    if (typeof url !== 'string') return;
    Notifications.clearLastNotificationResponse();
    open(url);
  };
  handle(Notifications.getLastNotificationResponse());
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
}
