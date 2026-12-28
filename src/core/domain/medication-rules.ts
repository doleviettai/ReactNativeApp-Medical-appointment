/**
 * Pure TypeScript domain rules for Medication Reminders & Follow-ups (R5).
 *
 * Key invariants:
 * - Never guesses intake schedule if doctor did not prescribe explicit `intake_times`.
 * - Never schedules reminders past `end_date`.
 * - Batches OS local notifications to respect OS limits (e.g. iOS 64-notification cap).
 * - Follow-up reminder is created 3 days prior to `recommended_date`.
 */
import { AppError } from '../errors';
import { addDays, clinicNow } from '../utils/format';
import type { MedicationReminder, Prescription } from './types';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Generates deterministic medication reminders for an active prescription. */
export function generateRemindersFromPrescription(
  prescription: Prescription,
  timezone = 'Asia/Ho_Chi_Minh',
): MedicationReminder[] {
  if (prescription.status !== 'active') return [];
  const reminders: MedicationReminder[] = [];
  const seen = new Set<string>();

  for (const item of prescription.items) {
    if (!item.medication_name.trim()) throw new AppError('VALIDATION');
    if (!item.intake_times.length || !Number.isInteger(item.duration_days) || item.duration_days <= 0) {
      throw new AppError('PRESCRIPTION_SCHEDULE_INCOMPLETE');
    }
    if (item.duration_days > 365) throw new AppError('VALIDATION');
    for (const t of item.intake_times) {
      if (!HHMM.test(t)) throw new AppError('VALIDATION');
    }

    for (let day = 0; day < item.duration_days; day++) {
      const scheduledDate = addDays(item.start_date, day);
      if (scheduledDate > item.end_date) break;

      for (const time of item.intake_times) {
        const dedupeKey = `${item.id}|${scheduledDate}|${time}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        reminders.push({
          id: `mr-${item.id}-${scheduledDate}-${time.replace(':', '')}`,
          prescription_id: prescription.id,
          prescription_item_id: item.id,
          patient_id: prescription.patient_id,
          medication_name: item.medication_name,
          dosage: item.dosage,
          scheduled_date: scheduledDate,
          scheduled_time: time,
          timezone,
          status: 'pending',
          taken_at: null,
          paused_at: null,
          updated_at: prescription.updated_at,
        });
      }
    }
  }

  return reminders.sort(
    (a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date) ||
      a.scheduled_time.localeCompare(b.scheduled_time),
  );
}

/** Returns the next upcoming pending reminder from `now`, or null if none remain. */
export function nextUpcomingReminder(
  reminders: readonly MedicationReminder[],
  now: Date = new Date(),
): MedicationReminder | null {
  const { date, time } = clinicNow(now);
  const upcoming = reminders
    .filter(
      (r) =>
        r.status === 'pending' &&
        (r.scheduled_date > date || (r.scheduled_date === date && r.scheduled_time >= time)),
    )
    .sort(
      (a, b) =>
        a.scheduled_date.localeCompare(b.scheduled_date) ||
        a.scheduled_time.localeCompare(b.scheduled_time),
    );
  return upcoming[0] ?? null;
}

export interface NotificationBatch {
  batch: MedicationReminder[];
  remainingCount: number;
  hasMoreBatches: boolean;
}

/**
 * Selects up to `maxBatchSize` future pending reminders for OS local notification scheduling
 * so OS scheduling caps (e.g. 64 on iOS) are never exceeded.
 */
export function batchRemindersForOsSchedule(
  reminders: readonly MedicationReminder[],
  now: Date = new Date(),
  maxBatchSize = 50,
): NotificationBatch {
  const { date, time } = clinicNow(now);
  const futurePending = reminders
    .filter(
      (r) =>
        r.status === 'pending' &&
        (r.scheduled_date > date || (r.scheduled_date === date && r.scheduled_time >= time)),
    )
    .sort(
      (a, b) =>
        a.scheduled_date.localeCompare(b.scheduled_date) ||
        a.scheduled_time.localeCompare(b.scheduled_time),
    );

  const batch = futurePending.slice(0, maxBatchSize);
  const remainingCount = Math.max(0, futurePending.length - batch.length);
  return { batch, remainingCount, hasMoreBatches: remainingCount > 0 };
}

/** Updates timezone metadata on active pending reminders when the device timezone changes. */
export function applyTimezoneChange(
  reminders: readonly MedicationReminder[],
  newTimezone: string,
  nowIso: string,
): MedicationReminder[] {
  return reminders.map((r) =>
    r.status === 'pending' ? { ...r, timezone: newTimezone, updated_at: nowIso } : r,
  );
}

/** Follow-up reminder date is always 3 days prior to the recommended follow-up date. */
export function computeFollowUpReminderDate(recommendedDate: string): string {
  return addDays(recommendedDate, -3);
}
