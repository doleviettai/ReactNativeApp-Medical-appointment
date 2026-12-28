/**
 * Admin data access (web: modules/admin/store/store.tsx + the admin_* Supabase RPCs).
 * Every function takes the acting admin's id and checks the role, like the RLS policies do.
 *
 * With Supabase, RLS and the admin_* functions check the role again on the server.
 */
import { adminSaveDoctorLocationAssignment, getPublishedIndoorMap } from './indoor-repository';
import { validateDoctorLocationHierarchy } from '../domain/doctor-assignment-rules';
import { isSlotCoveredByAbsence } from '../domain/absence-rules';
import { isActive, isSlotPast, slotInstant } from '../domain/appointment-rules';
import { slotLock } from '../domain/slot-rules';
import type {
  Appointment,
  AppointmentEvent,
  AppointmentStatus,
  AppointmentView,
  BankTransaction,
  DoctorCard,
  DoctorInput,
  PatientRecordInput,
  Payment,
  Profile,
  Role,
  ServiceOrder,
  SlotDraft,
  Specialty,
  TimeSlot,
} from '../domain/types';
import { AppError } from '../errors';
import { closeMoney, requireServicesClosed } from './payment-store';
import * as actions from './remote-actions';
import { autoRevokeDoctorRoomQrs } from './location-qr-repository';
import { isRemote, rpcWrite, sync } from './remote';
import {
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
  requireAdmin,
  uid,
  views,
} from './store';

export interface AdminSnapshot {
  /** Every account (patients, doctors, admins). */
  profiles: Profile[];
  specialties: Specialty[];
  /** All doctors, including inactive ones. */
  doctors: DoctorCard[];
  slots: TimeSlot[];
  appointments: AppointmentView[];
  events: AppointmentEvent[];
  payments: Payment[];
  orders: ServiceOrder[];
  bankTransactions: BankTransaction[];
}

/** Whole-clinic snapshot the admin screens derive everything from (web: StoreProvider readAll). */
export async function getAdminSnapshot(adminId: string): Promise<AdminSnapshot> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'slots', 'events', 'payments', 'serviceOrders', 'bankTransactions'], 300);
  requireAdmin(adminId);
  return {
    profiles: db.profiles.map((p) => ({ ...p })),
    specialties: db.specialties.map((s) => ({ ...s })),
    doctors: db.doctors.map((d) => doctorCard(d.id)).filter((c): c is DoctorCard => c !== null),
    slots: db.slots.map((s) => ({ ...s })),
    appointments: views(db.appointments),
    events: db.events.map((e) => ({ ...e })),
    payments: db.payments.map((p) => ({ ...p })),
    orders: db.serviceOrders.map((o) => ({ ...o })),
    bankTransactions: db.bankTransactions.map((t) => ({ ...t })),
  };
}

const requireAppointment = (id: string) => {
  const a = db.appointments.find((x) => x.id === id);
  if (!a) throw new AppError('NOT_FOUND');
  return a;
};

// ---------- appointments ----------

/** Confirms every pending appointment in `ids`; returns how many changed. */
export async function adminConfirm(adminId: string, ids: readonly string[]): Promise<number> {
  if (isRemote()) return actions.confirmAppointments(ids);
  await delay(300);
  requireAdmin(adminId);
  let changed = 0;
  for (const id of ids) {
    const a = db.appointments.find((x) => x.id === id);
    if (!a || a.status !== 'pending' || a.hold_expires_at) continue;
    a.status = 'confirmed';
    a.hold_expires_at = null;
    a.updated_at = nowIso();
    logEvent(a, 'confirm', 'admin');
    changed++;
  }
  if (!changed) throw new AppError('STATE_CHANGED');
  emitChange();
  return changed;
}

export async function adminCancel(adminId: string, id: string, reason: string): Promise<void> {
  if (isRemote()) {
    if (!reason.trim()) throw new AppError('REASON_REQUIRED');
    await actions.cancelAppointment(id, reason);
    return;
  }
  await delay(300);
  requireAdmin(adminId);
  const a = requireAppointment(id);
  if (!isActive(a.status) || a.started_at || a.awaiting_results_at) throw new AppError('ACTION_NOT_ALLOWED');
  if (!reason.trim()) throw new AppError('REASON_REQUIRED');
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
  logEvent(a, 'cancel', 'admin', { reason: a.cancel_reason });
  closeMoney(a, 'admin');
  emitChange();
}

