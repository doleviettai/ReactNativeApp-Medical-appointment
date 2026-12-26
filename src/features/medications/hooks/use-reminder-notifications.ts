import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { MedicationReminder } from '@/core/domain/types';
import { usePatientMedications } from '@/features/medications/hooks/use-medications';
import { useOffline } from '@/shared/offline/offline-context';
import {
  cancelAllMedicationNotifications,
  remindersAreExact,
  requestNotificationPermission,
  syncLocalMedicationNotifications,
} from '@/shared/platform/local-notifications';
import { createOfflineStorage } from '@/shared/platform/offline-storage';
import { useSession } from '@/shared/session/session';

const storage = createOfflineStorage();
const settingKey = (userId: string) => `cc_med_reminders:${userId}`;

/** Keeps the device's medication alarms in step with the prescription while the patient portal is open. */
export function useReminderNotificationSync() {
  const { user } = useSession();
  const { isOnline, patientBundle } = useOffline();
  const { data } = usePatientMedications(user?.id);
  const reminders = !isOnline && patientBundle ? patientBundle.reminders : data?.reminders;

  useEffect(() => {
    if (!user || !reminders) return;
    let active = true;
    const syncAlarms = async () => {
      try {
        const value = await storage.getItem(settingKey(user.id));
        if (active && value === 'on') await syncLocalMedicationNotifications(reminders);
      } catch {
        // Tried again the next time the reminders change or the app opens.
      }
    };
    void syncAlarms();
    // Also covers coming back from the system settings with a new permission.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncAlarms();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [user, reminders]);
}

export type EnableResult =
  | { state: 'granted'; scheduled: number; deferred: number }
  | { state: 'denied' | 'unsupported' | 'error' };

/** On/off switch of the medication alarms on this device. */
export function useReminderNotificationSetting(userId: string | undefined) {
  const [enabled, setEnabled] = useState(false);
  const [exact, setExact] = useState(true);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void storage.getItem(settingKey(userId)).then((value) => active && setEnabled(value === 'on'));
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    let active = true;
    const check = () => {
      remindersAreExact()
        .then((value) => active && setExact(value))
        .catch(() => undefined);
    };
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const enable = useCallback(
    async (reminders: readonly MedicationReminder[]): Promise<EnableResult> => {
      if (!userId) return { state: 'denied' };
      try {
        const state = await requestNotificationPermission();
        if (state !== 'granted') return { state };
        const result = await syncLocalMedicationNotifications(reminders);
        await storage.setItem(settingKey(userId), 'on');
        setEnabled(true);
        return { state, ...result };
      } catch {
        return { state: 'error' };
      }
    },
    [userId],
  );

  const disable = useCallback(async () => {
    if (!userId) return;
    await storage.setItem(settingKey(userId), 'off');
    setEnabled(false);
    await cancelAllMedicationNotifications();
  }, [userId]);

  return { enabled, exact, enable, disable };
}
