"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.previewDoctorAbsence = previewDoctorAbsence;
exports.createDoctorAbsence = createDoctorAbsence;
exports.reopenDoctorAbsence = reopenDoctorAbsence;
exports.executeBulkReschedule = executeBulkReschedule;
exports.listDoctorAbsences = listDoctorAbsences;
/**
 * Repository for Doctor Absence & Bulk Reschedule (R5: pure TS).
 * Implements atomic slot locking, concurrency claim guards, per-item rollback on failure,
 * full audit logging, and post-commit deduplicated patient notifications.
 */
const absence_rules_1 = require("../domain/absence-rules");
const errors_1 = require("../errors");
const format_1 = require("../utils/format");
const store_1 = require("./store");
/** Concurrency guard preventing two simultaneous Admins from claiming the same TimeSlot. */
const inFlightSlotClaims = new Set();
const isIsoDate = (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v))
        return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
async function previewDoctorAbsence(adminId, input) {
    await (0, store_1.delay)(150);
    (0, store_1.requireAdmin)(adminId);
    if (!isIsoDate(input.absenceDate))
        throw new errors_1.AppError('VALIDATION');
    const doctor = (0, store_1.doctorCard)(input.doctorId);
    if (!doctor)
        throw new errors_1.AppError('NOT_FOUND');
    const slotsToLock = store_1.db.slots
        .filter((s) => s.doctor_id === input.doctorId && (0, absence_rules_1.isSlotInAbsenceSession)(s, input.absenceDate, input.session))
        .sort((a, b) => a.start_time.localeCompare(b.start_time))
        .map((s) => ({ ...s }));
    const slotIds = new Set(slotsToLock.map((s) => s.id));
    const affectedViews = (0, store_1.views)(store_1.db.appointments.filter((a) => slotIds.has(a.slot_id)));
    const affected = (0, absence_rules_1.summarizeAffectedAppointments)(affectedViews);
    const allDoctors = store_1.db.doctors
        .map((d) => (0, store_1.doctorCard)(d.id))
        .filter((c) => c !== null);
    const substitutes = (0, absence_rules_1.rankSubstituteDoctors)({
        absentDoctor: doctor,
        branchId: input.branchId,
        absenceDate: input.absenceDate,
        session: input.session,
        candidates: allDoctors,
        allSlots: store_1.db.slots,
        activeAbsences: store_1.db.absences,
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
async function createDoctorAbsence(adminId, input, options = {}) {
    await (0, store_1.delay)(250);
    (0, store_1.requireAdmin)(adminId);
    const reason = input.reason.trim();
    if (!reason)
        throw new errors_1.AppError('REASON_REQUIRED');
    if (!isIsoDate(input.absenceDate))
        throw new errors_1.AppError('VALIDATION');
    const doctor = (0, store_1.doctorCard)(input.doctorId);
    if (!doctor)
        throw new errors_1.AppError('NOT_FOUND');
    const duplicate = store_1.db.absences.find((ab) => ab.status === 'active' &&
        ab.doctor_id === input.doctorId &&
        ab.absence_date === input.absenceDate &&
        (ab.session === input.session || ab.session === 'full_day' || input.session === 'full_day'));
    if (duplicate)
        throw new errors_1.AppError('CONFLICT');
    const ts = (0, store_1.nowIso)();
    const absence = {
        id: 'abs-' + (0, store_1.uid)(),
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
    store_1.db.absences.unshift(absence);
    const matchingSlots = store_1.db.slots.filter((s) => s.doctor_id === input.doctorId && (0, absence_rules_1.isSlotInAbsenceSession)(s, input.absenceDate, input.session));
    for (const s of matchingSlots) {
        s.is_locked = true;
        s.locked_reason = reason;
        s.absence_id = absence.id;
    }
    (0, store_1.writeAuditLog)({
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
    (0, store_1.emitChange)();
    // Post-commit notifications (errors never roll back the committed absence)
    const slotIds = new Set(matchingSlots.map((s) => s.id));
    const affectedAppts = store_1.db.appointments.filter((a) => slotIds.has(a.slot_id));
    try {
        options.notifyFailureHook?.();
        for (const a of affectedAppts) {
            if (a.status === 'cancelled' || a.status === 'completed' || a.status === 'no_show')
                continue;
            (0, store_1.enqueueNotification)({
                userId: a.patient_id,
                category: 'doctor_absence',
                title: 'Thông báo bác sĩ nghỉ đột xuất',
                body: `${doctor.profile.full_name} có lịch nghỉ đột xuất ngày ${(0, format_1.fmtDate)(input.absenceDate)}. Phòng khám đang điều phối lại lịch hẹn #${a.id} cho bạn.`,
                deepLink: '/client/appointments',
                dedupeKey: `absence-${absence.id}-appt-${a.id}`,
            });
        }
    }
    catch {
        // Notification delivery failure is isolated from the committed business transaction.
    }
    return { absence: { ...absence }, lockedSlotsCount: matchingSlots.length, affectedCount: affectedAppts.length };
}
async function reopenDoctorAbsence(adminId, absenceId, reason = 'Mở lại lịch làm việc') {
    await (0, store_1.delay)(200);
    (0, store_1.requireAdmin)(adminId);
    const absence = store_1.db.absences.find((ab) => ab.id === absenceId);
    if (!absence)
        throw new errors_1.AppError('NOT_FOUND');
    if (absence.status === 'reopened')
        throw new errors_1.AppError('STATE_CHANGED');
    const before = { status: absence.status };
    absence.status = 'reopened';
    absence.reopened_by = adminId;
    absence.reopened_at = (0, store_1.nowIso)();
    for (const s of store_1.db.slots) {
        if (s.absence_id === absence.id) {
            s.is_locked = false;
            s.locked_reason = '';
            s.absence_id = null;
        }
    }
    (0, store_1.writeAuditLog)({
        actorId: adminId,
        actorRole: 'admin',
        action: 'reopen_doctor_schedule',
        entityType: 'doctor_absence',
        entityId: absence.id,
        beforeData: before,
        afterData: { status: absence.status },
        reason,
    });
    (0, store_1.emitChange)();
    return { ...absence };
}
async function executeBulkReschedule(adminId, input, options = {}) {
    await (0, store_1.delay)(250);
    (0, store_1.requireAdmin)(adminId);
    const reason = input.reason.trim();
    if (!reason)
        throw new errors_1.AppError('REASON_REQUIRED');
    const absence = store_1.db.absences.find((ab) => ab.id === input.absenceId);
    if (!absence)
        throw new errors_1.AppError('NOT_FOUND');
    if (absence.status !== 'active')
        throw new errors_1.AppError('STATE_CHANGED');
    const batchId = 'rb-' + (0, store_1.uid)();
    const ts = (0, store_1.nowIso)();
    const items = [];
    let succeededCount = 0;
    let failedCount = 0;
    const postCommitNotifications = [];
    for (const inst of input.instructions) {
        const appt = store_1.db.appointments.find((a) => a.id === inst.appointmentId);
        if (!appt) {
            failedCount++;
            items.push({
                id: 'rbi-' + (0, store_1.uid)(),
                batch_id: batchId,
                appointment_id: inst.appointmentId,
                strategy: inst.strategy,
                before_doctor_id: '',
                before_slot_id: '',
                after_doctor_id: inst.targetDoctorId ?? null,
                after_slot_id: inst.targetSlotId ?? null,
                status: 'failed',
                error_code: 'NOT_FOUND',
                updated_at: (0, store_1.nowIso)(),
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
                id: 'rbi-' + (0, store_1.uid)(),
                batch_id: batchId,
                appointment_id: appt.id,
                strategy: inst.strategy,
                before_doctor_id: beforeDoctorId,
                before_slot_id: beforeSlotId,
                after_doctor_id: inst.targetDoctorId ?? null,
                after_slot_id: claimedSlotId,
                status: 'failed',
                error_code: 'SLOT_TAKEN',
                updated_at: (0, store_1.nowIso)(),
            });
            continue;
        }
        if (claimedSlotId)
            inFlightSlotClaims.add(claimedSlotId);
        try {
            // Protect non-reassignable categories (completed, ongoing, checked_in, cancelled) across ALL strategies.
            const category = (0, absence_rules_1.classifyAffectedAppointment)(appt);
            if (!(0, absence_rules_1.isReassignableCategory)(category)) {
                throw new errors_1.AppError('ACTION_NOT_ALLOWED');
            }
            // Guard against concurrent admin rescheduling the same appointment twice.
            const currentSlot = store_1.db.slots.find((s) => s.id === appt.slot_id);
            if (!currentSlot ||
                appt.doctor_id !== absence.doctor_id ||
                !(0, absence_rules_1.isSlotInAbsenceSession)(currentSlot, absence.absence_date, absence.session)) {
                throw new errors_1.AppError('STATE_CHANGED');
            }
            if (inst.strategy === 'reassign_doctor' || inst.strategy === 'change_slot') {
                const targetDoctorId = inst.strategy === 'reassign_doctor' ? (inst.targetDoctorId ?? '') : appt.doctor_id;
                const targetSlot = store_1.db.slots.find((s) => s.id === inst.targetSlotId);
                const targetDoctor = (0, store_1.doctorCard)(targetDoctorId);
                if (!targetSlot || !targetDoctor) {
                    throw new errors_1.AppError('NOT_FOUND');
                }
                const validationError = (0, absence_rules_1.validateReassignment)({
                    appointment: appt,
                    targetSlot,
                    targetDoctor,
                    allAppointments: store_1.db.appointments,
                    allSlots: store_1.db.slots,
                    activeAbsences: store_1.db.absences,
                });
                if (validationError) {
                    throw new errors_1.AppError(validationError);
                }
                // Apply atomic state transition
                const oldSlot = store_1.db.slots.find((s) => s.id === appt.slot_id);
                if (oldSlot)
                    oldSlot.is_booked = false;
                targetSlot.is_booked = true;
                appt.doctor_id = targetDoctor.doctor.id;
                appt.slot_id = targetSlot.id;
                appt.branch_id = targetSlot.branch_id ?? targetDoctor.doctor.branch_id ?? appt.branch_id;
                appt.patient_reselect_required = false;
                appt.needs_manual_reschedule = false;
                appt.updated_at = (0, store_1.nowIso)();
                (0, store_1.logEvent)(appt, 'reschedule', 'admin', { reason, oldSlotId: beforeSlotId });
                (0, store_1.writeAuditLog)({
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
                    title: inst.strategy === 'reassign_doctor'
                        ? 'Lịch khám đã được chuyển sang bác sĩ thay thế'
                        : 'Lịch khám đã được chuyển khung giờ mới',
                    body: `Lịch hẹn #${appt.id} được chuyển sang ${targetDoctor.profile.full_name} lúc ${(0, format_1.timeLabel)(targetSlot.start_time)} ngày ${(0, format_1.fmtDate)(targetSlot.slot_date)}.`,
                    deepLink: '/client/appointments',
                    dedupeKey: `reschedule-${batchId}-${appt.id}`,
                });
            }
            else if (inst.strategy === 'notify_patient_reselect') {
                const oldSlot = store_1.db.slots.find((s) => s.id === appt.slot_id);
                if (oldSlot)
                    oldSlot.is_booked = false;
                appt.patient_reselect_required = true;
                appt.needs_manual_reschedule = false;
                appt.updated_at = (0, store_1.nowIso)();
                (0, store_1.writeAuditLog)({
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
                    deepLink: '/client/booking',
                    dedupeKey: `reselect-${batchId}-${appt.id}`,
                });
            }
            else {
                appt.needs_manual_reschedule = true;
                appt.updated_at = (0, store_1.nowIso)();
                (0, store_1.writeAuditLog)({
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
                id: 'rbi-' + (0, store_1.uid)(),
                batch_id: batchId,
                appointment_id: appt.id,
                strategy: inst.strategy,
                before_doctor_id: beforeDoctorId,
                before_slot_id: beforeSlotId,
                after_doctor_id: appt.doctor_id,
                after_slot_id: appt.slot_id,
                status: 'succeeded',
                error_code: null,
                updated_at: (0, store_1.nowIso)(),
            });
        }
        catch (err) {
            failedCount++;
            items.push({
                id: 'rbi-' + (0, store_1.uid)(),
                batch_id: batchId,
                appointment_id: appt.id,
                strategy: inst.strategy,
                before_doctor_id: beforeDoctorId,
                before_slot_id: beforeSlotId,
                after_doctor_id: inst.targetDoctorId ?? null,
                after_slot_id: inst.targetSlotId ?? null,
                status: 'failed',
                error_code: err instanceof errors_1.AppError ? err.code : 'UNKNOWN',
                updated_at: (0, store_1.nowIso)(),
            });
        }
        finally {
            if (claimedSlotId)
                inFlightSlotClaims.delete(claimedSlotId);
        }
    }
    const batch = {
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
    store_1.db.rescheduleBatches.unshift(batch);
    (0, store_1.emitChange)();
    // Send notifications AFTER commit; failures never roll back the batch
    try {
        options.notifyFailureHook?.();
        for (const n of postCommitNotifications) {
            (0, store_1.enqueueNotification)(n);
        }
    }
    catch {
        // Isolated notification failure
    }
    return { ...batch, items: batch.items.map((i) => ({ ...i })) };
}
async function listDoctorAbsences(adminId) {
    await (0, store_1.delay)(120);
    (0, store_1.requireAdmin)(adminId);
    return {
        absences: store_1.db.absences.map((a) => ({ ...a })),
        batches: store_1.db.rescheduleBatches.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i })) })),
    };
}
