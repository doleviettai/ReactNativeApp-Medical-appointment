/**
 * Data access for the patient and doctor portals. Reads load the needed tables from Supabase first
 * (`sync`); writes call the server functions. Without Supabase settings the same functions run on the
 * in-memory demo data below each `isRemote()` check.
 */
import { AppError } from '../errors';
import { isSlotCoveredByAbsence } from '../domain/absence-rules';
import { allowedDoctorActions, canPatientCancel, isSlotPast, patientReschedule, slotInstant } from '../domain/appointment-rules';
import { slotLock } from '../domain/slot-rules';
import { HOLD_MINUTES, onlinePaymentOn, prepayAmount } from '../domain/payment-rules';
import { validateProfile } from '../domain/profile-rules';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentView,
  DoctorAction,
  DoctorCard,
  PayChoice,
  PersonalInput,
  ProfessionalInput,
  Profile,
  ServiceOrder,
  SessionUser,
  SlotDraft,
  SpecialtyWithCount,
  TimeSlot,
} from '../domain/types';
import { clinicDate } from '../utils/format';
import { addPayment, closeMoney, requireServicesClosed, settlePayment } from './payment-store';
import * as actions from './remote-actions';
import { doctorChangeMyRoom } from './indoor-repository';
import { autoRevokeDoctorRoomQrs } from './location-qr-repository';
import { isRemote, rpc, rpcWrite, sync } from './remote';
import {
  appointmentView,
  db,
  delay,
  doctorCard,
  emitChange,
  insertSlots,
  logEvent,
  markArrived,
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
  await sync(['profiles'], 150);
  return { ...requireProfile(userId) };
}

export async function updateProfile(userId: string, input: PersonalInput, expectedUpdatedAt: string): Promise<Profile> {
  if (isRemote()) {
    if (Object.keys(validateProfile(input)).length) throw new AppError('VALIDATION');
    return actions.updateProfileRow(userId, input, expectedUpdatedAt);
  }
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
  await sync(['specialties', 'doctors']);
  return [...db.specialties]
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    .map((s) => ({ ...s, doctorCount: db.doctors.filter((d) => d.is_active && d.specialty_id === s.id).length }));
}

export async function listDoctors(): Promise<DoctorCard[]> {
  await sync(['doctors', 'profiles', 'specialties']);
  return db.doctors
    .filter((d) => d.is_active)
    .sort((a, b) => b.years_experience - a.years_experience)
    .map((d) => doctorCard(d.id))
    .filter((c): c is DoctorCard => c !== null);
}

export async function getDoctor(doctorId: string): Promise<DoctorCard> {
  await sync(['doctors', 'profiles', 'specialties'], 150);
  const card = doctorCard(doctorId);
  if (!card) throw new AppError('NOT_FOUND');
  return card;
}

export async function listSlots(doctorId: string, date: string): Promise<TimeSlot[]> {
  await sync([`slots:${date}`]);
  return db.slots
    .filter((s) => s.doctor_id === doctorId && s.slot_date === date)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((s) => ({ ...s }));
}

/** Every slot of these doctors from today on (reschedule screens). */
export async function listUpcomingSlots(doctorIds: readonly string[]): Promise<TimeSlot[]> {
  await sync(doctorIds.map((id) => `doctorSlots:${id}` as const));
  const today = clinicDate();
  return db.slots.filter((s) => doctorIds.includes(s.doctor_id) && s.slot_date >= today).map((s) => ({ ...s }));
}

// ---------- appointments (patient) ----------