export async function adminComplete(adminId: string, id: string, note = ''): Promise<void> {
  if (isRemote()) return void (await actions.completeAppointment(id, note));
  await delay(300);
  requireAdmin(adminId);
  const a = requireAppointment(id);
  if (a.status !== 'confirmed') throw new AppError('ACTION_NOT_ALLOWED');
  requireServicesClosed(a);
  const ts = nowIso();
  a.status = 'completed';
  if (note.trim()) a.doctor_note = note.trim();
  a.completed_at = ts;
  a.updated_at = ts;
  logEvent(a, 'complete', 'admin');
  closeMoney(a, 'admin');
  emitChange();
}

export async function adminNoShow(adminId: string, id: string): Promise<void> {
  if (isRemote()) return actions.markNoShow(id);
  await delay(300);
  requireAdmin(adminId);
  const a = requireAppointment(id);
  const slot = db.slots.find((s) => s.id === a.slot_id);
  if (
    a.status !== 'confirmed' ||
    a.started_at ||
    a.checked_in_at ||
    !slot ||
    slotInstant(slot) > Date.now()
  ) {
    throw new AppError('ACTION_NOT_ALLOWED');
  }
  a.status = 'no_show';
  a.updated_at = nowIso();
  logEvent(a, 'no_show', 'admin');
  closeMoney(a, 'admin');
  emitChange();
}

export async function adminReschedule(adminId: string, id: string, slotId: string): Promise<void> {
  if (isRemote()) return void (await actions.rescheduleAppointment(id, slotId));
  await delay(300);
  requireAdmin(adminId);
  moveAppointment(requireAppointment(id), slotId, 'admin');
  emitChange();
}

/** Web: RPC admin_create_appointment. Returns the new appointment id. */
export async function adminCreateAppointment(
  adminId: string,
  input: { patientId: string; slotId: string; reason: string; status: Extract<AppointmentStatus, 'pending' | 'confirmed'> },
): Promise<string> {
  if (isRemote()) return actions.createAppointment(input);
  await delay(400);
  requireAdmin(adminId);
  const patient = db.profiles.find((p) => p.id === input.patientId && p.role === 'patient');
  const slot = db.slots.find((s) => s.id === input.slotId);
  if (!patient || !slot) throw new AppError('NOT_FOUND');
  const doctor = db.doctors.find((d) => d.id === slot.doctor_id);
  if (!doctor?.is_active) throw new AppError('ACTION_NOT_ALLOWED');
  if (slot.is_locked) throw new AppError('SLOT_LOCKED');
  if (isSlotCoveredByAbsence(slot, db.absences)) throw new AppError('DOCTOR_ABSENT');
  if (isSlotPast(slot)) throw new AppError('SLOT_PAST');
  if (slot.is_booked) throw new AppError('SLOT_TAKEN');
  if (patientOverlaps(patient.id, slot)) throw new AppError('SELF_OVERLAP');
  if (!input.reason.trim()) throw new AppError('REASON_REQUIRED');
  const ts = nowIso();
  const id = nextAppointmentId();
  const qrExpires = new Date(slotInstant(slot, true) + 30 * 60_000).toISOString();
  const a: Appointment = {
    id,
    patient_id: patient.id,
    doctor_id: slot.doctor_id,
    branch_id: slot.branch_id ?? doctor.branch_id ?? 'b1',
    slot_id: slot.id,
    status: input.status,
    reason: input.reason.trim().slice(0, 1000),
    doctor_note: '',
    cancel_reason: '',
    checked_in_at: null,
    started_at: null,
    completed_at: null,
    checkin_qr_token: `QR-CC-${id}-${slot.slot_date.replace(/-/g, '')}`,
    checkin_qr_expires_at: qrExpires,
    payment_status: 'unpaid',
    fee_vnd: doctor.consultation_fee,
    needs_manual_reschedule: false,
    patient_reselect_required: false,
    follow_up_of_id: null,
    created_at: ts,
    updated_at: ts,
  };
  db.appointments.push(a);
  slot.is_booked = true;
  logEvent(a, 'created', 'admin');
  if (input.status === 'confirmed') logEvent(a, 'confirm', 'admin');
  emitChange();
  return a.id;
}

