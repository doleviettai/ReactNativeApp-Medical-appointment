/**
 * Data access for the whole app. Async API that mirrors what the web app did with Supabase.
 * Currently backed by the in-memory mock DB.
 *
 * TODO(supabase): re-implement each function with `@supabase/supabase-js`
 * (tables: profiles, specialties, doctors, time_slots, appointments; RLS + triggers stay server-side)
 * and read the URL/key from `@/core/config/env`. Keep the signatures so hooks/UI do not change.
 */
import { AppError } from '../errors';
import { isSlotCoveredByAbsence } from '../domain/absence-rules';
import { allowedDoctorActions, canPatientCancel, isSlotPast, slotInstant } from '../domain/appointment-rules';
import { slotLock } from '../domain/slot-rules';
import { validateProfile } from '../domain/profile-rules';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentView,
  DoctorAction,
  DoctorCard,
  PersonalInput,
  ProfessionalInput,
  Profile,
  SessionUser,
  SlotDraft,
  SpecialtyWithCount,
  TimeSlot,
} from '../domain/types';
import {
  appointmentView,
  db,
  delay,
  doctorCard,
  emitChange,
  insertSlots,
  logEvent,
  moveAppointment,
  nextAppointmentId,
  nowIso,
  patientOverlaps,
  releaseSlot,
  requireProfile,
  toSessionUser,
  uid,
  views,
} from './store';

export { subscribe } from './store';

// ---------- auth ----------

export async function signIn(email: string, password: string): Promise<SessionUser> {
  await delay(400);
  const profile = db.profiles.find((p) => p.email.toLowerCase() === email.trim().toLowerCase());
  if (!profile || db.passwords[profile.id] !== password) throw new AppError('INVALID_CREDENTIALS');
  return toSessionUser(profile);
}

export async function registerPatient(input: {
  fullName: string;
  phone: string;
  email: string;
  password: string;
}): Promise<SessionUser> {
  await delay(400);
  const email = input.email.trim().toLowerCase();
  if (db.profiles.some((p) => p.email.toLowerCase() === email)) throw new AppError('EMAIL_TAKEN');
  const ts = nowIso();
  const profile: Profile = {
    id: 'u-' + uid(),
    email,
    full_name: input.fullName.trim(),
    phone: input.phone.trim(),
    role: 'patient',
    date_of_birth: '',
    gender: '',
    address: '',
    avatar_url: '',
    created_at: ts,
    updated_at: ts,
  };
  db.profiles.push(profile);
  db.passwords[profile.id] = input.password;
  emitChange();
  return toSessionUser(profile);
}

// ---------- profile ----------

export async function getProfile(userId: string): Promise<Profile> {
  await delay(150);
  return { ...requireProfile(userId) };
}

export async function updateProfile(userId: string, input: PersonalInput, expectedUpdatedAt: string): Promise<Profile> {
  await delay(400);
  const profile = requireProfile(userId);
  if (profile.updated_at !== expectedUpdatedAt) throw new AppError('CONFLICT');
  if (Object.keys(validateProfile(input)).length) throw new AppError('VALIDATION');
  Object.assign(profile, {
    full_name: input.full_name.trim(),
    phone: input.phone.trim(),
    date_of_birth: input.date_of_birth,
    gender: input.gender,
    address: input.address.trim(),
    updated_at: nowIso(),
  });
  emitChange();
  return { ...profile };
}

// ---------- catalog (patient) ----------

export async function listSpecialties(): Promise<SpecialtyWithCount[]> {
  await delay();
  return [...db.specialties]
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    .map((s) => ({ ...s, doctorCount: db.doctors.filter((d) => d.is_active && d.specialty_id === s.id).length }));
}

export async function listDoctors(): Promise<DoctorCard[]> {
  await delay();
  return db.doctors
    .filter((d) => d.is_active)
    .sort((a, b) => b.years_experience - a.years_experience)
    .map((d) => doctorCard(d.id))
    .filter((c): c is DoctorCard => c !== null);
}

export async function getDoctor(doctorId: string): Promise<DoctorCard> {
  await delay(150);
  const card = doctorCard(doctorId);
  if (!card) throw new AppError('NOT_FOUND');
  return card;
}

export async function listSlots(doctorId: string, date: string): Promise<TimeSlot[]> {
  await delay();
  return db.slots
    .filter((s) => s.doctor_id === doctorId && s.slot_date === date)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((s) => ({ ...s }));
}

// ---------- appointments (patient) ----------

