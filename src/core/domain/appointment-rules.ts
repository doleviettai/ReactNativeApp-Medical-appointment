/**
 * Business rules for appointments, ported from the web app
 * (client/booking, client/appointments, modules/doctor/workflow + DoctorUI).
 * Status flow: pending → confirmed → (checked in) → (started ⇄ waiting for results) → completed;
 * pending|confirmed → cancelled | no_show. The waiting-room order lives in `queue-rules`.
 */
import { addDays, clinicDate, clinicNow, weekdayOf } from '../utils/format';
import type { Appointment, AppointmentStatus, TimeSlot } from './types';

/** Absolute instant (ms) of a slot's start/end in clinic time (UTC+7). */
export function slotInstant(slot: Pick<TimeSlot, 'slot_date' | 'start_time' | 'end_time'>, end = false): number {
  return Date.parse(`${slot.slot_date}T${end ? slot.end_time : slot.start_time}+07:00`);
}

/** A slot whose start time has passed (booking UI greys these out as "Qua"). */
export function isSlotPast(slot: TimeSlot, now: Date = new Date()): boolean {
  const { date, time } = clinicNow(now);
  if (slot.slot_date !== date) return slot.slot_date < date;
  return slot.start_time.slice(0, 5) <= time;
}

export const isSlotBookable = (slot: TimeSlot, now: Date = new Date()) =>
  !slot.is_booked && !slot.is_locked && !isSlotPast(slot, now);

export function slotsOverlap(a: TimeSlot, b: TimeSlot): boolean {
  return a.slot_date === b.slot_date && a.start_time < b.end_time && a.end_time > b.start_time;
}

export const ACTIVE_STATUSES: readonly AppointmentStatus[] = ['pending', 'confirmed'];
export const isActive = (status: AppointmentStatus) => ACTIVE_STATUSES.includes(status);

/** Patients may cancel while the appointment is pending or confirmed (FR-07). */
export const canPatientCancel = (a: Appointment) => isActive(a.status) && !a.started_at && !a.awaiting_results_at;

/** Within this time of the visit a patient may change the appointment only once. */
export const LATE_CHANGE_HOURS = 24;

/** The clinic cannot keep the current time (doctor absent), so the patient picks a new one without limits. */
export const mustReselect = (a: Appointment, slot: Pick<TimeSlot, 'is_locked'>) =>
  isActive(a.status) && !a.checked_in_at && (!!a.patient_reselect_required || !!a.needs_manual_reschedule || !!slot.is_locked);

export type PatientReschedule =
  /** `late`: this change uses the single one allowed within 24 h. `anyDoctor`: same specialty is enough. */
  | { allowed: true; late: boolean; anyDoctor: boolean }
  | { allowed: false; reason: 'LIMIT' | 'CLOSED' };

/** Whether the patient may move the appointment themselves (server: app_reschedule_my_appointment). */
export function patientReschedule(a: Appointment, slot: TimeSlot, now: Date = new Date()): PatientReschedule {
  if (!isActive(a.status) || a.checked_in_at || a.started_at || a.hold_expires_at) return { allowed: false, reason: 'CLOSED' };
  if (mustReselect(a, slot)) return { allowed: true, late: false, anyDoctor: true };
  const left = slotInstant(slot) - now.getTime();
  if (left <= 0) return { allowed: false, reason: 'CLOSED' };
  const late = left <= LATE_CHANGE_HOURS * 3_600_000;
  if (late && (a.late_reschedule_count ?? 0) >= 1) return { allowed: false, reason: 'LIMIT' };
  return { allowed: true, late, anyDoctor: false };
}

/** The next `count` booking days, starting today (clinic time). */
export function bookingDays(now: Date = new Date(), count = 14) {
  const today = clinicDate(now);
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(today, i);
    return { date, offset: i, weekday: weekdayOf(date) };
  });
}

/** Fine-grained doctor-side stage (adds "waiting", "ongoing" and "awaiting_results" on top of confirmed). */
export type DoctorStage = AppointmentStatus | 'waiting' | 'ongoing' | 'awaiting_results';

export function doctorStage(a: Appointment): DoctorStage {
  if (a.status === 'confirmed' && a.started_at) return 'ongoing';
  if (a.status === 'confirmed' && a.awaiting_results_at) return 'awaiting_results';
  if (a.status === 'confirmed' && a.checked_in_at) return 'waiting';
  return a.status;
}

export interface DoctorActionContext {
  now: Date;
  /** Another appointment of this doctor is currently being examined. */
  otherOngoing: boolean;
}

/** Which workflow actions are currently allowed for an appointment (mirrors AppointmentDetails). */
export function allowedDoctorActions(a: Appointment, slot: TimeSlot, ctx: DoctorActionContext) {
  const today = clinicDate(ctx.now);
  const nowMs = ctx.now.getTime();
  const canStart = slot.slot_date === today && a.status === 'confirmed' && !!a.checked_in_at && !a.started_at;
  return {
    confirm: a.status === 'pending' && !a.hold_expires_at && slotInstant(slot, true) > nowMs,
    check_in: a.status === 'confirmed' && !a.checked_in_at && slot.slot_date === today,
    start: canStart && !ctx.otherOngoing,
    /** Start would be allowed if no other exam were ongoing. */
    startBlocked: canStart && ctx.otherOngoing,
    /** Pauses this examination so the doctor can see someone else; `start` resumes it. */
    await_results: a.status === 'confirmed' && !!a.started_at,
    complete: a.status === 'confirmed' && !!a.started_at,
    no_show: a.status === 'confirmed' && !a.checked_in_at && slotInstant(slot) <= nowMs,
    cancel: isActive(a.status) && !a.started_at && !a.awaiting_results_at,
    save_note: true,
  } satisfies Record<string, boolean>;
}

/** The single primary action shown on list rows (mirrors QuickAction). */
export function quickDoctorAction(a: Appointment, slot: TimeSlot, ctx: DoctorActionContext) {
  const allowed = allowedDoctorActions(a, slot, ctx);
  if (allowed.confirm) return 'confirm' as const;
  if (allowed.check_in) return 'check_in' as const;
  if (allowed.start) return 'start' as const;
  return null;
}
