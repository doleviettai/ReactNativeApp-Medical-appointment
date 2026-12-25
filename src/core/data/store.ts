/**
 * Internal state shared by the repositories (patient/doctor in clinic-repository, admin in
 * admin-repository). Holds the mock DB, change notifications, joins and the audit log writer.
 * Not imported by UI code — use the repository functions.
 */
import { isSlotCoveredByAbsence, isSlotInAbsenceSession } from '../domain/absence-rules';
import { isActive, isSlotPast, slotsOverlap } from '../domain/appointment-rules';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentView,
  AppNotification,
  AuditAction,
  AuditLog,
  DoctorCard,
  EventAction,
  NotificationCategory,
  NotificationChannel,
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
  if (target.is_locked) throw new AppError('SLOT_LOCKED');
  if (isSlotCoveredByAbsence(target, db.absences)) throw new AppError('DOCTOR_ABSENT');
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
    const activeAbsence = db.absences.find(
      (ab) => ab.status === 'active' && ab.doctor_id === doctorId && isSlotInAbsenceSession(d, ab.absence_date, ab.session),
    );
    db.slots.push({
      id: `${doctorId}-${d.slot_date}-${d.start_time.slice(0, 5).replace(':', '')}-${uid().slice(0, 4)}`,
      doctor_id: doctorId,
      branch_id: db.doctors.find((doc) => doc.id === doctorId)?.branch_id ?? 'b1',
      is_booked: false,
      is_locked: !!activeAbsence,
      locked_reason: activeAbsence?.reason ?? '',
      absence_id: activeAbsence?.id ?? null,
      ...d,
    });
    created++;
  }
  return { created, skipped };
}

/** Writes an immutable audit log entry for security-sensitive / operational actions. */
export function writeAuditLog(input: {
  actorId: string;
  actorRole: Role;
  action: AuditAction;
  entityType: string;
  entityId: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  reason?: string;
}): AuditLog {
  const entry: AuditLog = {
    id: 'aud-' + uid(),
    actor_id: input.actorId,
    actor_role: input.actorRole,
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId,
    before_data: input.beforeData ?? null,
    after_data: input.afterData ?? null,
    reason: (input.reason ?? '').trim(),
    created_at: nowIso(),
  };
  db.auditLogs.unshift(entry);
  return entry;
}

/**
 * Enqueues a deduplicated notification (transactional outbox style — called only after commit).
 * Notification failures never roll back completed business mutations.
 */
export function enqueueNotification(input: {
  userId: string;
  channel?: NotificationChannel;
  category: NotificationCategory;
  title: string;
  body: string;
  deepLink: string;
  dedupeKey: string;
}): AppNotification | null {
  if (db.notifications.some((n) => n.dedupe_key === input.dedupeKey)) {
    return null;
  }
  const n: AppNotification = {
    id: 'ntf-' + uid(),
    user_id: input.userId,
    channel: input.channel ?? 'in_app',
    category: input.category,
    title: input.title,
    body: input.body,
    deep_link: input.deepLink,
    dedupe_key: input.dedupeKey,
    read_at: null,
    created_at: nowIso(),
  };
  db.notifications.unshift(n);
  return n;
}

/** Resets the in-memory DB cleanly (used by automated tests). */
export function resetDb(now: Date = new Date()) {
  const fresh = createMockDb(now);
  Object.assign(db, fresh);
  emitChange();
}
