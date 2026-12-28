/**
 * Repository for Prescriptions, Medication Reminders & Follow-ups (R5: pure TS).
 * Enforces strict role & ownership checks:
 * - Only Doctors create/update/cancel prescriptions & follow-ups for their own appointments.
 * - Patients may only read their own prescriptions and update reminder statuses (never edit prescription content).
 * - Booking a follow-up requires explicit patient consent and cancels the pending follow-up invite reminder.
 */
import {
  computeFollowUpReminderDate,
  generateRemindersFromPrescription,
} from '../domain/medication-rules';
import type {
  AppointmentView,
  FollowUp,
  MedicationReminder,
  MedicationReminderStatus,
  Prescription,
  PrescriptionItem,
} from '../domain/types';
import { AppError } from '../errors';
import { addDays, clinicDate, fmtDate } from '../utils/format';
import { bookAppointment } from './clinic-repository';
import { book } from './remote-actions';
import { isRemote, rpcWrite, sync } from './remote';
import {
  db,
  delay,
  emitChange,
  enqueueNotification,
  nowIso,
  requireProfile,
  uid,
  writeAuditLog,
} from './store';

export interface PrescriptionItemDraft {
  medication_name: string;
  strength: string;
  dosage: string;
  intake_times: string[];
  duration_days: number;
  instructions: string;
  start_date?: string;
}

function requireDoctorProfile(userId: string) {
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  if (!doctor) throw new AppError('FORBIDDEN');
  return doctor;
}

async function readPrescription(id: string) {
  await sync(['prescriptions', 'reminders']);
  const prescription = db.prescriptions.find((p) => p.id === id);
  if (!prescription) throw new AppError('NOT_FOUND');
  return {
    prescription: { ...prescription, items: prescription.items.map((i) => ({ ...i })) },
    reminders: db.medicationReminders.filter((r) => r.prescription_id === id && r.status !== 'cancelled').map((r) => ({ ...r })),
  };
}

async function readFollowUp(id: string): Promise<FollowUp> {
  await sync(['followUps']);
  const followUp = db.followUps.find((f) => f.id === id);
  if (!followUp) throw new AppError('NOT_FOUND');
  return { ...followUp };
}

/** Doctor creates a prescription for their own appointment and auto-generates medication reminders. */
export async function doctorCreatePrescription(
  doctorUserId: string,
  input: {
    appointmentId: string;
    diagnosis: string;
    instructions: string;
    items: readonly PrescriptionItemDraft[];
    timezone?: string;
  },
): Promise<{ prescription: Prescription; reminders: MedicationReminder[] }> {
  if (isRemote()) {
    const id = await rpcWrite<number>('app_create_prescription', {
      p_appointment_id: Number(input.appointmentId),
      p_diagnosis: input.diagnosis,
      p_instructions: input.instructions,
      p_items: input.items,
    });
    return readPrescription(String(id));
  }
  await delay(250);
  const doctor = requireDoctorProfile(doctorUserId);
  const appt = db.appointments.find((a) => a.id === input.appointmentId && a.doctor_id === doctor.id);
  if (!appt) throw new AppError('NOT_FOUND');
  if (appt.status !== 'confirmed' && appt.status !== 'completed') throw new AppError('ACTION_NOT_ALLOWED');
  if (!input.items.length) throw new AppError('VALIDATION');

  const isIsoDate = (v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  };

  const ts = nowIso();
  const rxId = 'rx-' + uid();
  const today = clinicDate();

  const items: PrescriptionItem[] = input.items.map((draft, idx) => {
    const startDate = draft.start_date || today;
    if (!isIsoDate(startDate)) throw new AppError('VALIDATION');
    const endDate = addDays(startDate, Math.max(0, draft.duration_days - 1));
    return {
      id: `rxi-${rxId}-${idx + 1}`,
      prescription_id: rxId,
      medication_name: draft.medication_name.trim(),
      strength: draft.strength.trim(),
      dosage: draft.dosage.trim(),
      times_per_day: draft.intake_times.length,
      intake_times: [...draft.intake_times],
      duration_days: draft.duration_days,
      instructions: draft.instructions.trim(),
      start_date: startDate,
      end_date: endDate,
    };
  });

  const prescription: Prescription = {
    id: rxId,
    appointment_id: appt.id,
    patient_id: appt.patient_id,
    doctor_id: doctor.id,
    diagnosis: input.diagnosis.trim(),
    instructions: input.instructions.trim(),
    status: 'active',
    version: 1,
    items,
    created_at: ts,
    updated_at: ts,
  };

  // Validates that every item has explicit intake_times before writing to DB
  const reminders = generateRemindersFromPrescription(prescription, input.timezone ?? 'Asia/Ho_Chi_Minh');

  db.prescriptions.unshift(prescription);
  db.medicationReminders.push(...reminders);

  writeAuditLog({
    actorId: doctorUserId,
    actorRole: 'doctor',
    action: 'create_prescription',
    entityType: 'prescription',
    entityId: prescription.id,
    beforeData: null,
    afterData: { appointment_id: appt.id, item_count: items.length, reminder_count: reminders.length },
  });

  emitChange();
  return {
    prescription: { ...prescription, items: prescription.items.map((i) => ({ ...i })) },
    reminders: reminders.map((r) => ({ ...r })),
  };
}