// ---------- patients ----------

const emailOwner = (email: string, exceptId?: string) =>
  email.trim() ? db.profiles.find((p) => p.id !== exceptId && p.email.toLowerCase() === email.trim().toLowerCase()) : undefined;

/** Web: RPC admin_create_patient — walk-in record, no login (email optional). */
export async function adminCreatePatient(adminId: string, input: PatientRecordInput): Promise<Profile> {
  if (isRemote()) return actions.createPatient(input);
  await delay(400);
  requireAdmin(adminId);
  if (emailOwner(input.email)) throw new AppError('EMAIL_TAKEN');
  const ts = nowIso();
  const profile: Profile = {
    id: 'u-' + uid(),
    email: input.email.trim().toLowerCase(),
    full_name: input.full_name.trim(),
    phone: input.phone.trim(),
    role: 'patient',
    date_of_birth: input.date_of_birth,
    gender: input.gender,
    address: input.address.trim(),
    avatar_url: '',
    created_at: ts,
    updated_at: ts,
  };
  db.profiles.push(profile);
  emitChange();
  return { ...profile };
}

/** Email is the login identity and stays read-only once set. */
export async function adminUpdatePatient(adminId: string, patientId: string, input: PatientRecordInput): Promise<void> {
  if (isRemote()) return actions.updatePatient(patientId, input);
  await delay(400);
  requireAdmin(adminId);
  const p = db.profiles.find((x) => x.id === patientId && x.role === 'patient');
  if (!p) throw new AppError('NOT_FOUND');
  if (!p.email && input.email.trim()) {
    if (emailOwner(input.email, p.id)) throw new AppError('EMAIL_TAKEN');
    p.email = input.email.trim().toLowerCase();
  }
  Object.assign(p, {
    full_name: input.full_name.trim(),
    phone: input.phone.trim(),
    gender: input.gender,
    date_of_birth: input.date_of_birth,
    address: input.address.trim(),
    updated_at: nowIso(),
  });
  emitChange();
}

// ---------- doctors ----------

/**
 * Web: RPC admin_save_doctor. New doctors must already have an account (they register first);
 * the account is promoted from patient to doctor. Returns the doctor id.
 */
