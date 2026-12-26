/**
 * Waiting-room order. The server stores each patient's turn at check-in (trigger `app_set_queue_turn`
 * in supabase/setup/02_app_features.sql); the demo data uses `queueTurn` below. Keep both in step.
 *
 * Call order: emergencies (by arrival) → legal priority groups → everyone else, by appointment time.
 */
import { ageOf, clinicDate } from '../utils/format';
import { slotInstant } from './appointment-rules';
import type { Appointment, PriorityLevel, PriorityReason, TimeSlot } from './types';

/** Someone who paid before the visit keeps their turn when at most this late. */
export const PREPAID_GRACE_MINUTES = 15;
/** A late patient goes behind everyone already present whose turn comes within this time. */
export const LATE_WINDOW_MINUTES = 30;

const MINUTE = 60_000;
const LEVEL: Record<PriorityLevel, number> = { emergency: 2, priority: 1, normal: 0 };

/** Groups staff can pick; `child` and `elderly` also follow from the date of birth. */
export const PRIORITY_REASONS = ['child', 'elderly', 'pregnant', 'disability', 'merit'] as const satisfies readonly PriorityReason[];

/** Priority that follows from the date of birth alone: under 6 or from 75 years old. */
export function agePriority(dateOfBirth: string, now: Date = new Date()): Extract<PriorityReason, 'child' | 'elderly'> | null {
  const age = ageOf(dateOfBirth, now);
  if (age === null) return null;
  return age < 6 ? 'child' : age >= 75 ? 'elderly' : null;
}

export const isWaiting = (a: Appointment) =>
  a.status === 'confirmed' && !!a.checked_in_at && !a.started_at && !a.awaiting_results_at;

export const isAwaitingResults = (a: Appointment) =>
  a.status === 'confirmed' && !a.started_at && !!a.awaiting_results_at;

/** Paid before the appointment time. Paying at the desk after arriving late does not count. */
export const isPrepaid = (a: Appointment, start: number) => !!a.fee_paid_at && Date.parse(a.fee_paid_at) <= start;

/** When an arriving patient's turn comes (ms). `waitingTurns`: turns of the doctor's patients already waiting today. */
export function queueTurn(a: Appointment, slot: TimeSlot, arrivedAt: number, waitingTurns: readonly number[]): number {
  const start = slotInstant(slot);
  const minute = Math.floor(arrivedAt / MINUTE) * MINUTE;
  if (minute <= start + (isPrepaid(a, start) ? PREPAID_GRACE_MINUTES * MINUTE : 0)) return start;
  const ahead = waitingTurns.filter((t) => t <= arrivedAt + LATE_WINDOW_MINUTES * MINUTE);
  return Math.max(arrivedAt, ...ahead) + 1000;
}

type Queued = { appointment: Appointment; slot: TimeSlot };

const turnOf = ({ appointment: a }: Queued) =>
  Date.parse((a.priority === 'emergency' ? a.checked_in_at : (a.queue_at ?? a.checked_in_at)) ?? '');

export const compareTurns = (x: Queued, y: Queued) =>
  LEVEL[y.appointment.priority ?? 'normal'] - LEVEL[x.appointment.priority ?? 'normal'] ||
  turnOf(x) - turnOf(y) ||
  Number(x.appointment.id) - Number(y.appointment.id);

const isToday = (now: Date) => {
  const today = clinicDate(now);
  return (i: Queued) => i.slot.slot_date === today;
};

/** Today's queue of one doctor: the patient being examined, then the waiting patients in call order. */
export function sortQueue<T extends Queued>(items: readonly T[], now: Date = new Date()): T[] {
  const list = items.filter(isToday(now));
  return [
    ...list.filter((i) => i.appointment.status === 'confirmed' && !!i.appointment.started_at),
    ...list.filter((i) => isWaiting(i.appointment)).sort(compareTurns),
  ];
}

/** Today's patients whose examination is paused until results arrive, longest wait first. */
export function awaitingResults<T extends Queued>(items: readonly T[], now: Date = new Date()): T[] {
  return items
    .filter(isToday(now))
    .filter((i) => isAwaitingResults(i.appointment))
    .sort((x, y) => (x.appointment.awaiting_results_at ?? '').localeCompare(y.appointment.awaiting_results_at ?? ''));
}

/** 1-based call number of each waiting patient, by appointment id. */
export function callNumbers(items: readonly Queued[], now: Date = new Date()): Map<string, number> {
  const waiting = sortQueue(items, now).filter((i) => isWaiting(i.appointment));
  return new Map(waiting.map((i, index) => [i.appointment.id, index + 1]));
}