/**
 * Doctor revises or cancels a prescription.
 * Automatically cancels all pending reminders from the old prescription version and generates new ones if revised.
 */
export async function doctorUpdateOrCancelPrescription(
  doctorUserId: string,
  prescriptionId: string,
  mode: 'revise' | 'cancel',
  updatedItems?: readonly PrescriptionItemDraft[],
  reason = '',
): Promise<{ prescription: Prescription; cancelledReminders: number; newReminders: MedicationReminder[] }> {
  if (isRemote()) {
    await sync(['reminders']);
    const cancelledReminders = db.medicationReminders.filter(
      (r) => r.prescription_id === prescriptionId && (r.status === 'pending' || r.status === 'paused'),
    ).length;
    await rpcWrite('app_change_prescription', {
      p_prescription_id: Number(prescriptionId),
      p_mode: mode,
      p_items: updatedItems ?? null,
      p_reason: reason,
    });
    const { prescription, reminders } = await readPrescription(prescriptionId);
    return { prescription, cancelledReminders, newReminders: mode === 'revise' ? reminders : [] };
  }
  await delay(250);
  const doctor = requireDoctorProfile(doctorUserId);
  const rx = db.prescriptions.find((p) => p.id === prescriptionId && p.doctor_id === doctor.id);
  if (!rx) throw new AppError('NOT_FOUND');
  if (rx.status === 'cancelled') throw new AppError('STATE_CHANGED');

  const before = { status: rx.status, version: rx.version, item_count: rx.items.length };
  const ts = nowIso();

  // Validate revised items and build new reminders BEFORE mutating rx or cancelling old reminders.
  let nextItems: PrescriptionItem[] | null = null;
  let newReminders: MedicationReminder[] = [];
  if (mode === 'revise') {
    if (!updatedItems?.length) throw new AppError('VALIDATION');
    const today = clinicDate();
    const nextVersion = rx.version + 1;
    nextItems = updatedItems.map((draft, idx) => {
      const startDate = draft.start_date || today;
      const endDate = addDays(startDate, Math.max(0, draft.duration_days - 1));
      return {
        id: `rxi-${rx.id}-v${nextVersion}-${idx + 1}`,
        prescription_id: rx.id,
        medication_name: draft.medication_name.trim(),
        strength: draft.strength.trim(),
        dosage: draft.dosage.trim(),
        times_per_day: draft.intake_times.length,
        intake_times: [...draft.intake_times],
        duration_days: draft.duration_days,
        instructions: draft.instructions.trim(),
        start_date: startDate,
        end_date: endDate,
      };
    });
    const candidateRx: Prescription = {
      ...rx,
      version: nextVersion,
      status: 'active',
      updated_at: ts,
      items: nextItems,
    };
    newReminders = generateRemindersFromPrescription(candidateRx);
  }

  // Cancel all pending/paused reminders belonging to the old prescription
  let cancelledReminders = 0;
  for (const r of db.medicationReminders) {
    if (r.prescription_id === rx.id && (r.status === 'pending' || r.status === 'paused')) {
      r.status = 'cancelled';
      r.updated_at = ts;
      cancelledReminders++;
    }
  }

  if (mode === 'cancel') {
    rx.status = 'cancelled';
    rx.updated_at = ts;
  } else if (nextItems) {
    rx.version += 1;
    rx.status = 'active';
    rx.updated_at = ts;
    rx.items = nextItems;
    db.medicationReminders.push(...newReminders);
  }

  writeAuditLog({
    actorId: doctorUserId,
    actorRole: 'doctor',
    action: mode === 'cancel' ? 'cancel_prescription' : 'update_prescription',
    entityType: 'prescription',
    entityId: rx.id,
    beforeData: before,
    afterData: { status: rx.status, version: rx.version, cancelledReminders, newReminders: newReminders.length },
    reason,
  });

  emitChange();
  return {
    prescription: { ...rx, items: rx.items.map((i) => ({ ...i })) },
    cancelledReminders,
    newReminders: newReminders.map((r) => ({ ...r })),
  };
}