export async function adminSaveDoctor(adminId: string, input: DoctorInput, doctorId?: string): Promise<string> {
  if (isRemote()) return actions.saveDoctor(input, doctorId);
  await delay(400);
  requireAdmin(adminId);
  if (!db.specialties.some((s) => s.id === input.specialty_id)) throw new AppError('VALIDATION');
  const hasLocation = Boolean(input.building_id || input.floor_id || input.room_object_id);
  if (hasLocation) {
    const location = validateDoctorLocationHierarchy({
      branchId: input.branch_id ?? '', buildingId: input.building_id ?? '',
      floorId: input.floor_id ?? '', roomObjectId: input.room_object_id ?? '',
    }, await getPublishedIndoorMap(input.branch_id ?? ''));
    if (!location.ok || location.room.code !== input.room.trim()) throw new AppError('VALIDATION');
  }
  if (input.full_name.trim().length < 2 || input.full_name.trim().length > 100 ||
      (input.phone.trim() && !/^0\d{9}$/.test(input.phone.trim())) ||
      !Number.isInteger(input.years_experience) || input.years_experience < 0 || input.years_experience > 60 ||
      !Number.isSafeInteger(input.consultation_fee) || input.consultation_fee < 1000 || input.consultation_fee > 999999999999) {
    throw new AppError('VALIDATION');
  }
  let doctor = doctorId ? db.doctors.find((d) => d.id === doctorId) : undefined;
  if (doctorId && !doctor) throw new AppError('NOT_FOUND');
  const account = doctor
    ? db.profiles.find((p) => p.id === doctor!.profile_id)
    : db.profiles.find((p) => p.email && p.email.toLowerCase() === input.email.trim().toLowerCase());
  if (!account) throw new AppError('NO_ACCOUNT');
  if (!doctor) {
    if (account.role === 'admin') throw new AppError('FORBIDDEN');
    if (db.doctors.some((d) => d.profile_id === account.id)) throw new AppError('ALREADY_DOCTOR');
    doctor = {
      id: 'd-' + uid(),
      profile_id: account.id,
      specialty_id: input.specialty_id,
      branch_id: db.branches.find((b) => b.is_active)?.id ?? '',
      bio: '',
      room: '',
      years_experience: 0,
      consultation_fee: 0,
      is_active: true,
      created_at: nowIso(),
    };
    db.doctors.push(doctor);
    account.role = 'doctor';
  }
  const prevRoom = doctor.room;
  const prevBranch = doctor.branch_id;
  const prevActive = doctor.is_active;
  Object.assign(account, { full_name: input.full_name.trim(), phone: input.phone.trim(), updated_at: nowIso() });
  Object.assign(doctor, {
    specialty_id: input.specialty_id,
    branch_id: hasLocation ? doctor.branch_id : input.branch_id ?? doctor.branch_id,
    building_id: hasLocation ? doctor.building_id : input.building_id ?? doctor.building_id ?? null,
    floor_id: hasLocation ? doctor.floor_id : input.floor_id ?? doctor.floor_id ?? null,
    room_object_id: hasLocation ? doctor.room_object_id : input.room_object_id ?? doctor.room_object_id ?? null,
    room: hasLocation ? doctor.room : input.room.trim(),
    years_experience: input.years_experience,
    consultation_fee: input.consultation_fee,
    bio: input.bio.trim(),
    is_active: input.is_active,
  });
  if (prevRoom !== doctor.room || prevBranch !== doctor.branch_id || prevActive !== doctor.is_active) {
    autoRevokeDoctorRoomQrs(doctor.id);
  }
  if (hasLocation) {
    const primary = db.doctorLocationAssignments.find((a) => a.doctor_id === doctor.id && a.is_primary && a.status === 'active');
    await adminSaveDoctorLocationAssignment(adminId, {
      id: primary?.id, doctor_id: doctor.id, branch_id: input.branch_id!,
      building_id: input.building_id!, floor_id: input.floor_id!, room_object_id: input.room_object_id!,
      schedule_note: input.location_schedule_note ?? primary?.schedule_note ?? '',
      is_primary: true, replace_primary: true, status: 'active',
    });
  }
  emitChange();
  return doctor.id;
}

/** Inactive doctors disappear from patient booking; existing appointments are kept. */
export async function adminSetDoctorActive(adminId: string, doctorId: string, active: boolean): Promise<void> {
  if (isRemote()) return rpcWrite('admin_set_doctor_active', { p_doctor_id: doctorId, p_is_active: active });
  await delay(300);
  requireAdmin(adminId);
  const doctor = db.doctors.find((d) => d.id === doctorId);
  if (!doctor) throw new AppError('NOT_FOUND');
  const prevActive = doctor.is_active;
  doctor.is_active = active;
  if (prevActive !== active) autoRevokeDoctorRoomQrs(doctor.id);
  emitChange();
}

/** Only doctors without any appointment can be deleted; the account goes back to "patient". */
export async function adminDeleteDoctor(adminId: string, doctorId: string): Promise<void> {
  if (isRemote()) return rpcWrite('admin_delete_doctor', { p_doctor_id: doctorId });
  await delay(400);
  requireAdmin(adminId);
  removeDoctor(doctorId);
  emitChange();
}

function removeDoctor(doctorId: string) {
  const doctor = db.doctors.find((d) => d.id === doctorId);
  if (!doctor) throw new AppError('NOT_FOUND');
  if (db.appointments.some((a) => a.doctor_id === doctorId)) throw new AppError('IN_USE');
  db.slots = db.slots.filter((s) => s.doctor_id !== doctorId);
  db.doctors = db.doctors.filter((d) => d.id !== doctorId);
  const account = db.profiles.find((p) => p.id === doctor.profile_id);
  if (account) Object.assign(account, { role: 'patient' as Role, updated_at: nowIso() });
}

// ---------- slots ----------

export async function adminAddSlots(adminId: string, doctorId: string, drafts: readonly SlotDraft[]) {
  if (isRemote()) return actions.addSlots(doctorId, drafts);
  await delay(400);
  requireAdmin(adminId);
  if (!db.doctors.some((d) => d.id === doctorId)) throw new AppError('NOT_FOUND');
  const result = insertSlots(doctorId, drafts);
  emitChange();
  return result;
}

