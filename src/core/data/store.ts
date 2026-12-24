/**
 * Internal state shared by the repositories (patient/doctor in clinic-repository, admin in
 * admin-repository). Holds the mock DB, change notifications, joins and the audit log writer.
 * Not imported by UI code — use the repository functions.
 */
import { isActive, isSlotPast, slotsOverlap } from '../domain/appointment-rules';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentView,
  DoctorCard,
  EventAction,
  Profile,
  Role,
  SessionUser,
  TimeSlot,
} from '../domain/types';
import { AppError } from '../errors';
import { createMockDb } from './mock-db';

export const db = createMockDb();
const listeners = new Set<() => void>();

export const delay = (ms = 250) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const nowIso = () => new Date().toISOString();
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Notifies subscribers (hooks refetch) after any mutation. */
export function emitChange() {
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---------- joins (return copies so React state never shares mutable objects) ----------

export function toSessionUser(p: Profile): SessionUser {
  return { id: p.id, email: p.email, full_name: p.full_name, role: p.role };
}

export function doctorCard(doctorId: string): DoctorCard | null {
  const doctor = db.doctors.find((d) => d.id === doctorId);
  const profile = doctor && db.profiles.find((p) => p.id === doctor.profile_id);
  if (!doctor || !profile) return null;
  const specialty = db.specialties.find((s) => s.id === doctor.specialty_id) ?? null;
  return { doctor: { ...doctor }, profile: { ...profile }, specialty: specialty && { ...specialty } };
}

export function appointmentView(a: Appointment): AppointmentView | null {
  const slot = db.slots.find((s) => s.id === a.slot_id);
  const doctor = doctorCard(a.doctor_id);
  const patient = db.profiles.find((p) => p.id === a.patient_id);
  if (!slot || !doctor || !patient) return null;
  return { appointment: { ...a }, slot: { ...slot }, doctor, patient: { ...patient } };
}

export const views = (items: Appointment[]) =>
  items.map(appointmentView).filter((v): v is AppointmentView => v !== null);

export function requireProfile(userId: string) {
  const profile = db.profiles.find((p) => p.id === userId);
  if (!profile) throw new AppError('NOT_FOUND');
  return profile;
}

export function requireAdmin(userId: string) {
  const profile = requireProfile(userId);
  if (profile.role !== 'admin') throw new AppError('FORBIDDEN');
  return profile;
}

export const nextAppointmentId = () =>
  String(Math.max(2000, ...db.appointments.map((a) => Number(a.id) || 0)) + 1);

/** Mirrors the web app's appointment_events trigger: every transition is recorded. */
export function logEvent(
  a: Appointment,
  action: EventAction,
  actor: Role,
  extra: { reason?: string; oldSlotId?: string | null } = {},
): AppointmentEvent {
  const event: AppointmentEvent = {
    id: 'e-' + uid(),
    appointment_id: a.id,
    patient_id: a.patient_id,
    doctor_id: a.doctor_id,
    action,
    actor_role: actor,
    reason: extra.reason ?? '',
    old_slot_id: extra.oldSlotId ?? null,
    new_slot_id: a.slot_id,
    created_at: nowIso(),
  };
  db.events.unshift(event);
  return event;
}

/** True when `patientId` already holds an active appointment overlapping `slot`. */
export function patientOverlaps(patientId: string, slot: TimeSlot, exceptAppointmentId?: string) {
  return db.appointments.some((a) => {
    if (a.patient_id !== patientId || a.id === exceptAppointmentId || !isActive(a.status)) return false;
    const other = db.slots.find((s) => s.id === a.slot_id);
    return !!other && slotsOverlap(other, slot);
  });
}

/**
 * Moves an active appointment to another free future slot of the same doctor (web: RPC
 * reschedule_appointment). The old slot is released and the new one marked booked.
 */
export function moveAppointment(a: Appointment, newSlotId: string, actor: Role, reason = '') {
  if (!isActive(a.status) || a.started_at || a.checked_in_at) throw new AppError('ACTION_NOT_ALLOWED');
  const target = db.slots.find((s) => s.id === newSlotId);
  if (!target || target.doctor_id !== a.doctor_id || target.id === a.slot_id) throw new AppError('NOT_FOUND');
  if (isSlotPast(target)) throw new AppError('SLOT_PAST');
  if (target.is_booked) throw new AppError('SLOT_TAKEN');
  if (patientOverlaps(a.patient_id, target, a.id)) throw new AppError('SELF_OVERLAP');
  const old = db.slots.find((s) => s.id === a.slot_id);
  if (old) old.is_booked = false;
  target.is_booked = true;
  const oldSlotId = a.slot_id;
  a.slot_id = target.id;
  a.updated_at = nowIso();
  logEvent(a, 'reschedule', actor, { reason, oldSlotId });
}

/** Releases the slot of an appointment that stops being active (cancel). */
export function releaseSlot(a: Appointment) {
  const slot = db.slots.find((s) => s.id === a.slot_id);
  if (slot) slot.is_booked = false;
}

/** Inserts free slots for a doctor, skipping any that overlap existing ones. */
export function insertSlots(doctorId: string, drafts: readonly Pick<TimeSlot, 'slot_date' | 'start_time' | 'end_time'>[]) {
  let created = 0;
  let skipped = 0;
  for (const d of drafts) {
    const clash = db.slots.some(
      (s) =>
        s.doctor_id === doctorId &&
        s.slot_date === d.slot_date &&
        (s.start_time === d.start_time || (s.start_time < d.end_time && s.end_time > d.start_time)),
    );
    if (clash || isSlotPast({ ...d, id: '', doctor_id: doctorId, is_booked: false })) {
      skipped++;
      continue;
    }
    db.slots.push({ id: `${doctorId}-${d.slot_date}-${d.start_time.slice(0, 5).replace(':', '')}-${uid().slice(0, 4)}`, doctor_id: doctorId, is_booked: false, ...d });
    created++;
  }
  return { created, skipped };
}
