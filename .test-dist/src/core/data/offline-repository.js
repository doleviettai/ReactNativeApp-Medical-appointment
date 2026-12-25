"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPatientOfflineBundle = fetchPatientOfflineBundle;
exports.fetchDoctorOfflineBundle = fetchDoctorOfflineBundle;
exports.bookAppointmentIdempotent = bookAppointmentIdempotent;
exports.assertOnlineForCheckIn = assertOnlineForCheckIn;
exports.executeSyncQueueItem = executeSyncQueueItem;
/**
 * Offline data bundle builders & idempotent mutation executors (R5: pure TS).
 * Strictly enforces:
 * - Patient can only fetch their own bundle (no cross-patient leakage).
 * - Doctor only receives today's assigned schedule & essential prep info (no full sensitive records dump).
 * - Self check-in while offline is forbidden (OFFLINE_NOT_ALLOWED).
 * - Idempotency keys prevent duplicate appointments or duplicate state changes on retry.
 */
const appointment_rules_1 = require("../domain/appointment-rules");
const errors_1 = require("../errors");
const format_1 = require("../utils/format");
const clinic_repository_1 = require("./clinic-repository");
const store_1 = require("./store");
/** Fetches the minimal, essential offline bundle for a patient. */
async function fetchPatientOfflineBundle(userId) {
    await (0, store_1.delay)(120);
    (0, store_1.requireProfile)(userId);
    const upcomingAppointments = (0, store_1.views)(store_1.db.appointments.filter((a) => a.patient_id === userId && (0, appointment_rules_1.isActive)(a.status))).sort((a, b) => a.slot.slot_date.localeCompare(b.slot.slot_date) || a.slot.start_time.localeCompare(b.slot.start_time));
    const branches = store_1.db.branches.filter((b) => b.is_active).map((b) => ({ ...b }));
    const latestPrescriptions = store_1.db.prescriptions
        .filter((p) => p.patient_id === userId && p.status === 'active')
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 5)
        .map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })) }));
    const reminders = store_1.db.medicationReminders
        .filter((r) => r.patient_id === userId && r.status !== 'cancelled')
        .map((r) => ({ ...r }));
    const followUps = store_1.db.followUps
        .filter((f) => f.patient_id === userId && f.status === 'pending')
        .map((f) => ({ ...f }));
    const emergencyContacts = branches.map((b) => ({
        branchName: b.name,
        phone: b.phone,
        emergencyPhone: b.emergency_phone || b.phone,
        address: b.address,
    }));
    return {
        userId,
        syncedAt: (0, store_1.nowIso)(),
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
async function fetchDoctorOfflineBundle(userId, now = new Date()) {
    await (0, store_1.delay)(120);
    const doctor = store_1.db.doctors.find((d) => d.profile_id === userId);
    if (!doctor)
        throw new errors_1.AppError('FORBIDDEN');
    const today = (0, format_1.clinicDate)(now);
    const todaySlots = store_1.db.slots
        .filter((s) => s.doctor_id === doctor.id && s.slot_date === today)
        .sort((a, b) => a.start_time.localeCompare(b.start_time))
        .map((s) => ({ ...s }));
    const todaySlotIds = new Set(todaySlots.map((s) => s.id));
    const todayAppointments = (0, store_1.views)(store_1.db.appointments.filter((a) => a.doctor_id === doctor.id && todaySlotIds.has(a.slot_id))).sort((a, b) => a.slot.start_time.localeCompare(b.slot.start_time));
    const branch = store_1.db.branches.find((b) => b.id === doctor.branch_id) ?? null;
    return {
        userId,
        doctorId: doctor.id,
        syncedAt: (0, store_1.nowIso)(),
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
async function bookAppointmentIdempotent(userId, slotId, reason, idempotencyKey, options = {}) {
    const existing = store_1.db.idempotencyKeys[idempotencyKey];
    if (existing && existing.userId === userId && existing.operation === 'book_appointment') {
        const appt = store_1.db.appointments.find((a) => a.id === existing.resourceId);
        if (appt) {
            const view = (0, store_1.appointmentView)(appt);
            if (view)
                return view;
        }
    }
    const created = await (0, clinic_repository_1.bookAppointment)(userId, slotId, reason, options);
    store_1.db.idempotencyKeys[idempotencyKey] = {
        userId,
        operation: 'book_appointment',
        resourceId: created.appointment.id,
        createdAt: (0, store_1.nowIso)(),
    };
    return created;
}
/** Guard: check-in is never allowed offline and always requires server confirmation. */
function assertOnlineForCheckIn(isOnline) {
    if (!isOnline) {
        throw new errors_1.AppError('OFFLINE_NOT_ALLOWED');
    }
}
/** Executes a single queued offline mutation against the server repository. */
async function executeSyncQueueItem(item, isOnline) {
    if (!isOnline)
        throw new errors_1.AppError('NETWORK_ERROR');
    switch (item.type) {
        case 'book_appointment': {
            const slotId = String(item.payload.slotId ?? '');
            const reason = String(item.payload.reason ?? '');
            const depositPaid = Boolean(item.payload.depositPaid);
            const followUpOfId = typeof item.payload.followUpOfId === 'string' ? item.payload.followUpOfId : null;
            await bookAppointmentIdempotent(item.user_id, slotId, reason, item.idempotency_key, {
                depositPaid,
                followUpOfId,
            });
            return;
        }
        case 'cancel_appointment': {
            const appointmentId = String(item.payload.appointmentId ?? '');
            const reason = String(item.payload.reason ?? 'Bệnh nhân yêu cầu hủy lịch');
            const existing = store_1.db.idempotencyKeys[item.idempotency_key];
            if (existing && existing.userId === item.user_id && existing.operation === 'cancel_appointment') {
                return;
            }
            await (0, clinic_repository_1.cancelByPatient)(item.user_id, appointmentId, reason);
            store_1.db.idempotencyKeys[item.idempotency_key] = {
                userId: item.user_id,
                operation: 'cancel_appointment',
                resourceId: appointmentId,
                createdAt: (0, store_1.nowIso)(),
            };
            return;
        }
        case 'medication_mark_taken':
        case 'medication_mark_missed':
        case 'medication_pause': {
            const existing = store_1.db.idempotencyKeys[item.idempotency_key];
            if (existing && existing.userId === item.user_id && existing.operation === item.type) {
                return;
            }
            const reminderId = String(item.payload.reminderId ?? '');
            const reminder = store_1.db.medicationReminders.find((r) => r.id === reminderId && r.patient_id === item.user_id);
            if (!reminder)
                throw new errors_1.AppError('NOT_FOUND');
            if (reminder.status === 'cancelled')
                throw new errors_1.AppError('STATE_CHANGED');
            // Medical conflict policy: never overwrite newer server state with stale offline cache.
            const expectedUpdatedAt = typeof item.payload.expectedUpdatedAt === 'string' ? item.payload.expectedUpdatedAt : null;
            if (expectedUpdatedAt && Date.parse(reminder.updated_at) > Date.parse(expectedUpdatedAt)) {
                throw new errors_1.AppError('STATE_CHANGED');
            }
            if (reminder.status === 'taken' && item.type === 'medication_mark_missed') {
                throw new errors_1.AppError('STATE_CHANGED');
            }
            const ts = (0, store_1.nowIso)();
            if (item.type === 'medication_mark_taken') {
                reminder.status = 'taken';
                reminder.taken_at = String(item.payload.takenAt ?? ts);
                reminder.paused_at = null;
            }
            else if (item.type === 'medication_mark_missed') {
                reminder.status = 'missed';
            }
            else {
                reminder.status = 'paused';
                reminder.paused_at = ts;
            }
            reminder.updated_at = ts;
            store_1.db.idempotencyKeys[item.idempotency_key] = {
                userId: item.user_id,
                operation: item.type,
                resourceId: reminder.id,
                createdAt: ts,
            };
            (0, store_1.emitChange)();
            return;
        }
    }
}
