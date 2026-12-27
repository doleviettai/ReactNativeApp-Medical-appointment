/**
 * Time-slot planning rules shared by the admin "Tạo khung giờ hàng loạt" form and the doctor
 * "Tạo khung giờ khám" form (web: admin/views/Slots.tsx SlotGenerator + doctor/views/ScheduleView.tsx).
 */
import { addDays, clinicNow, weekdayOf } from '../utils/format';
import { slotInstant } from './appointment-rules';
import type { Appointment, SlotDraft, TimeSlot } from './types';

export const SLOT_DURATIONS = [15, 20, 30, 45, 60] as const;
export const SLOT_GAPS = [0, 5, 10, 15] as const;
/** Longest date range one batch may cover (web admin: 2 months). */
export const MAX_RANGE_DAYS = 62;
/** Safety cap per batch so one tap cannot create thousands of rows. */
export const MAX_SLOTS_PER_BATCH = 200;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `HH:mm` (or `HH:mm:ss`) → minutes after midnight; NaN when malformed. */
export function toMinutes(time: string): number {
  const m = HHMM.exec(time.slice(0, 5));
  return m && (time.length === 5 || time.length === 8) ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

/** Minutes after midnight → `HH:mm`. */
export function fromMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export const isTime = (value: string) => Number.isFinite(toMinutes(value)) && value.length === 5;

export interface SlotPlanInput {
  /** `YYYY-MM-DD`. */
  from: string;
  to: string;
  /** 0 = Sunday … 6 = Saturday. */
  weekdays: number[];
  /** `HH:mm`. */
  start: string;
  end: string;
  /** Minutes per slot. */
  duration: number;
  /** Break between consecutive slots (admin form). */
  gap?: number;
  /** Optional rest window that produces no slots (doctor form). */
  rest?: { start: string; end: string } | null;
}

export type SlotPlanError =
  | 'RANGE_INVALID'
  | 'RANGE_PAST'
  | 'RANGE_TOO_LONG'
  | 'NO_WEEKDAY'
  | 'TIME_INVALID'
  | 'TOO_SHORT'
  | 'REST_INVALID'
  | 'TOO_MANY';

export interface PlannedSlot extends SlotDraft {
  /** Overlaps (or starts together with) an existing slot of the same doctor → will be skipped. */
  conflict: boolean;
}

export interface SlotPlan {
  slots: PlannedSlot[];
  /** Slots dropped because they start in the past. */
  skippedPast: number;
  error: SlotPlanError | null;
}

const isIsoDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** Expands the form input into concrete slots and flags conflicts with `existing` (same doctor). */
export function planSlots(input: SlotPlanInput, existing: readonly TimeSlot[], now: Date = new Date()): SlotPlan {
  const empty = (error: SlotPlanError): SlotPlan => ({ slots: [], skippedPast: 0, error });
  const today = clinicNow(now).date;
  if (!isIsoDate(input.from) || !isIsoDate(input.to) || input.to < input.from) return empty('RANGE_INVALID');
  if (input.to < today) return empty('RANGE_PAST');
  if (addDays(input.from, MAX_RANGE_DAYS) < input.to) return empty('RANGE_TOO_LONG');
  if (!input.weekdays.length) return empty('NO_WEEKDAY');
  const start = toMinutes(input.start);
  const end = toMinutes(input.end);
  const step = input.duration + (input.gap ?? 0);
  if (!isTime(input.start) || !isTime(input.end) || end <= start || !Number.isFinite(input.duration) || input.duration <= 0 || !Number.isFinite(step) || step <= 0) {
    return empty('TIME_INVALID');
  }
  if (end - start < input.duration) return empty('TOO_SHORT');
  let rest: [number, number] | null = null;
  if (input.rest) {
    const rs = toMinutes(input.rest.start);
    const re = toMinutes(input.rest.end);
    if (!isTime(input.rest.start) || !isTime(input.rest.end) || re <= rs) return empty('REST_INVALID');
    rest = [rs, re];
  }

  const slots: PlannedSlot[] = [];
  let skippedPast = 0;
  for (let date = input.from; date <= input.to; date = addDays(date, 1)) {
    if (!input.weekdays.includes(weekdayOf(date))) continue;
    for (let m = start; m + input.duration <= end; m += step) {
      if (rest && m < rest[1] && m + input.duration > rest[0]) continue;
      const draft: SlotDraft = { slot_date: date, start_time: fromMinutes(m) + ':00', end_time: fromMinutes(m + input.duration) + ':00' };
      if (slotInstant(draft) <= now.getTime()) {
        skippedPast++;
        continue;
      }
      const conflict = existing.some(
        (s) =>
          s.slot_date === date &&
          (s.start_time === draft.start_time || (s.start_time < draft.end_time && s.end_time > draft.start_time)),
      );
      slots.push({ ...draft, conflict });
      if (slots.length > MAX_SLOTS_PER_BATCH) return { slots, skippedPast, error: 'TOO_MANY' };
    }
  }
  return { slots, skippedPast, error: null };
}

/** Why a slot cannot be deleted, or null when it is free to delete. */
export type SlotLock = 'BOOKED' | 'HAS_HISTORY' | 'PAST' | 'ABSENCE_LOCKED';

export function slotLock(slot: TimeSlot, appointments: readonly Pick<Appointment, 'slot_id'>[], now: Date = new Date()): SlotLock | null {
  if (slot.is_booked) return 'BOOKED';
  if (slot.is_locked) return 'ABSENCE_LOCKED';
  if (appointments.some((a) => a.slot_id === slot.id)) return 'HAS_HISTORY';
  if (slotInstant(slot) <= now.getTime()) return 'PAST';
  return null;
}

/** Monday-based week (7 dates) containing `isoDate`, or just that day. */
export function calendarDates(anchor: string, mode: 'week' | 'day'): string[] {
  if (mode === 'day') return [anchor];
  const monday = addDays(anchor, -((weekdayOf(anchor) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