/** Doctor schedules a follow-up recommendation; automatically creates a 3-day-prior reminder. */
export async function doctorCreateFollowUp(
  doctorUserId: string,
  input: { appointmentId: string; recommendedDate: string; reason: string },
): Promise<FollowUp> {
  if (isRemote()) {
    const id = await rpcWrite<number>('app_create_follow_up', {
      p_appointment_id: Number(input.appointmentId),
      p_date: input.recommendedDate,
      p_reason: input.reason,
    });
    return readFollowUp(String(id));
  }
  await delay(200);
  const doctor = requireDoctorProfile(doctorUserId);
  const appt = db.appointments.find((a) => a.id === input.appointmentId && a.doctor_id === doctor.id);
  if (!appt) throw new AppError('NOT_FOUND');
  if (appt.status !== 'confirmed' && appt.status !== 'completed') throw new AppError('ACTION_NOT_ALLOWED');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.recommendedDate)) throw new AppError('VALIDATION');
  const parsedDate = new Date(`${input.recommendedDate}T00:00:00Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== input.recommendedDate) {
    throw new AppError('VALIDATION');
  }
  if (input.recommendedDate < clinicDate()) throw new AppError('VALIDATION');

  const ts = nowIso();
  const reminderDate = computeFollowUpReminderDate(input.recommendedDate);
  const followUp: FollowUp = {
    id: 'fu-' + uid(),
    appointment_id: appt.id,
    patient_id: appt.patient_id,
    doctor_id: doctor.id,
    specialty_id: doctor.specialty_id,
    recommended_date: input.recommendedDate,
    reminder_date: reminderDate,
    reason: input.reason.trim() || 'Tái khám theo chỉ định của bác sĩ.',
    status: 'pending',
    booked_appointment_id: null,
    created_at: ts,
    updated_at: ts,
  };
  db.followUps.unshift(followUp);

  writeAuditLog({
    actorId: doctorUserId,
    actorRole: 'doctor',
    action: 'create_follow_up',
    entityType: 'follow_up',
    entityId: followUp.id,
    beforeData: null,
    afterData: { recommended_date: followUp.recommended_date, reminder_date: followUp.reminder_date },
  });

  enqueueNotification({
    userId: appt.patient_id,
    channel: 'local',
    category: 'follow_up_reminder',
    title: 'Nhắc lịch tái khám',
    body: `Bác sĩ hẹn bạn tái khám vào ngày ${fmtDate(followUp.recommended_date)} (nhắc trước từ ${fmtDate(reminderDate)}).`,
    deepLink: '/client/medications',
    dedupeKey: `follow-up-${followUp.id}`,
  });

  emitChange();
  return { ...followUp };
}

/** Patient reads only their own prescriptions, medication reminders, and follow-ups. */
export async function listPatientMedicationsAndFollowUps(patientUserId: string): Promise<{
  prescriptions: Prescription[];
  reminders: MedicationReminder[];
  followUps: FollowUp[];
}> {
  await sync(['profiles', 'prescriptions', 'reminders', 'followUps'], 120);
  requireProfile(patientUserId);
  return {
    prescriptions: db.prescriptions
      .filter((p) => p.patient_id === patientUserId)
      .map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })) })),
    reminders: db.medicationReminders
      .filter((r) => r.patient_id === patientUserId && r.status !== 'cancelled')
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.scheduled_time.localeCompare(b.scheduled_time))
      .map((r) => ({ ...r })),
    followUps: db.followUps
      .filter((f) => f.patient_id === patientUserId)
      .map((f) => ({ ...f })),
  };
}

/**
 * Patient marks a medication reminder as taken / missed / paused / pending.
 * Never allows editing doctor's prescription content; enforces strict patient ownership.
 */
export async function patientUpdateReminderStatus(
  patientUserId: string,
  reminderId: string,
  status: Extract<MedicationReminderStatus, 'taken' | 'missed' | 'paused' | 'pending'>,
): Promise<MedicationReminder> {
  if (isRemote()) {
    const row = await rpcWrite<{ updated_at: string; taken_at: string | null; paused_at: string | null }>('app_update_reminder', {
      p_reminder_id: Number(reminderId),
      p_status: status,
    });
    await sync(['reminders']);
    const updated = db.medicationReminders.find((r) => r.id === reminderId);
    if (!updated) throw new AppError('NOT_FOUND');
    return { ...updated, status, updated_at: row.updated_at };
  }
  await delay(120);
  const reminder = db.medicationReminders.find(
    (r) => r.id === reminderId && r.patient_id === patientUserId,
  );
  if (!reminder) throw new AppError('NOT_FOUND');
  if (reminder.status === 'cancelled') throw new AppError('STATE_CHANGED');

  const ts = nowIso();
  reminder.status = status;
  if (status === 'taken') {
    reminder.taken_at = ts;
    reminder.paused_at = null;
  } else if (status === 'paused') {
    reminder.paused_at = ts;
    reminder.taken_at = null;
  } else {
    reminder.paused_at = null;
    reminder.taken_at = null;
  }
  reminder.updated_at = ts;

  emitChange();
  return { ...reminder };
}

/**
 * Patient explicitly confirms and books a follow-up appointment into a free slot.
 * Automatically marks follow-up as booked and cancels pending follow-up invitation notifications.
 */
export async function patientBookFollowUp(
  patientUserId: string,
  followUpId: string,
  slotId: string,
): Promise<{ followUp: FollowUp; appointment: AppointmentView }> {
  if (isRemote()) {
    await sync(['followUps']);
    const pending = db.followUps.find((f) => f.id === followUpId);
    if (!pending) throw new AppError('NOT_FOUND');
    const booked = await book(slotId, `Tái khám: ${pending.reason}`, { followUpId });
    return { followUp: await readFollowUp(followUpId), appointment: booked };
  }
  await delay(200);
  const followUp = db.followUps.find((f) => f.id === followUpId && f.patient_id === patientUserId);
  if (!followUp) throw new AppError('NOT_FOUND');
  if (followUp.status !== 'pending') throw new AppError('STATE_CHANGED');

  const appointment = await bookAppointment(
    patientUserId,
    slotId,
    `Tái khám: ${followUp.reason}`,
    { followUpOfId: followUp.appointment_id },
  );

  followUp.status = 'booked';
  followUp.booked_appointment_id = appointment.appointment.id;
  followUp.updated_at = nowIso();

  // Cancel pending follow-up invite notification so patient is not reminded to book again
  db.notifications = db.notifications.filter((n) => n.dedupe_key !== `follow-up-${followUp.id}`);

  emitChange();
  return { followUp: { ...followUp }, appointment };
}
