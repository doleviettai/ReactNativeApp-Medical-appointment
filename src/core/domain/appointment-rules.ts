/**
 * Business rules for appointments, ported from the web app
 * (client/booking, client/appointments, modules/doctor/workflow + DoctorUI).
 * Status flow: pending → confirmed → (checked in) → (started) → completed; pending|confirmed → cancelled | no_show.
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
export const canPatientCancel = (a: Appointment) => isActive(a.status) && !a.started_at;

/** The next `count` booking days, starting today (clinic time). */
export function bookingDays(now: Date = new Date(), count = 14) {
  const today = clinicDate(now);
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(today, i);
    return { date, offset: i, weekday: weekdayOf(date) };
  });
}

/** Fine-grained doctor-side stage (adds "waiting" and "ongoing" on top of confirmed). */
export type DoctorStage = AppointmentStatus | 'waiting' | 'ongoing';

export function doctorStage(a: Appointment): DoctorStage {
  if (a.status === 'confirmed' && a.started_at) return 'ongoing';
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
    confirm: a.status === 'pending' && slotInstant(slot, true) > nowMs,
    check_in: a.status === 'confirmed' && !a.checked_in_at && slot.slot_date === today,
    start: canStart && !ctx.otherOngoing,
    /** Start would be allowed if no other exam were ongoing. */
    startBlocked: canStart && ctx.otherOngoing,
    complete: a.status === 'confirmed' && !!a.started_at,
    no_show: a.status === 'confirmed' && !a.checked_in_at && slotInstant(slot) <= nowMs,
    cancel: isActive(a.status) && !a.started_at,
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

/** Today's queue: checked-in, not finished; ongoing first, then by check-in time. */
export function sortQueue<T extends { appointment: Appointment; slot: TimeSlot }>(items: T[], now: Date = new Date()): T[] {
  const today = clinicDate(now);
  return items
    .filter((i) => i.appointment.status === 'confirmed' && i.appointment.checked_in_at && i.slot.slot_date === today)
    .sort(
      (x, y) =>
        Number(!!y.appointment.started_at) - Number(!!x.appointment.started_at) ||
        (x.appointment.checked_in_at ?? '').localeCompare(y.appointment.checked_in_at ?? '') ||
        slotInstant(x.slot) - slotInstant(y.slot),
    );
}
