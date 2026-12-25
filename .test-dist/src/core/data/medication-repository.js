"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.doctorCreatePrescription = doctorCreatePrescription;
exports.doctorUpdateOrCancelPrescription = doctorUpdateOrCancelPrescription;
exports.doctorCreateFollowUp = doctorCreateFollowUp;
exports.listPatientMedicationsAndFollowUps = listPatientMedicationsAndFollowUps;
exports.patientUpdateReminderStatus = patientUpdateReminderStatus;
exports.patientBookFollowUp = patientBookFollowUp;
/**
 * Repository for Prescriptions, Medication Reminders & Follow-ups (R5: pure TS).
 * Enforces strict role & ownership checks:
 * - Only Doctors create/update/cancel prescriptions & follow-ups for their own appointments.
 * - Patients may only read their own prescriptions and update reminder statuses (never edit prescription content).
 * - Booking a follow-up requires explicit patient consent and cancels the pending follow-up invite reminder.
 */
const medication_rules_1 = require("../domain/medication-rules");
const errors_1 = require("../errors");
const format_1 = require("../utils/format");
const clinic_repository_1 = require("./clinic-repository");
const store_1 = require("./store");
function requireDoctorProfile(userId) {
    const doctor = store_1.db.doctors.find((d) => d.profile_id === userId);
    if (!doctor)
        throw new errors_1.AppError('FORBIDDEN');
    return doctor;
}
/** Doctor creates a prescription for their own appointment and auto-generates medication reminders. */
async function doctorCreatePrescription(doctorUserId, input) {
    await (0, store_1.delay)(250);
    const doctor = requireDoctorProfile(doctorUserId);
    const appt = store_1.db.appointments.find((a) => a.id === input.appointmentId && a.doctor_id === doctor.id);
    if (!appt)
        throw new errors_1.AppError('NOT_FOUND');
    if (!input.items.length)
        throw new errors_1.AppError('VALIDATION');
    const ts = (0, store_1.nowIso)();
    const rxId = 'rx-' + (0, store_1.uid)();
    const today = (0, format_1.clinicDate)();
    const items = input.items.map((draft, idx) => {
        const startDate = draft.start_date || today;
        const endDate = (0, format_1.addDays)(startDate, Math.max(0, draft.duration_days - 1));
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
    const prescription = {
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
    const reminders = (0, medication_rules_1.generateRemindersFromPrescription)(prescription, input.timezone ?? 'Asia/Ho_Chi_Minh');
    store_1.db.prescriptions.unshift(prescription);
    store_1.db.medicationReminders.push(...reminders);
    (0, store_1.writeAuditLog)({
        actorId: doctorUserId,
        actorRole: 'doctor',
        action: 'create_prescription',
        entityType: 'prescription',
        entityId: prescription.id,
        beforeData: null,
        afterData: { appointment_id: appt.id, item_count: items.length, reminder_count: reminders.length },
    });
    (0, store_1.emitChange)();
    return {
        prescription: { ...prescription, items: prescription.items.map((i) => ({ ...i })) },
        reminders: reminders.map((r) => ({ ...r })),
    };
}
/**
 * Doctor revises or cancels a prescription.
 * Automatically cancels all pending reminders from the old prescription version and generates new ones if revised.
 */
async function doctorUpdateOrCancelPrescription(doctorUserId, prescriptionId, mode, updatedItems, reason = '') {
    await (0, store_1.delay)(250);
    const doctor = requireDoctorProfile(doctorUserId);
    const rx = store_1.db.prescriptions.find((p) => p.id === prescriptionId && p.doctor_id === doctor.id);
    if (!rx)
        throw new errors_1.AppError('NOT_FOUND');
    const before = { status: rx.status, version: rx.version, item_count: rx.items.length };
    const ts = (0, store_1.nowIso)();
    // Validate revised items and build new reminders BEFORE mutating rx or cancelling old reminders.
    let nextItems = null;
    let newReminders = [];
    if (mode === 'revise') {
        if (!updatedItems?.length)
            throw new errors_1.AppError('VALIDATION');
        const today = (0, format_1.clinicDate)();
        const nextVersion = rx.version + 1;
        nextItems = updatedItems.map((draft, idx) => {
            const startDate = draft.start_date || today;
            const endDate = (0, format_1.addDays)(startDate, Math.max(0, draft.duration_days - 1));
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
        const candidateRx = {
            ...rx,
            version: nextVersion,
            status: 'active',
            updated_at: ts,
            items: nextItems,
        };
        newReminders = (0, medication_rules_1.generateRemindersFromPrescription)(candidateRx);
    }
    // Cancel all pending/paused reminders belonging to the old prescription
    let cancelledReminders = 0;
    for (const r of store_1.db.medicationReminders) {
        if (r.prescription_id === rx.id && (r.status === 'pending' || r.status === 'paused')) {
            r.status = 'cancelled';
            r.updated_at = ts;
            cancelledReminders++;
        }
    }
    if (mode === 'cancel') {
        rx.status = 'cancelled';
        rx.updated_at = ts;
    }
    else if (nextItems) {
        rx.version += 1;
        rx.status = 'active';
        rx.updated_at = ts;
        rx.items = nextItems;
        store_1.db.medicationReminders.push(...newReminders);
    }
    (0, store_1.writeAuditLog)({
        actorId: doctorUserId,
        actorRole: 'doctor',
        action: mode === 'cancel' ? 'cancel_prescription' : 'update_prescription',
        entityType: 'prescription',
        entityId: rx.id,
        beforeData: before,
        afterData: { status: rx.status, version: rx.version, cancelledReminders, newReminders: newReminders.length },
        reason,
    });
    (0, store_1.emitChange)();
    return {
        prescription: { ...rx, items: rx.items.map((i) => ({ ...i })) },
        cancelledReminders,
        newReminders: newReminders.map((r) => ({ ...r })),
    };
}
/** Doctor schedules a follow-up recommendation; automatically creates a 3-day-prior reminder. */
async function doctorCreateFollowUp(doctorUserId, input) {
    await (0, store_1.delay)(200);
    const doctor = requireDoctorProfile(doctorUserId);
    const appt = store_1.db.appointments.find((a) => a.id === input.appointmentId && a.doctor_id === doctor.id);
    if (!appt)
        throw new errors_1.AppError('NOT_FOUND');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.recommendedDate))
        throw new errors_1.AppError('VALIDATION');
    if (input.recommendedDate < (0, format_1.clinicDate)())
        throw new errors_1.AppError('VALIDATION');
    const ts = (0, store_1.nowIso)();
    const reminderDate = (0, medication_rules_1.computeFollowUpReminderDate)(input.recommendedDate);
    const followUp = {
        id: 'fu-' + (0, store_1.uid)(),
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
    store_1.db.followUps.unshift(followUp);
    (0, store_1.writeAuditLog)({
        actorId: doctorUserId,
        actorRole: 'doctor',
        action: 'create_follow_up',
        entityType: 'follow_up',
        entityId: followUp.id,
        beforeData: null,
        afterData: { recommended_date: followUp.recommended_date, reminder_date: followUp.reminder_date },
    });
    (0, store_1.enqueueNotification)({
        userId: appt.patient_id,
        channel: 'local',
        category: 'follow_up_reminder',
        title: 'Nhắc lịch tái khám',
        body: `Bác sĩ hẹn bạn tái khám vào ngày ${(0, format_1.fmtDate)(followUp.recommended_date)} (nhắc trước từ ${(0, format_1.fmtDate)(reminderDate)}).`,
        deepLink: '/client/medications',
        dedupeKey: `follow-up-${followUp.id}`,
    });
    (0, store_1.emitChange)();
    return { ...followUp };
}
/** Patient reads only their own prescriptions, medication reminders, and follow-ups. */
async function listPatientMedicationsAndFollowUps(patientUserId) {
    await (0, store_1.delay)(120);
    (0, store_1.requireProfile)(patientUserId);
    return {
        prescriptions: store_1.db.prescriptions
            .filter((p) => p.patient_id === patientUserId)
            .map((p) => ({ ...p, items: p.items.map((i) => ({ ...i })) })),
        reminders: store_1.db.medicationReminders
            .filter((r) => r.patient_id === patientUserId && r.status !== 'cancelled')
            .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || a.scheduled_time.localeCompare(b.scheduled_time))
            .map((r) => ({ ...r })),
        followUps: store_1.db.followUps
            .filter((f) => f.patient_id === patientUserId)
            .map((f) => ({ ...f })),
    };
}
/**
 * Patient marks a medication reminder as taken / missed / paused / pending.
 * Never allows editing doctor's prescription content; enforces strict patient ownership.
 */
async function patientUpdateReminderStatus(patientUserId, reminderId, status) {
    await (0, store_1.delay)(120);
    const reminder = store_1.db.medicationReminders.find((r) => r.id === reminderId && r.patient_id === patientUserId);
    if (!reminder)
        throw new errors_1.AppError('NOT_FOUND');
    if (reminder.status === 'cancelled')
        throw new errors_1.AppError('STATE_CHANGED');
    const ts = (0, store_1.nowIso)();
    reminder.status = status;
    if (status === 'taken')
        reminder.taken_at = ts;
    if (status === 'paused')
        reminder.paused_at = ts;
    if (status === 'pending')
        reminder.paused_at = null;
    reminder.updated_at = ts;
    (0, store_1.emitChange)();
    return { ...reminder };
}
/**
 * Patient explicitly confirms and books a follow-up appointment into a free slot.
 * Automatically marks follow-up as booked and cancels pending follow-up invitation notifications.
 */
async function patientBookFollowUp(patientUserId, followUpId, slotId) {
    await (0, store_1.delay)(200);
    const followUp = store_1.db.followUps.find((f) => f.id === followUpId && f.patient_id === patientUserId);
    if (!followUp)
        throw new errors_1.AppError('NOT_FOUND');
    if (followUp.status !== 'pending')
        throw new errors_1.AppError('STATE_CHANGED');
    const appointment = await (0, clinic_repository_1.bookAppointment)(patientUserId, slotId, `Tái khám: ${followUp.reason}`, { followUpOfId: followUp.appointment_id });
    followUp.status = 'booked';
    followUp.booked_appointment_id = appointment.appointment.id;
    followUp.updated_at = (0, store_1.nowIso)();
    // Cancel pending follow-up invite notification so patient is not reminded to book again
    store_1.db.notifications = store_1.db.notifications.filter((n) => n.dedupe_key !== `follow-up-${followUp.id}`);
    (0, store_1.emitChange)();
    return { followUp: { ...followUp }, appointment };
}
