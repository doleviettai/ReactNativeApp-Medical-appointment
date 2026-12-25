"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateRemindersFromPrescription = generateRemindersFromPrescription;
exports.nextUpcomingReminder = nextUpcomingReminder;
exports.batchRemindersForOsSchedule = batchRemindersForOsSchedule;
exports.applyTimezoneChange = applyTimezoneChange;
exports.computeFollowUpReminderDate = computeFollowUpReminderDate;
/**
 * Pure TypeScript domain rules for Medication Reminders & Follow-ups (R5).
 *
 * Key invariants:
 * - Never guesses intake schedule if doctor did not prescribe explicit `intake_times`.
 * - Never schedules reminders past `end_date`.
 * - Batches OS local notifications to respect OS limits (e.g. iOS 64-notification cap).
 * - Follow-up reminder is created 3 days prior to `recommended_date`.
 */
const errors_1 = require("../errors");
const format_1 = require("../utils/format");
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Generates deterministic medication reminders for an active prescription. */
function generateRemindersFromPrescription(prescription, timezone = 'Asia/Ho_Chi_Minh') {
    if (prescription.status !== 'active')
        return [];
    const reminders = [];
    const seen = new Set();
    for (const item of prescription.items) {
        if (!item.intake_times.length || item.duration_days <= 0) {
            throw new errors_1.AppError('PRESCRIPTION_SCHEDULE_INCOMPLETE');
        }
        for (const t of item.intake_times) {
            if (!HHMM.test(t))
                throw new errors_1.AppError('VALIDATION');
        }
        for (let day = 0; day < item.duration_days; day++) {
            const scheduledDate = (0, format_1.addDays)(item.start_date, day);
            if (scheduledDate > item.end_date)
                break;
            for (const time of item.intake_times) {
                const dedupeKey = `${item.id}|${scheduledDate}|${time}`;
                if (seen.has(dedupeKey))
                    continue;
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
    return reminders.sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) ||
        a.scheduled_time.localeCompare(b.scheduled_time));
}
/** Returns the next upcoming pending reminder from `now`, or null if none remain. */
function nextUpcomingReminder(reminders, now = new Date()) {
    const { date, time } = (0, format_1.clinicNow)(now);
    const upcoming = reminders
        .filter((r) => r.status === 'pending' &&
        (r.scheduled_date > date || (r.scheduled_date === date && r.scheduled_time >= time)))
        .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) ||
        a.scheduled_time.localeCompare(b.scheduled_time));
    return upcoming[0] ?? null;
}
/**
 * Selects up to `maxBatchSize` future pending reminders for OS local notification scheduling
 * so OS scheduling caps (e.g. 64 on iOS) are never exceeded.
 */
function batchRemindersForOsSchedule(reminders, now = new Date(), maxBatchSize = 50) {
    const { date, time } = (0, format_1.clinicNow)(now);
    const futurePending = reminders
        .filter((r) => r.status === 'pending' &&
        (r.scheduled_date > date || (r.scheduled_date === date && r.scheduled_time >= time)))
        .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) ||
        a.scheduled_time.localeCompare(b.scheduled_time));
    const batch = futurePending.slice(0, maxBatchSize);
    const remainingCount = Math.max(0, futurePending.length - batch.length);
    return { batch, remainingCount, hasMoreBatches: remainingCount > 0 };
}
/** Updates timezone metadata on active pending reminders when the device timezone changes. */
function applyTimezoneChange(reminders, newTimezone, nowIso) {
    return reminders.map((r) => r.status === 'pending' ? { ...r, timezone: newTimezone, updated_at: nowIso } : r);
}
/** Follow-up reminder date is always 3 days prior to the recommended follow-up date. */
function computeFollowUpReminderDate(recommendedDate) {
    return (0, format_1.addDays)(recommendedDate, -3);
}