export async function listPatientAppointments(userId: string): Promise<AppointmentView[]> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments']);
  return views(
    db.appointments
      .filter((a) => a.patient_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

export interface BookingOptions {
  /** 'later' (default) = pay at the clinic. Otherwise the slot is held until the money arrives. */
  pay?: PayChoice;
  followUpOfId?: string | null;
  /** Demo data only: the deposit was already received. */
  depositPaid?: boolean;
}

/** FR-06: book a free slot. Rejects locked/taken/past slots, doctor absences, and overlaps with the patient's own active appointments. */
export async function bookAppointment(
  userId: string,
  slotId: string,
  reason: string,
  options: BookingOptions = {},
): Promise<AppointmentView> {
  if (isRemote()) {
    let followUpId: string | null = null;
    if (options.followUpOfId) {
      await sync(['followUps']);
      followUpId = db.followUps.find((f) => f.appointment_id === options.followUpOfId && f.status === 'pending')?.id ?? null;
    }
    return actions.book(slotId, reason, { pay: options.pay, followUpId });
  }
  await delay(500);
  const profile = requireProfile(userId);
  if (profile.role !== 'patient') throw new AppError('FORBIDDEN');
  const slot = db.slots.find((s) => s.id === slotId);
  // Inactive doctors are hidden from the catalog and cannot be booked by patients.
  const doctor = slot && db.doctors.find((d) => d.id === slot.doctor_id);
  if (!slot || !doctor?.is_active) throw new AppError('NOT_FOUND');
  const targetBranchId = slot.branch_id ?? doctor.branch_id;
  if (targetBranchId) {
    const br = db.branches.find((b) => b.id === targetBranchId);
    if (br && (br.status ? br.status !== 'active' : !br.is_active)) {
      throw new AppError('ACTION_NOT_ALLOWED');
    }
  }
  if (slot.is_locked) throw new AppError('SLOT_LOCKED');
  if (isSlotCoveredByAbsence(slot, db.absences)) throw new AppError('DOCTOR_ABSENT');
  if (isSlotPast(slot)) throw new AppError('SLOT_PAST');
  if (slot.is_booked) throw new AppError('SLOT_TAKEN');
  if (patientOverlaps(userId, slot)) throw new AppError('SELF_OVERLAP');

  // Enforce no-show deposit policy only when enabled by Admin and patient is flagged
  const pay: PayChoice = options.depositPaid ? 'deposit' : (options.pay ?? 'later');
  const mustDeposit = db.noShowPolicy.enabled && db.patientRiskFlags.some((f) => f.patient_id === userId && f.require_deposit);
  if (mustDeposit && pay === 'later') throw new AppError('DEPOSIT_REQUIRED');
  if (pay === 'deposit' && !mustDeposit && !options.depositPaid) throw new AppError('VALIDATION');
  const fee = doctor.consultation_fee;
  const due = prepayAmount(pay, fee, db.noShowPolicy.deposit_amount_vnd);
  if (due > 0 && !onlinePaymentOn(db.paymentSettings)) throw new AppError('ONLINE_PAYMENT_OFF');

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
    payment_status: 'unpaid',
    fee_vnd: fee,
    fee_paid_at: null,
    hold_expires_at: due > 0 ? new Date(Math.min(Date.now() + HOLD_MINUTES * 60_000, slotInstant(slot))).toISOString() : null,
    needs_manual_reschedule: false,
    patient_reselect_required: false,
    follow_up_of_id: options.followUpOfId ?? null,
    created_at: ts,
    updated_at: ts,
  };
  db.appointments.push(appointment);
  slot.is_booked = true; // mirrors DB trigger trg_sync_slot_booked

  logEvent(appointment, 'created', 'patient');
  if (due > 0) {
    const charge = addPayment(appointment, due, due < fee ? 'deposit' : 'consultation');
    if (options.depositPaid) settlePayment(charge, 'ewallet');
  }
  emitChange();
  return appointmentView(appointment)!;
}

/** Returns whether the patient is currently required to pay a deposit under active no-show policy. */
export async function getPatientDepositRequirement(
  userId: string,
): Promise<{ required: boolean; depositAmountVnd: number; reason: string }> {
  if (isRemote()) return rpc('app_my_deposit_requirement');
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
  if (isRemote()) return rpcWrite('app_cancel_my_appointment', { p_appointment_id: Number(appointmentId), p_reason: reason });
  await delay(400);
  const a = db.appointments.find((x) => x.id === appointmentId && x.patient_id === userId);
  if (!a || !canPatientCancel(a)) throw new AppError('STATE_CHANGED');
  a.status = 'cancelled';
  a.cancel_reason = reason.trim();
  a.updated_at = nowIso();
  releaseSlot(a);
  for (const fu of db.followUps) {
    if (fu.booked_appointment_id === a.id && fu.status === 'booked') {
      fu.status = 'pending';
      fu.booked_appointment_id = null;
      fu.updated_at = a.updated_at;
    }
  }
  logEvent(a, 'cancel', 'patient', { reason: a.cancel_reason });
  closeMoney(a, 'patient');
  emitChange();
}

/**
 * The patient moves their own appointment. An unpaid one goes back to "pending", because the clinic has
 * only confirmed the old time.
 */
export async function rescheduleByPatient(userId: string, appointmentId: string, slotId: string): Promise<void> {
  if (isRemote()) {
    return rpcWrite('app_reschedule_my_appointment', { p_appointment_id: Number(appointmentId), p_slot_id: Number(slotId) });
  }
  await delay(400);
  const a = db.appointments.find((x) => x.id === appointmentId && x.patient_id === userId);
  const slot = a && db.slots.find((s) => s.id === a.slot_id);
  if (!a || !slot) throw new AppError('NOT_FOUND');
  const rule = patientReschedule(a, slot);
  if (rule.allowed === false) throw new AppError(rule.reason === 'LIMIT' ? 'RESCHEDULE_LIMIT' : 'ACTION_NOT_ALLOWED');
  const specialtyOf = (doctorId?: string) => db.doctors.find((d) => d.id === doctorId && d.is_active)?.specialty_id;
  const target = db.slots.find((s) => s.id === slotId);
  const current = db.doctors.find((d) => d.id === a.doctor_id);
  if (!target || !current || specialtyOf(target.doctor_id) !== current.specialty_id) throw new AppError('NOT_FOUND');
  moveAppointment(a, slotId, 'patient', '', rule.anyDoctor);
  if (rule.late) a.late_reschedule_count = (a.late_reschedule_count ?? 0) + 1;
  if (a.status === 'confirmed' && (a.payment_status ?? 'unpaid') === 'unpaid') a.status = 'pending';
  emitChange();
}

// ---------- doctor workspace ----------

export interface DoctorWorkspace {
  me: DoctorCard;
  appointments: AppointmentView[];
  /** The doctor's own time slots (schedule screen). */
  slots: TimeSlot[];
  /** Services ordered in the doctor's visits. */
  orders: ServiceOrder[];
  /** Latest 100 audit events of the doctor's appointments, newest first. */
  events: AppointmentEvent[];
}

function requireDoctor(userId: string) {
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  if (!doctor) throw new AppError('FORBIDDEN');
  return doctor;
}

export async function getDoctorWorkspace(userId: string): Promise<DoctorWorkspace> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'slots', 'events', 'serviceOrders']);
  const doctor = requireDoctor(userId);
  const me = doctorCard(doctor.id);
  if (!me) throw new AppError('FORBIDDEN');
  return {
    me,
    appointments: views(db.appointments.filter((a) => a.doctor_id === doctor.id)),
    slots: db.slots.filter((s) => s.doctor_id === doctor.id).map((s) => ({ ...s })),
    orders: db.serviceOrders.filter((o) => o.doctor_id === doctor.id).map((o) => ({ ...o })),
    events: db.events.filter((e) => e.doctor_id === doctor.id).slice(0, 100).map((e) => ({ ...e })),
  };
}

