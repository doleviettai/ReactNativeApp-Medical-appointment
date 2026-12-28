/**
 * Repository for Doctor Absence & Bulk Reschedule (R5: pure TS).
 * Implements atomic slot locking, concurrency claim guards, per-item rollback on failure,
 * full audit logging, and post-commit deduplicated patient notifications.
 */
import {
  classifyAffectedAppointment,
  isReassignableCategory,
  isSlotInAbsenceSession,
  rankSubstituteDoctors,
  summarizeAffectedAppointments,
  validateReassignment,
  type AffectedPreviewSummary,
} from '../domain/absence-rules';
import { slotInstant } from '../domain/appointment-rules';
import type {
  AbsenceSession,
  DoctorAbsence,
  DoctorCard,
  RescheduleBatch,
  RescheduleBatchItem,
  RescheduleStrategy,
  SubstituteDoctorSuggestion,
  TimeSlot,
} from '../domain/types';
import { AppError } from '../errors';
import { fmtDate, timeLabel } from '../utils/format';
import { isRemote, rpcWrite, sync } from './remote';
import {
  db,
  delay,
  doctorCard,
  emitChange,
  enqueueNotification,
  logEvent,
  nowIso,
  requireAdmin,
  setDoctor,
  uid,
  views,
  writeAuditLog,
} from './store';

/** Concurrency guard preventing two simultaneous Admins from claiming the same TimeSlot. */
const inFlightSlotClaims = new Set<string>();

export interface AbsencePreview {
  doctor: DoctorCard;
  branchId: string;
  absenceDate: string;
  session: AbsenceSession;
  slotsToLock: TimeSlot[];
  affected: AffectedPreviewSummary;
  substitutes: SubstituteDoctorSuggestion[];
}

const isIsoDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

export async function previewDoctorAbsence(
  adminId: string,
  input: { doctorId: string; branchId: string; absenceDate: string; session: AbsenceSession },
): Promise<AbsencePreview> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'slots', 'absences', 'branches'], 150);
  requireAdmin(adminId);
  if (!isIsoDate(input.absenceDate)) throw new AppError('VALIDATION');

  const doctor = doctorCard(input.doctorId);
  if (!doctor) throw new AppError('NOT_FOUND');

  const slotsToLock = db.slots
    .filter((s) => s.doctor_id === input.doctorId && isSlotInAbsenceSession(s, input.absenceDate, input.session))
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .map((s) => ({ ...s }));

  const slotIds = new Set(slotsToLock.map((s) => s.id));
  const affectedViews = views(db.appointments.filter((a) => slotIds.has(a.slot_id)));
  const affected = summarizeAffectedAppointments(affectedViews);

  const allDoctors = db.doctors
    .map((d) => doctorCard(d.id))
    .filter((c): c is DoctorCard => c !== null);

  const substitutes = rankSubstituteDoctors({
    absentDoctor: doctor,
    branchId: input.branchId,
    absenceDate: input.absenceDate,
    session: input.session,
    candidates: allDoctors,
    allSlots: db.slots,
    activeAbsences: db.absences,
  });

  return {
    doctor,
    branchId: input.branchId,
    absenceDate: input.absenceDate,
    session: input.session,
    slotsToLock,
    affected,
    substitutes,
  };
}

