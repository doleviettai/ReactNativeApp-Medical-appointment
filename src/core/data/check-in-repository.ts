/** Reception and waiting room: arrivals, QR check-in, priority and the patient's place in the queue (R5: pure TS). */
import { compareTurns, isWaiting } from '../domain/queue-rules';
import { isActive, slotInstant } from '../domain/appointment-rules';
import type { AppointmentView, PriorityLevel, PriorityReason } from '../domain/types';
import { AppError } from '../errors';
import { clinicDate } from '../utils/format';
import { isRemote, rpc, rpcWrite, sync } from './remote';
import { appointmentView, db, delay, emitChange, logEvent, markArrived, nowIso, requireProfile, views } from './store';

export interface PriorityInput {
  priority: PriorityLevel;
  /** Required for `priority`, empty otherwise. */
  reason: PriorityReason | '';
}

const TABLES = ['profiles', 'specialties', 'doctors', 'appointments'] as const;

/** Appointments this account may receive: all of them for an admin, their own for a doctor. */
function receivable(userId: string) {
  const { role } = requireProfile(userId);
  const doctorId = role === 'doctor' ? db.doctors.find((d) => d.profile_id === userId)?.id : undefined;
  if (role !== 'admin' && !doctorId) throw new AppError('FORBIDDEN');
  return db.appointments.filter((a) => role === 'admin' || a.doctor_id === doctorId);
}

/** Today's open appointments: `expected` have not arrived, `present` are checked in and not finished. */
export async function listTodayArrivals(userId: string): Promise<{ expected: AppointmentView[]; present: AppointmentView[] }> {
  await sync(TABLES);
  const today = clinicDate();
  const list = views(receivable(userId).filter((a) => isActive(a.status))).filter((v) => v.slot.slot_date === today);
  return {
    expected: list.filter((v) => !v.appointment.checked_in_at).sort((a, b) => slotInstant(a.slot) - slotInstant(b.slot)),
    present: list.filter((v) => !!v.appointment.checked_in_at),
  };
}

/** Finds the appointment behind a scanned QR code or a typed number (`123`, `#123`). */
export async function findByCheckInCode(userId: string, code: string): Promise<AppointmentView> {
  await sync(TABLES, 120);
  const text = code.trim();
  const number = /^#?(\d{1,18})$/.exec(text)?.[1];
  const found = receivable(userId).find((a) => (number ? a.id === number : !!text && a.checkin_qr_token === text));
  const view = found && appointmentView(found);
  if (!view) throw new AppError('NOT_FOUND');
  return view;
}

/** Why an appointment cannot be checked in now, or null. */
export function checkInProblem({ appointment: a, slot }: AppointmentView, now: Date = new Date()) {
  if (!isActive(a.status)) return 'ACTION_NOT_ALLOWED' as const;
  if (a.checked_in_at) return 'ALREADY_CHECKED_IN' as const;
  return slot.slot_date === clinicDate(now) ? null : ('WRONG_DAY' as const);
}

function requireReceivable(userId: string, appointmentId: string) {
  const a = receivable(userId).find((x) => x.id === appointmentId);
  if (!a) throw new AppError('NOT_FOUND');
  return a;
}

const actorRole = (userId: string) => requireProfile(userId).role;

/** The patient is here. A pending appointment is confirmed at the same time. */
export async function checkIn(userId: string, appointmentId: string, input: PriorityInput): Promise<void> {
  if (isRemote()) {
    return rpcWrite('app_check_in', { p_appointment_id: Number(appointmentId), p_priority: input.priority, p_reason: input.reason });
  }
  await delay(300);
  const a = requireReceivable(userId, appointmentId);
  const view = appointmentView(a);
  if (!view) throw new AppError('NOT_FOUND');
  const problem = checkInProblem(view);
  if (problem) throw new AppError(problem);
  if (a.status === 'pending') {
    a.status = 'confirmed';
    a.hold_expires_at = null;
    logEvent(a, 'confirm', actorRole(userId));
  }
  Object.assign(a, { priority: input.priority, priority_reason: input.reason });
  markArrived(a, view.slot, actorRole(userId));
  emitChange();
}

/** Changes the priority of a patient who is already waiting. */
export async function setPriority(userId: string, appointmentId: string, input: PriorityInput): Promise<void> {
  if (isRemote()) {
    return rpcWrite('app_set_priority', { p_appointment_id: Number(appointmentId), p_priority: input.priority, p_reason: input.reason });
  }
  await delay(300);
  const a = requireReceivable(userId, appointmentId);
  if (a.status !== 'confirmed' || !a.checked_in_at || a.started_at) throw new AppError('ACTION_NOT_ALLOWED');
  Object.assign(a, { priority: input.priority, priority_reason: input.reason, updated_at: nowIso() });
  logEvent(a, 'priority', actorRole(userId), { reason: input.reason || input.priority });
  emitChange();
}

export interface MyQueue {
  /** Patients who will be called before this one. */
  ahead: number;
  /** The doctor is examining someone now. */
  doctorBusy: boolean;
}

/** The patient's own place in the queue; the server only returns the count, never other patients. */
export async function getMyQueue(userId: string, appointmentId: string): Promise<MyQueue> {
  if (isRemote()) return rpc<MyQueue>('app_my_queue', { p_appointment_id: Number(appointmentId) });
  await delay(120);
  const mine = db.appointments.find((a) => a.id === appointmentId && a.patient_id === userId);
  const view = mine && appointmentView(mine);
  if (!view || !isWaiting(view.appointment)) throw new AppError('NOT_FOUND');
  const others = views(db.appointments.filter((a) => a.doctor_id === mine.doctor_id && a.id !== mine.id)).filter(
    (v) => v.slot.slot_date === view.slot.slot_date,
  );
  return {
    ahead: others.filter((v) => isWaiting(v.appointment) && compareTurns(v, view) < 0).length,
    doctorBusy: others.some((v) => v.appointment.status === 'confirmed' && !!v.appointment.started_at),
  };
}
