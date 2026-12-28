/**
 * Admin/doctor/patient writes that need more than one server call or a table update (R5: pure TS).
 * Permissions, slot locking and state checks are enforced by RLS, triggers and the SQL functions.
 */
import { slotInstant } from '../domain/appointment-rules';
import type { AppointmentStatus, AppointmentView, DoctorAction, DoctorInput, PatientRecordInput, PayChoice, PersonalInput, Profile, SlotDraft } from '../domain/types';
import { AppError } from '../errors';
import { refreshRemote, remoteClient, rpc, rpcWrite, sync, toAppError } from './remote';
import { appointmentView, db } from './store';

const orNull = (value: string | undefined) => value?.trim() || null;

async function loadAppointment(id: string): Promise<AppointmentView> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments']);
  const appointment = db.appointments.find((a) => a.id === id);
  const view = appointment && appointmentView(appointment);
  if (!view) throw new AppError('NOT_FOUND');
  return view;
}

// ---------- everyone ----------

export async function updateProfileRow(userId: string, input: PersonalInput, expectedUpdatedAt: string): Promise<Profile> {
  await updateProfileFields(userId, input, expectedUpdatedAt);
  refreshRemote();
  await sync(['profiles']);
  const profile = db.profiles.find((p) => p.id === userId);
  if (!profile) throw new AppError('NOT_FOUND');
  return { ...profile };
}

async function updateProfileFields(userId: string, input: PersonalInput, expectedUpdatedAt?: string) {
  let request = remoteClient()
    .from('profiles')
    .update({
      full_name: input.full_name.trim(),
      phone: input.phone.trim(),
      date_of_birth: input.date_of_birth || null,
      gender: input.gender || null,
      address: orNull(input.address),
    })
    .eq('id', userId);
  if (expectedUpdatedAt) request = request.eq('updated_at', expectedUpdatedAt);
  const { data, error, status } = await request.select('id');
  if (error) throw toAppError(error, status);
  if (!data.length) throw new AppError(expectedUpdatedAt ? 'CONFLICT' : 'NOT_FOUND');
}

// ---------- patient ----------

export async function book(slotId: string, reason: string, options: { idempotencyKey?: string; followUpId?: string | null; pay?: PayChoice } = {}) {
  const id = await rpcWrite<number>('app_book_appointment', {
    p_slot_id: Number(slotId),
    p_reason: reason.trim(),
    p_idempotency_key: options.idempotencyKey ?? null,
    p_follow_up_id: options.followUpId ? Number(options.followUpId) : null,
    p_pay: options.pay ?? 'later',
  });
  return loadAppointment(String(id));
}

// ---------- doctor ----------

export async function manageAppointment(
  appointmentId: string,
  action: DoctorAction | 'reschedule',
  input: { note?: string; reason?: string; slotId?: string } = {},
) {
  await sync(['appointments']);
  const appointment = db.appointments.find((a) => a.id === appointmentId);
  if (!appointment) throw new AppError('NOT_FOUND');
  if (action === 'await_results') {
    return rpcWrite('app_await_results', {
      p_appointment_id: Number(appointmentId),
      p_expected_updated_at: appointment.updated_at,
      p_waiting_for: input.reason?.trim() ?? '',
      p_note: input.note?.trim() ?? null,
    });
  }
  await rpcWrite('doctor_manage_appointment', {
    p_appointment_id: Number(appointmentId),
    p_action: action,
    p_expected_updated_at: appointment.updated_at,
    p_note: input.note?.trim() ?? null,
    p_reason: input.reason?.trim() ?? null,
    p_slot_id: input.slotId ? Number(input.slotId) : null,
  });
}

export const addSlots = (doctorId: string, slots: readonly SlotDraft[]) =>
  rpcWrite<{ created: number; skipped: number }>('app_add_slots', { p_doctor_id: doctorId, p_slots: slots });

export const deleteSlots = (ids: readonly string[]) =>
  rpcWrite<{ deleted: number; skipped: number }>('app_delete_slots', { p_ids: ids.map(Number) });

// ---------- admin ----------

/** Updates appointments that are still in one of the expected states; returns how many changed. */
async function updateAppointments(
  ids: readonly string[],
  from: readonly AppointmentStatus[],
  values: Record<string, unknown>,
  options: { notStarted?: boolean; notAwaitingResults?: boolean; notCheckedIn?: boolean; notHeld?: boolean } = {},
): Promise<number> {
  let request = remoteClient()
    .from('appointments')
    .update({ ...values, updated_at: new Date().toISOString() })
    .in('id', ids.map(Number))
    .in('status', [...from]);
  if (options.notStarted) request = request.is('started_at', null);
  if (options.notAwaitingResults) request = request.is('awaiting_results_at', null);
  if (options.notCheckedIn) request = request.is('checked_in_at', null);
  if (options.notHeld) request = request.is('hold_expires_at', null);
  const { data, error, status } = await request.select('id');
  if (error) throw toAppError(error, status);
  if (!data.length) throw new AppError('STATE_CHANGED');
  refreshRemote();
  return data.length;
}