export async function createDoctorAbsence(
  adminId: string,
  input: { doctorId: string; branchId: string; absenceDate: string; session: AbsenceSession; reason: string },
  options: { notifyFailureHook?: () => void } = {},
): Promise<{ absence: DoctorAbsence; lockedSlotsCount: number; affectedCount: number }> {
  if (isRemote()) {
    const result = await rpcWrite<{ absence: DoctorAbsence & { id: number | string }; lockedSlotsCount: number; affectedCount: number }>(
      'app_admin_create_absence',
      {
        p_doctor_id: input.doctorId,
        p_branch_id: input.branchId || null,
        p_date: input.absenceDate,
        p_session: input.session,
        p_reason: input.reason,
      },
    );
    return { ...result, absence: { ...result.absence, id: String(result.absence.id) } };
  }
  await delay(250);
  requireAdmin(adminId);
  const reason = input.reason.trim();
  if (!reason) throw new AppError('REASON_REQUIRED');
  if (!isIsoDate(input.absenceDate)) throw new AppError('VALIDATION');
  const doctor = doctorCard(input.doctorId);
  if (!doctor) throw new AppError('NOT_FOUND');

  const duplicate = db.absences.find(
    (ab) =>
      ab.status === 'active' &&
      ab.doctor_id === input.doctorId &&
      ab.absence_date === input.absenceDate &&
      (ab.session === input.session || ab.session === 'full_day' || input.session === 'full_day'),
  );
  if (duplicate) throw new AppError('CONFLICT');

  const ts = nowIso();
  const absence: DoctorAbsence = {
    id: 'abs-' + uid(),
    doctor_id: input.doctorId,
    branch_id: input.branchId,
    absence_date: input.absenceDate,
    session: input.session,
    reason,
    status: 'active',
    created_by: adminId,
    created_at: ts,
    reopened_by: null,
    reopened_at: null,
  };

  // Step 1 & 2: Commit absence + lock slots
  db.absences.unshift(absence);
  const matchingSlots = db.slots.filter(
    (s) => s.doctor_id === input.doctorId && isSlotInAbsenceSession(s, input.absenceDate, input.session),
  );
  for (const s of matchingSlots) {
    s.is_locked = true;
    s.locked_reason = reason;
    s.absence_id = absence.id;
  }

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'lock_doctor_schedule',
    entityType: 'doctor_absence',
    entityId: absence.id,
    beforeData: null,
    afterData: {
      doctor_id: absence.doctor_id,
      absence_date: absence.absence_date,
      session: absence.session,
      locked_slots: matchingSlots.length,
    },
    reason,
  });

  emitChange();

  // Post-commit notifications (errors never roll back the committed absence)
  const slotIds = new Set(matchingSlots.map((s) => s.id));
  const affectedAppts = db.appointments.filter((a) => slotIds.has(a.slot_id));
  try {
    options.notifyFailureHook?.();
    for (const a of affectedAppts) {
      if (a.status === 'cancelled' || a.status === 'completed' || a.status === 'no_show') continue;
      enqueueNotification({
        userId: a.patient_id,
        category: 'doctor_absence',
        title: 'Thông báo bác sĩ nghỉ đột xuất',
        body: `${doctor.profile.full_name} có lịch nghỉ đột xuất ngày ${fmtDate(input.absenceDate)}. Phòng khám đang điều phối lại lịch hẹn #${a.id} cho bạn.`,
        deepLink: '/client/appointments',
        dedupeKey: `absence-${absence.id}-appt-${a.id}`,
      });
    }
  } catch {
    // Notification delivery failure is isolated from the committed business transaction.
  }

  return { absence: { ...absence }, lockedSlotsCount: matchingSlots.length, affectedCount: affectedAppts.length };
}

export async function reopenDoctorAbsence(
  adminId: string,
  absenceId: string,
  reason = 'Mở lại lịch làm việc',
): Promise<DoctorAbsence> {
  if (isRemote()) {
    await rpcWrite('app_admin_reopen_absence', { p_absence_id: Number(absenceId), p_reason: reason });
    await sync(['absences']);
    const reopened = db.absences.find((ab) => ab.id === absenceId);
    if (!reopened) throw new AppError('NOT_FOUND');
    return { ...reopened };
  }
  await delay(200);
  requireAdmin(adminId);
  const absence = db.absences.find((ab) => ab.id === absenceId);
  if (!absence) throw new AppError('NOT_FOUND');
  if (absence.status === 'reopened') throw new AppError('STATE_CHANGED');

  const before = { status: absence.status };
  absence.status = 'reopened';
  absence.reopened_by = adminId;
  absence.reopened_at = nowIso();

  for (const s of db.slots) {
    if (s.absence_id === absence.id) {
      s.is_locked = false;
      s.locked_reason = '';
      s.absence_id = null;
    }
  }

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'reopen_doctor_schedule',
    entityType: 'doctor_absence',
    entityId: absence.id,
    beforeData: before,
    afterData: { status: absence.status },
    reason,
  });

  emitChange();
  return { ...absence };
}

export interface BulkRescheduleInstruction {
  appointmentId: string;
  strategy: RescheduleStrategy;
  targetDoctorId?: string;
  targetSlotId?: string;
}

