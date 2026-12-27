/**
 * Offline data bundle builders & idempotent mutation executors (R5: pure TS).
 * Strictly enforces:
 * - Patient can only fetch their own bundle (no cross-patient leakage).
 * - Doctor only receives today's assigned schedule & essential prep info (no full sensitive records dump).
 * - Self check-in while offline is forbidden (OFFLINE_NOT_ALLOWED).
 * - Idempotency keys prevent duplicate appointments or duplicate state changes on retry.
 */
import { isActive } from '../domain/appointment-rules';
import type {
  AppointmentView,
  OfflineDoctorBundle,
  OfflinePatientBundle,
  SyncQueueItem,
} from '../domain/types';
import { AppError } from '../errors';
import { clinicDate } from '../utils/format';
import { bookAppointment, cancelByPatient, type BookingOptions } from './clinic-repository';
import { getPublishedIndoorMap } from './indoor-repository';
import { book } from './remote-actions';
import { isRemote, rpcWrite, sync } from './remote';
import { appointmentView, db, emitChange, nowIso, requireProfile, views } from './store';

/** Fetches the minimal, essential offline bundle for a patient. */
export async function fetchPatientOfflineBundle(userId: string): Promise<OfflinePatientBundle> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'branches', 'prescriptions', 'reminders', 'followUps'], 120);
  requireProfile(userId);

  const upcomingAppointments = views(
    db.appointments.filter((a) => a.patient_id === userId && isActive(a.status)),
  ).sort((a, b) => a.slot.slot_date.localeCompare(b.slot.slot_date) || a.slot.start_time.localeCompare(b.slot.start_time));

  const branches = db.branches.filter((b) => b.is_active).map((b) => ({ ...b }));
  const latestPrescriptions = db.prescriptions
    .filter((p) => p.patient_id === userId && p.status === 'active')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
    .map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })) }));

  const reminders = db.medicationReminders
    .filter((r) => r.patient_id === userId && r.status !== 'cancelled')
    .map((r) => ({ ...r }));

  const followUps = db.followUps
    .filter((f) => f.patient_id === userId && f.status === 'pending')
    .map((f) => ({ ...f }));

  const emergencyContacts = branches.map((b) => ({
    branchName: b.name,
    phone: b.phone,
    emergencyPhone: b.emergency_phone || b.phone,
    address: b.address,
  }));

  // Pre-warm published indoor maps for active branches used by patient appointments so offline indoor nav works immediately
  const branchIdsToCache = new Set<string>([
    ...upcomingAppointments.map((a) => a.appointment.branch_id || a.doctor.doctor.branch_id || '').filter(Boolean),
    ...branches.slice(0, 2).map((b) => b.id),
  ]);
  await Promise.allSettled([...branchIdsToCache].map((bid) => getPublishedIndoorMap(bid)));

  return {
    userId,
    syncedAt: nowIso(),
    upcomingAppointments,
    branches,
    latestPrescriptions,
    reminders,
    followUps,
    emergencyContacts,
  };
}

/**
 * Fetches today's schedule bundle for a doctor.
 * Intentionally excludes full historical medical records of unrelated patients.
 */
export async function fetchDoctorOfflineBundle(userId: string, now: Date = new Date()): Promise<OfflineDoctorBundle> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'slots', 'branches'], 120);
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  if (!doctor) throw new AppError('FORBIDDEN');
  const today = clinicDate(now);

  const todaySlots = db.slots
    .filter((s) => s.doctor_id === doctor.id && s.slot_date === today)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((s) => ({ ...s }));

  const todaySlotIds = new Set(todaySlots.map((s) => s.id));
  const todayAppointments = views(
    db.appointments.filter((a) => a.doctor_id === doctor.id && todaySlotIds.has(a.slot_id)),
  ).sort((a, b) => a.slot.start_time.localeCompare(b.slot.start_time));

  const branch = db.branches.find((b) => b.id === doctor.branch_id) ?? null;
  if (branch?.id) {
    await Promise.allSettled([getPublishedIndoorMap(branch.id)]);
  }

  return {
    userId,
    doctorId: doctor.id,
    syncedAt: nowIso(),
    todayDate: today,
    todayAppointments,
    todaySlots,
    branch: branch ? { ...branch } : null,
  };
}

/**
 * Idempotent booking wrapper: if the same idempotencyKey already succeeded on the server,
 * returns the existing AppointmentView instead of creating a duplicate appointment.
 */
export async function bookAppointmentIdempotent(
  userId: string,
  slotId: string,
  reason: string,
  idempotencyKey: string,
  options: BookingOptions = {},
): Promise<AppointmentView> {
  if (isRemote()) return book(slotId, reason, { idempotencyKey, followUpId: await pendingFollowUpId(options.followUpOfId), pay: options.pay });
  const existing = db.idempotencyKeys[idempotencyKey];
  if (existing && existing.userId === userId && existing.operation === 'book_appointment') {
    const appt = db.appointments.find((a) => a.id === existing.resourceId);
    if (appt) {
      const view = appointmentView(appt);
      if (view) return view;
    }
  }
  const created = await bookAppointment(userId, slotId, reason, options);
  db.idempotencyKeys[idempotencyKey] = {
    userId,
    operation: 'book_appointment',
    resourceId: created.appointment.id,
    createdAt: nowIso(),
  };
  return created;
}