/** Web: doctor ProfileView "Lưu chuyên môn". Specialty, experience and status stay admin-only. */
export async function saveProfessional(userId: string, input: ProfessionalInput): Promise<void> {
  if (!Number.isSafeInteger(input.consultation_fee) || input.consultation_fee < 0) throw new AppError('VALIDATION');
  if (isRemote()) return rpcWrite('app_doctor_save_professional_with_location', { p_input: input });
  await delay(400);
  const doctor = requireDoctor(userId);
  if (input.room_object_id && input.room_object_id !== doctor.room_object_id) {
    await doctorChangeMyRoom(userId, { buildingId: input.building_id ?? '', floorId: input.floor_id ?? '', roomObjectId: input.room_object_id });
  }
  const prevRoom = doctor.room;
  doctor.bio = input.bio.trim().slice(0, 4000);
  doctor.room = input.room.trim().slice(0, 100);
  doctor.consultation_fee = input.consultation_fee;
  if (prevRoom !== doctor.room) autoRevokeDoctorRoomQrs(doctor.id);
  emitChange();
}

/** Web: ScheduleView SlotCreator. Overlapping or past slots are skipped. */
export async function doctorAddSlots(userId: string, drafts: readonly SlotDraft[]) {
  if (isRemote()) {
    await sync(['doctors']);
    return actions.addSlots(requireDoctor(userId).id, drafts);
  }
  await delay(400);
  const doctor = requireDoctor(userId);
  const result = insertSlots(doctor.id, drafts);
  emitChange();
  return result;
}

/** Only free, future slots without any appointment history can be removed. */
export async function doctorDeleteSlot(userId: string, slotId: string): Promise<void> {
  if (isRemote()) {
    if (!(await actions.deleteSlots([slotId])).deleted) throw new AppError('IN_USE');
    return;
  }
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
  if (isRemote()) {
    if (!reason.trim()) throw new AppError('REASON_REQUIRED');
    return actions.manageAppointment(appointmentId, 'reschedule', { reason, slotId });
  }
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
  if (isRemote()) return actions.manageAppointment(appointmentId, action, input);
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
  const resuming = action === 'start' && !!a.awaiting_results_at;
  switch (action) {
    case 'confirm':
      a.status = 'confirmed';
      a.hold_expires_at = null;
      break;
    case 'check_in':
      markArrived(a, slot, 'doctor');
      emitChange();
      return;
    case 'start':
      a.started_at = ts;
      break;
    case 'await_results':
      a.started_at = null;
      a.awaiting_results_at = ts;
      a.awaiting_results_note = (input.reason ?? '').trim().slice(0, 200);
      if (input.note !== undefined) a.doctor_note = input.note.trim();
      break;
    case 'complete':
      if (!input.note?.trim()) throw new AppError('NOTE_REQUIRED');
      requireServicesClosed(a);
      a.status = 'completed';
      a.doctor_note = input.note.trim();
      a.completed_at = ts;
      break;
    case 'cancel':
      if (!input.reason?.trim()) throw new AppError('REASON_REQUIRED');
      a.status = 'cancelled';
      a.cancel_reason = input.reason.trim();
      releaseSlot(a);
      for (const fu of db.followUps) {
        if (fu.booked_appointment_id === a.id && fu.status === 'booked') {
          fu.status = 'pending';
          fu.booked_appointment_id = null;
          fu.updated_at = ts;
        }
      }
      break;
    case 'no_show':
      a.status = 'no_show';
      break;
    case 'save_note':
      a.doctor_note = (input.note ?? '').trim();
      break;
  }
  a.updated_at = ts;
  logEvent(a, resuming ? 'resume' : action, 'doctor', {
    reason: action === 'cancel' ? a.cancel_reason : action === 'await_results' ? a.awaiting_results_note : '',
  });
  if (action === 'cancel' || action === 'no_show' || action === 'complete') closeMoney(a, 'doctor');
  emitChange();
}