export const confirmAppointments = (ids: readonly string[]) =>
  updateAppointments(ids, ['pending'], { status: 'confirmed' }, { notHeld: true });

export const cancelAppointment = (id: string, reason: string) =>
  updateAppointments(
    [id],
    ['pending', 'confirmed'],
    { status: 'cancelled', cancel_reason: reason.trim() },
    { notStarted: true, notAwaitingResults: true },
  );

export const completeAppointment = (id: string, note: string) =>
  updateAppointments([id], ['confirmed'], {
    status: 'completed',
    completed_at: new Date().toISOString(),
    ...(note.trim() ? { doctor_note: note.trim() } : {}),
  });

export async function markNoShow(id: string) {
  const { slot } = await loadAppointment(id);
  if (slotInstant(slot) > Date.now()) throw new AppError('ACTION_NOT_ALLOWED');
  await updateAppointments([id], ['confirmed'], { status: 'no_show' }, { notStarted: true, notCheckedIn: true });
}

export const rescheduleAppointment = (id: string, slotId: string) =>
  updateAppointments([id], ['pending', 'confirmed'], { slot_id: Number(slotId) }, { notStarted: true, notCheckedIn: true });

export async function createAppointment(input: { patientId: string; slotId: string; reason: string; status: string }): Promise<string> {
  await sync(['slots']);
  const slot = db.slots.find((s) => s.id === input.slotId);
  if (!slot) throw new AppError('NOT_FOUND');
  if (!input.reason.trim()) throw new AppError('REASON_REQUIRED');
  const id = await rpcWrite<number>('admin_create_appointment', {
    p_patient_id: input.patientId,
    p_doctor_id: slot.doctor_id,
    p_slot_id: Number(input.slotId),
    p_reason: input.reason.trim(),
    p_status: input.status,
  });
  return String(id);
}

export async function createPatient(input: PatientRecordInput): Promise<Profile> {
  const row = await rpcWrite<Profile>('admin_create_patient', {
    p_full_name: input.full_name.trim(),
    p_email: orNull(input.email),
    p_phone: input.phone.trim(),
    p_gender: input.gender || null,
    p_date_of_birth: input.date_of_birth || null,
    p_address: orNull(input.address),
    p_avatar_url: null,
  });
  return { ...row, date_of_birth: row.date_of_birth ?? '', gender: row.gender ?? '', address: row.address ?? '', avatar_url: '' };
}

export async function updatePatient(patientId: string, input: PatientRecordInput) {
  await sync(['profiles']);
  const profile = db.profiles.find((p) => p.id === patientId && p.role === 'patient');
  if (!profile) throw new AppError('NOT_FOUND');
  if (!profile.email && input.email.trim()) {
    await rpc('app_admin_set_walkin_email', { p_patient_id: patientId, p_email: input.email });
  }
  await updateProfileFields(patientId, input);
  refreshRemote();
}

export async function saveDoctor(input: DoctorInput, doctorId?: string): Promise<string> {
  await sync(['profiles', 'doctors']);
  const existing = doctorId ? db.doctors.find((d) => d.id === doctorId) : undefined;
  if (doctorId && !existing) throw new AppError('NOT_FOUND');
  const email = input.email.trim().toLowerCase();
  const profile = existing
    ? db.profiles.find((p) => p.id === existing.profile_id)
    : db.profiles.find((p) => p.email && p.email.toLowerCase() === email);
  if (!profile) throw new AppError('NO_ACCOUNT');
  return rpcWrite<string>('admin_save_doctor', {
    p_doctor_id: doctorId ?? null,
    p_profile_id: existing ? null : profile.id,
    p_full_name: input.full_name.trim(),
    p_phone: orNull(input.phone),
    p_avatar_url: orNull(profile.avatar_url),
    p_specialty_id: Number(input.specialty_id),
    p_room: input.room.trim(),
    p_years_experience: input.years_experience,
    p_consultation_fee: input.consultation_fee,
    p_bio: input.bio.trim(),
    p_is_active: input.is_active,
  });
}

export async function deleteSpecialty(id: string) {
  const { data, error, status } = await remoteClient().from('specialties').delete().eq('id', Number(id)).select('id');
  if (error) throw toAppError(error, status);
  if (!data.length) throw new AppError('NOT_FOUND');
  refreshRemote();
}