/** Deletes free slots; booked or history-referenced ones are kept and counted as skipped. */
export async function adminDeleteSlots(adminId: string, ids: readonly string[]) {
  if (isRemote()) return actions.deleteSlots(ids);
  await delay(300);
  requireAdmin(adminId);
  const removable = new Set(
    ids.filter((id) => {
      const slot = db.slots.find((s) => s.id === id);
      const lock = slot && slotLock(slot, db.appointments);
      return slot && (!lock || lock === 'PAST');
    }),
  );
  db.slots = db.slots.filter((s) => !removable.has(s.id));
  emitChange();
  return { deleted: removable.size, skipped: ids.length - removable.size };
}

// ---------- specialties ----------

export async function adminSaveSpecialty(adminId: string, input: { id?: string; name: string; description: string }): Promise<void> {
  if (isRemote()) {
    return rpcWrite('admin_save_specialty', {
      p_specialty_id: input.id ? Number(input.id) : null,
      p_name: input.name.trim(),
      p_description: input.description.trim(),
    });
  }
  await delay(300);
  requireAdmin(adminId);
  const name = input.name.trim();
  if (!name) throw new AppError('VALIDATION');
  if (db.specialties.some((s) => s.id !== input.id && s.name.trim().toLowerCase() === name.toLowerCase())) {
    throw new AppError('NAME_TAKEN');
  }
  if (input.id) {
    const s = db.specialties.find((x) => x.id === input.id);
    if (!s) throw new AppError('NOT_FOUND');
    s.name = name;
    s.description = input.description.trim();
  } else {
    db.specialties.push({ id: 's-' + uid(), name, description: input.description.trim(), created_at: nowIso() });
  }
  emitChange();
}

export async function adminDeleteSpecialty(adminId: string, id: string): Promise<void> {
  if (isRemote()) return actions.deleteSpecialty(id);
  await delay(300);
  requireAdmin(adminId);
  if (!db.specialties.some((s) => s.id === id)) throw new AppError('NOT_FOUND');
  if (db.doctors.some((d) => d.specialty_id === id) || db.followUps.some((f) => f.specialty_id === id)) {
    throw new AppError('IN_USE');
  }
  db.specialties = db.specialties.filter((s) => s.id !== id);
  emitChange();
}

// ---------- accounts ----------

/**
 * Web: RPC admin_set_user_role. Promoting to doctor creates the professional record (0 years of
 * experience); demoting a doctor removes it, which is blocked once they have appointments.
 */
export async function adminSetUserRole(
  adminId: string,
  profileId: string,
  role: Role,
  doctorInfo?: { specialty_id: string; room: string; consultation_fee: number },
): Promise<void> {
  if (isRemote()) {
    if (profileId === adminId) throw new AppError('SELF_ROLE');
    return rpcWrite('admin_set_user_role', {
      p_profile_id: profileId,
      p_role: role,
      p_specialty_id: doctorInfo ? Number(doctorInfo.specialty_id) : null,
      p_room: doctorInfo?.room.trim() ?? null,
      p_consultation_fee: doctorInfo?.consultation_fee ?? null,
    });
  }
  await delay(400);
  requireAdmin(adminId);
  if (profileId === adminId) throw new AppError('SELF_ROLE');
  const account = db.profiles.find((p) => p.id === profileId);
  if (!account) throw new AppError('NOT_FOUND');
  if (account.role === role) return;
  const doctor = db.doctors.find((d) => d.profile_id === profileId);
  if (account.role === 'doctor' && doctor) {
    if (db.appointments.some((a) => a.doctor_id === doctor.id)) throw new AppError('ROLE_BLOCKED');
    removeDoctor(doctor.id);
  }
  if (role === 'doctor') {
    if (!doctorInfo || !db.specialties.some((s) => s.id === doctorInfo.specialty_id)) throw new AppError('VALIDATION');
    db.doctors.push({
      id: 'd-' + uid(),
      profile_id: profileId,
      specialty_id: doctorInfo.specialty_id,
      branch_id: db.branches.find((b) => b.is_active)?.id ?? '',
      bio: '',
      room: doctorInfo.room.trim(),
      years_experience: 0,
      consultation_fee: doctorInfo.consultation_fee,
      is_active: true,
      created_at: nowIso(),
    });
  }
  account.role = role;
  account.updated_at = nowIso();
  emitChange();
}