/** Guard: check-in is never allowed offline and always requires server confirmation. */
export function assertOnlineForCheckIn(isOnline: boolean): void {
  if (!isOnline) {
    throw new AppError('OFFLINE_NOT_ALLOWED');
  }
}

async function pendingFollowUpId(appointmentId?: string | null): Promise<string | null> {
  if (!appointmentId) return null;
  await sync(['followUps']);
  return db.followUps.find((f) => f.appointment_id === appointmentId && f.status === 'pending')?.id ?? null;
}

/** Same rules as below, checked by the server. Repeating an item that already went through is a no-op. */
async function syncItemWithServer(item: SyncQueueItem): Promise<void> {
  if (item.type === 'cancel_appointment') {
    const id = String(item.payload.appointmentId ?? '');
    await sync(['appointments']);
    if (db.appointments.find((a) => a.id === id)?.status === 'cancelled') return;
    return cancelByPatient(item.user_id, id, String(item.payload.reason ?? 'Bệnh nhân yêu cầu hủy lịch'));
  }
  const id = String(item.payload.reminderId ?? '');
  await sync(['reminders']);
  if (item.type === 'medication_mark_missed' && db.medicationReminders.find((r) => r.id === id)?.status === 'taken') {
    throw new AppError('STATE_CHANGED');
  }
  try {
    await rpcWrite('app_update_reminder', {
      p_reminder_id: Number(id),
      p_status: item.type === 'medication_mark_taken' ? 'taken' : item.type === 'medication_mark_missed' ? 'missed' : 'paused',
      p_taken_at: item.payload.takenAt ?? null,
      p_expected_updated_at: item.payload.expectedUpdatedAt ?? null,
    });
  } catch (err) {
    throw err instanceof AppError && err.code === 'CONFLICT' ? new AppError('STATE_CHANGED') : err;
  }
}

/** Executes a single queued offline mutation against the server repository. */
export async function executeSyncQueueItem(item: SyncQueueItem, isOnline: boolean): Promise<void> {
  if (!isOnline) throw new AppError('NETWORK_ERROR');

  if (isRemote() && item.type !== 'book_appointment') return syncItemWithServer(item);

  switch (item.type) {
    case 'book_appointment': {
      const slotId = String(item.payload.slotId ?? '');
      const reason = String(item.payload.reason ?? '');
      const depositPaid = Boolean(item.payload.depositPaid);
      const followUpOfId = typeof item.payload.followUpOfId === 'string' ? item.payload.followUpOfId : null;
      const rawPay = item.payload.pay;
      const pay = rawPay === 'later' || rawPay === 'deposit' || rawPay === 'full' ? rawPay : undefined;
      await bookAppointmentIdempotent(item.user_id, slotId, reason, item.idempotency_key, {
        depositPaid,
        followUpOfId,
        pay,
      });
      return;
    }
    case 'cancel_appointment': {
      const appointmentId = String(item.payload.appointmentId ?? '');
      const reason = String(item.payload.reason ?? 'Bệnh nhân yêu cầu hủy lịch');
      const existing = db.idempotencyKeys[item.idempotency_key];
      if (existing && existing.userId === item.user_id && existing.operation === 'cancel_appointment') {
        return;
      }
      await cancelByPatient(item.user_id, appointmentId, reason);
      db.idempotencyKeys[item.idempotency_key] = {
        userId: item.user_id,
        operation: 'cancel_appointment',
        resourceId: appointmentId,
        createdAt: nowIso(),
      };
      return;
    }
    case 'medication_mark_taken':
    case 'medication_mark_missed':
    case 'medication_pause': {
      const existing = db.idempotencyKeys[item.idempotency_key];
      if (existing && existing.userId === item.user_id && existing.operation === item.type) {
        return;
      }
      const reminderId = String(item.payload.reminderId ?? '');
      const reminder = db.medicationReminders.find(
        (r) => r.id === reminderId && r.patient_id === item.user_id,
      );
      if (!reminder) throw new AppError('NOT_FOUND');
      if (reminder.status === 'cancelled') throw new AppError('STATE_CHANGED');

      // Medical conflict policy: never overwrite newer server state with stale offline cache.
      const expectedUpdatedAt =
        typeof item.payload.expectedUpdatedAt === 'string' ? item.payload.expectedUpdatedAt : null;
      if (expectedUpdatedAt && Date.parse(reminder.updated_at) > Date.parse(expectedUpdatedAt)) {
        throw new AppError('STATE_CHANGED');
      }
      if (reminder.status === 'taken' && item.type === 'medication_mark_missed') {
        throw new AppError('STATE_CHANGED');
      }

      const ts = nowIso();
      if (item.type === 'medication_mark_taken') {
        reminder.status = 'taken';
        reminder.taken_at = String(item.payload.takenAt ?? ts);
        reminder.paused_at = null;
      } else if (item.type === 'medication_mark_missed') {
        reminder.status = 'missed';
      } else {
        reminder.status = 'paused';
        reminder.paused_at = ts;
      }
      reminder.updated_at = ts;
      db.idempotencyKeys[item.idempotency_key] = {
        userId: item.user_id,
        operation: item.type,
        resourceId: reminder.id,
        createdAt: ts,
      };
      emitChange();
      return;
    }
  }
}