export async function listPatientAppointments(userId: string): Promise<AppointmentView[]> {
  await delay();
  return views(
    db.appointments
      .filter((a) => a.patient_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

/** FR-06: book a free slot. Rejects locked/taken/past slots, doctor absences, and overlaps with the patient's own active appointments. */
export async function bookAppointment(
  userId: string,
  slotId: string,
  reason: string,
  options: { depositPaid?: boolean; followUpOfId?: string | null } = {},
): Promise<AppointmentView> {
  await delay(500);
  requireProfile(userId);
  const slot = db.slots.find((s) => s.id === slotId);
  // Inactive doctors are hidden from the catalog and cannot be booked by patients.
  const doctor = slot && db.doctors.find((d) => d.id === slot.doctor_id);
  if (!slot || !doctor?.is_active) throw new AppError('NOT_FOUND');
  if (slot.is_locked) throw new AppError('SLOT_LOCKED');
  if (isSlotCoveredByAbsence(slot, db.absences)) throw new AppError('DOCTOR_ABSENT');
  if (isSlotPast(slot)) throw new AppError('SLOT_PAST');
  if (slot.is_booked) throw new AppError('SLOT_TAKEN');
  if (patientOverlaps(userId, slot)) throw new AppError('SELF_OVERLAP');

  // Enforce no-show deposit policy only when enabled by Admin and patient is flagged
  if (db.noShowPolicy.enabled) {
    const flag = db.patientRiskFlags.find((f) => f.patient_id === userId && f.require_deposit);
    if (flag && !options.depositPaid) {
      throw new AppError('DEPOSIT_REQUIRED');
    }
  }

  const ts = nowIso();
  const id = nextAppointmentId();
  const qrExpires = new Date(slotInstant(slot, true) + 30 * 60_000).toISOString();
  const appointment: Appointment = {
    id,
    patient_id: userId,
    doctor_id: slot.doctor_id,
    branch_id: slot.branch_id ?? doctor.branch_id ?? 'b1',
    slot_id: slot.id,
    status: 'pending',
    reason: reason.trim(),
    doctor_note: '',
    cancel_reason: '',
    checked_in_at: null,
    started_at: null,
    completed_at: null,
    checkin_qr_token: `QR-CC-${id}-${slot.slot_date.replace(/-/g, '')}`,
    checkin_qr_expires_at: qrExpires,
    payment_status: options.depositPaid ? 'deposit_paid' : 'unpaid',
    needs_manual_reschedule: false,
    patient_reselect_required: false,
    follow_up_of_id: options.followUpOfId ?? null,
    created_at: ts,
    updated_at: ts,
  };
  db.appointments.push(appointment);
  slot.is_booked = true; // mirrors DB trigger trg_sync_slot_booked

  // If deposit was paid at booking time, record payment linked to existing payment system
  if (options.depositPaid) {
    db.payments.push({
      id: 'pay-' + uid(),
      appointment_id: appointment.id,
      patient_id: userId,
      amount: db.noShowPolicy.deposit_amount_vnd,
      refunded_amount: 0,
      payment_type: 'deposit',
      status: 'paid',
      method: 'ewallet',
      idempotency_key: `dep-${appointment.id}`,
      paid_at: ts,
      refunded_at: null,
      created_at: ts,
    });
  }

  logEvent(appointment, 'created', 'patient');
  emitChange();
  return appointmentView(appointment)!;
}

/** Returns whether the patient is currently required to pay a deposit under active no-show policy. */
export async function getPatientDepositRequirement(
  userId: string,
): Promise<{ required: boolean; depositAmountVnd: number; reason: string }> {
  requireProfile(userId);
  if (!db.noShowPolicy.enabled) {
    return { required: false, depositAmountVnd: db.noShowPolicy.deposit_amount_vnd, reason: '' };
  }
  const flag = db.patientRiskFlags.find((f) => f.patient_id === userId && f.require_deposit);
  return {
    required: !!flag,
    depositAmountVnd: db.noShowPolicy.deposit_amount_vnd,
    reason: flag?.reason ?? '',
  };
}

/** FR-07: patient cancels; the slot is released. */
export async function cancelByPatient(userId: string, appointmentId: string, reason: string): Promise<void> {
  await delay(400);
  const a = db.appointments.find((x) => x.id === appointmentId && x.patient_id === userId);
  if (!a || !canPatientCancel(a)) throw new AppError('STATE_CHANGED');
  a.status = 'cancelled';
  a.cancel_reason = reason.trim();
  a.updated_at = nowIso();
  releaseSlot(a);
  logEvent(a, 'cancel', 'patient', { reason: a.cancel_reason });
  emitChange();
}

// ---------- doctor workspace ----------

export interface DoctorWorkspace {
  me: DoctorCard;
  appointments: AppointmentView[];
  /** The doctor's own time slots (schedule screen). */
  slots: TimeSlot[];
  /** Latest 100 audit events of the doctor's appointments, newest first. */
  events: AppointmentEvent[];
}

function requireDoctor(userId: string) {
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  if (!doctor) throw new AppError('FORBIDDEN');
  return doctor;
}

export async function getDoctorWorkspace(userId: string): Promise<DoctorWorkspace> {
  await delay();
  const doctor = requireDoctor(userId);
  const me = doctorCard(doctor.id);
  if (!me) throw new AppError('FORBIDDEN');
  return {
    me,
    appointments: views(db.appointments.filter((a) => a.doctor_id === doctor.id)),
    slots: db.slots.filter((s) => s.doctor_id === doctor.id).map((s) => ({ ...s })),
    events: db.events.filter((e) => e.doctor_id === doctor.id).slice(0, 100).map((e) => ({ ...e })),
  };
}

/** Web: doctor ProfileView "Lưu chuyên môn". Specialty, experience and status stay admin-only. */
export async function saveProfessional(userId: string, input: ProfessionalInput): Promise<void> {
  await delay(400);
  const doctor = requireDoctor(userId);
  if (!Number.isSafeInteger(input.consultation_fee) || input.consultation_fee < 0) throw new AppError('VALIDATION');
  doctor.bio = input.bio.trim().slice(0, 4000);
  doctor.room = input.room.trim().slice(0, 100);
  doctor.consultation_fee = input.consultation_fee;
  emitChange();
}

/** Web: ScheduleView SlotCreator. Overlapping or past slots are skipped. */
export async function doctorAddSlots(userId: string, drafts: readonly SlotDraft[]) {
  await delay(400);
  const doctor = requireDoctor(userId);
  const result = insertSlots(doctor.id, drafts);
  emitChange();
  return result;
}

/** Only free, future slots without any appointment history can be removed. */
export async function doctorDeleteSlot(userId: string, slotId: string): Promise<void> {
  await delay(300);
  const doctor = requireDoctor(userId);
  const slot = db.slots.find((s) => s.id === slotId && s.doctor_id === doctor.id);
  if (!slot) throw new AppError('NOT_FOUND');
  if (slotLock(slot, db.appointments)) throw new AppError('IN_USE');
  db.slots.splice(db.slots.indexOf(slot), 1);
  emitChange();
}

/** Web: AppointmentDetailModal "Đổi lịch" (reason required). */
export async function doctorReschedule(userId: string, appointmentId: string, slotId: string, reason: string): Promise<void> {
  await delay(400);
  const doctor = requireDoctor(userId);
  const a = db.appointments.find((x) => x.id === appointmentId && x.doctor_id === doctor.id);
  if (!a) throw new AppError('NOT_FOUND');
  if (!reason.trim()) throw new AppError('REASON_REQUIRED');
  moveAppointment(a, slotId, 'doctor', reason.trim());
  emitChange();
}

/** FR-09 / FR-11: doctor workflow transitions. Same guards as the web app's AppointmentDetails. */
export async function doctorAct(
  userId: string,
  appointmentId: string,
  action: DoctorAction,
  input: { note?: string; reason?: string } = {},
): Promise<void> {
  await delay(400);
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  const a = doctor && db.appointments.find((x) => x.id === appointmentId && x.doctor_id === doctor.id);
  const slot = a && db.slots.find((s) => s.id === a.slot_id);
  if (!doctor || !a || !slot) throw new AppError('NOT_FOUND');

  const now = new Date();
  const otherOngoing = db.appointments.some(
    (x) => x.doctor_id === doctor.id && x.id !== a.id && x.status === 'confirmed' && !!x.started_at,
  );
  const allowed = allowedDoctorActions(a, slot, { now, otherOngoing });
  if (action === 'start' && allowed.startBlocked) throw new AppError('ANOTHER_ONGOING');
  if (!allowed[action]) throw new AppError('ACTION_NOT_ALLOWED');

  const ts = now.toISOString();
  switch (action) {
    case 'confirm':
      a.status = 'confirmed';
      break;
    case 'check_in':
      a.checked_in_at = ts;
      break;
    case 'start':
      a.started_at = ts;
      break;
    case 'complete':
      if (!input.note?.trim()) throw new AppError('NOTE_REQUIRED');
      a.status = 'completed';
      a.doctor_note = input.note.trim();
      a.completed_at = ts;
      break;
    case 'cancel':
      if (!input.reason?.trim()) throw new AppError('REASON_REQUIRED');
      a.status = 'cancelled';
      a.cancel_reason = input.reason.trim();
      releaseSlot(a);
      break;
    case 'no_show':
      a.status = 'no_show';
      break;
    case 'save_note':
      a.doctor_note = (input.note ?? '').trim();
      break;
  }
  a.updated_at = ts;
  logEvent(a, action, 'doctor', { reason: action === 'cancel' ? a.cancel_reason : '' });
  emitChange();
}