export async function executeBulkReschedule(
  adminId: string,
  input: {
    absenceId: string;
    reason: string;
    instructions: readonly BulkRescheduleInstruction[];
  },
  options: { notifyFailureHook?: () => void } = {},
): Promise<RescheduleBatch> {
  if (isRemote()) {
    const id = await rpcWrite<number>('app_admin_bulk_reschedule', {
      p_absence_id: Number(input.absenceId),
      p_reason: input.reason,
      p_instructions: input.instructions,
    });
    await sync(['batches']);
    const done = db.rescheduleBatches.find((b) => b.id === String(id));
    if (!done) throw new AppError('NOT_FOUND');
    return { ...done, items: done.items.map((i) => ({ ...i })) };
  }
  await delay(250);
  requireAdmin(adminId);
  const reason = input.reason.trim();
  if (!reason) throw new AppError('REASON_REQUIRED');

  const absence = db.absences.find((ab) => ab.id === input.absenceId);
  if (!absence) throw new AppError('NOT_FOUND');
  if (absence.status !== 'active') throw new AppError('STATE_CHANGED');

  const batchId = 'rb-' + uid();
  const ts = nowIso();
  const items: RescheduleBatchItem[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  const postCommitNotifications: Parameters<typeof enqueueNotification>[0][] = [];

  for (const inst of input.instructions) {
    const appt = db.appointments.find((a) => a.id === inst.appointmentId);
    if (!appt) {
      failedCount++;
      items.push({
        id: 'rbi-' + uid(),
        batch_id: batchId,
        appointment_id: inst.appointmentId,
        strategy: inst.strategy,
        before_doctor_id: '',
        before_slot_id: '',
        after_doctor_id: inst.targetDoctorId ?? null,
        after_slot_id: inst.targetSlotId ?? null,
        status: 'failed',
        error_code: 'NOT_FOUND',
        updated_at: nowIso(),
      });
      continue;
    }

    const beforeDoctorId = appt.doctor_id;
    const beforeSlotId = appt.slot_id;
    const claimedSlotId = inst.targetSlotId ?? null;

    // Atomic per-appointment claim & rollback guard
    if (claimedSlotId && inFlightSlotClaims.has(claimedSlotId)) {
      failedCount++;
      items.push({
        id: 'rbi-' + uid(),
        batch_id: batchId,
        appointment_id: appt.id,
        strategy: inst.strategy,
        before_doctor_id: beforeDoctorId,
        before_slot_id: beforeSlotId,
        after_doctor_id: inst.targetDoctorId ?? null,
        after_slot_id: claimedSlotId,
        status: 'failed',
        error_code: 'SLOT_TAKEN',
        updated_at: nowIso(),
      });
      continue;
    }

    if (claimedSlotId) inFlightSlotClaims.add(claimedSlotId);

    try {
      // Protect non-reassignable categories (completed, ongoing, checked_in, cancelled) across ALL strategies.
      const category = classifyAffectedAppointment(appt);
      if (!isReassignableCategory(category)) {
        throw new AppError('ACTION_NOT_ALLOWED');
      }

      // Guard against concurrent admin rescheduling the same appointment twice.
      const currentSlot = db.slots.find((s) => s.id === appt.slot_id);
      if (
        !currentSlot ||
        appt.doctor_id !== absence.doctor_id ||
        !isSlotInAbsenceSession(currentSlot, absence.absence_date, absence.session)
      ) {
        throw new AppError('STATE_CHANGED');
      }

      if (inst.strategy === 'reassign_doctor' || inst.strategy === 'change_slot') {
        const targetDoctorId = inst.strategy === 'reassign_doctor' ? (inst.targetDoctorId ?? '') : appt.doctor_id;
        const targetSlot = db.slots.find((s) => s.id === inst.targetSlotId);
        const targetDoctor = doctorCard(targetDoctorId);

        if (!targetSlot || !targetDoctor) {
          throw new AppError('NOT_FOUND');
        }

        const validationError = validateReassignment({
          appointment: appt,
          targetSlot,
          targetDoctor,
          allAppointments: db.appointments,
          allSlots: db.slots,
          activeAbsences: db.absences,
        });
        if (validationError) {
          throw new AppError(validationError);
        }

        // Apply atomic state transition
        if (appt.hold_expires_at) {
          throw new AppError('ACTION_NOT_ALLOWED');
        }
        const oldSlot = db.slots.find((s) => s.id === appt.slot_id);
        if (oldSlot) oldSlot.is_booked = false;
        targetSlot.is_booked = true;
        setDoctor(appt, targetDoctor.doctor.id);
        appt.slot_id = targetSlot.id;
        appt.branch_id = targetSlot.branch_id ?? targetDoctor.doctor.branch_id ?? appt.branch_id;
        appt.checkin_qr_expires_at = new Date(slotInstant(targetSlot, true) + 30 * 60_000).toISOString();
        appt.patient_reselect_required = false;
        appt.needs_manual_reschedule = false;
        appt.updated_at = nowIso();

        logEvent(appt, 'reschedule', 'admin', { reason, oldSlotId: beforeSlotId });
        writeAuditLog({
          actorId: adminId,
          actorRole: 'admin',
          action: inst.strategy === 'reassign_doctor' ? 'reassign_doctor' : 'change_slot',
          entityType: 'appointment',
          entityId: appt.id,
          beforeData: { doctor_id: beforeDoctorId, slot_id: beforeSlotId },
          afterData: { doctor_id: appt.doctor_id, slot_id: appt.slot_id },
          reason,
        });

        postCommitNotifications.push({
          userId: appt.patient_id,
          category: 'appointment_rescheduled',
          title:
            inst.strategy === 'reassign_doctor'
              ? 'Lịch khám đã được chuyển sang bác sĩ thay thế'
              : 'Lịch khám đã được chuyển khung giờ mới',
          body: `Lịch hẹn #${appt.id} được chuyển sang ${targetDoctor.profile.full_name} lúc ${timeLabel(targetSlot.start_time)} ngày ${fmtDate(targetSlot.slot_date)}.`,
          deepLink: '/client/appointments',
          dedupeKey: `reschedule-${batchId}-${appt.id}`,
        });
      } else if (inst.strategy === 'notify_patient_reselect') {
        const oldSlot = db.slots.find((s) => s.id === appt.slot_id);
        if (oldSlot) oldSlot.is_booked = false;
        appt.patient_reselect_required = true;
        appt.needs_manual_reschedule = false;
        appt.updated_at = nowIso();

        writeAuditLog({
          actorId: adminId,
          actorRole: 'admin',
          action: 'change_slot',
          entityType: 'appointment',
          entityId: appt.id,
          beforeData: { slot_id: beforeSlotId },
          afterData: { patient_reselect_required: true },
          reason,
        });

        postCommitNotifications.push({
          userId: appt.patient_id,
          category: 'reselect_required',
          title: 'Vui lòng chọn lại khung giờ khám',
          body: `Bác sĩ nghỉ đột xuất. Bạn vui lòng chọn lại khung giờ phù hợp cho lịch hẹn #${appt.id}.`,
          deepLink: `/client/reschedule?id=${appt.id}`,
          dedupeKey: `reselect-${batchId}-${appt.id}`,
        });
      } else {
        appt.needs_manual_reschedule = true;
        appt.updated_at = nowIso();
        writeAuditLog({
          actorId: adminId,
          actorRole: 'admin',
          action: 'change_slot',
          entityType: 'appointment',
          entityId: appt.id,
          beforeData: { needs_manual_reschedule: false },
          afterData: { needs_manual_reschedule: true },
          reason,
        });
      }

      succeededCount++;
      items.push({
        id: 'rbi-' + uid(),
        batch_id: batchId,
        appointment_id: appt.id,
        strategy: inst.strategy,
        before_doctor_id: beforeDoctorId,
        before_slot_id: beforeSlotId,
        after_doctor_id: appt.doctor_id,
        after_slot_id: appt.slot_id,
        status: 'succeeded',
        error_code: null,
        updated_at: nowIso(),
      });
    } catch (err) {
      failedCount++;
      items.push({
        id: 'rbi-' + uid(),
        batch_id: batchId,
        appointment_id: appt.id,
        strategy: inst.strategy,
        before_doctor_id: beforeDoctorId,
        before_slot_id: beforeSlotId,
        after_doctor_id: inst.targetDoctorId ?? null,
        after_slot_id: inst.targetSlotId ?? null,
        status: 'failed',
        error_code: err instanceof AppError ? err.code : 'UNKNOWN',
        updated_at: nowIso(),
      });
    } finally {
      if (claimedSlotId) inFlightSlotClaims.delete(claimedSlotId);
    }
  }

  const batch: RescheduleBatch = {
    id: batchId,
    absence_id: input.absenceId,
    executed_by: adminId,
    reason,
    total_count: items.length,
    succeeded_count: succeededCount,
    failed_count: failedCount,
    created_at: ts,
    items,
  };
  db.rescheduleBatches.unshift(batch);
  emitChange();

  // Send notifications AFTER commit; failures never roll back the batch
  try {
    options.notifyFailureHook?.();
    for (const n of postCommitNotifications) {
      enqueueNotification(n);
    }
  } catch {
    // Isolated notification failure
  }

  return { ...batch, items: batch.items.map((i) => ({ ...i })) };
}

export async function listDoctorAbsences(adminId: string): Promise<{
  absences: DoctorAbsence[];
  batches: RescheduleBatch[];
}> {
  await sync(['profiles', 'absences', 'batches'], 120);
  requireAdmin(adminId);
  return {
    absences: db.absences.map((a) => ({ ...a })),
    batches: db.rescheduleBatches.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i })) })),
  };
}
