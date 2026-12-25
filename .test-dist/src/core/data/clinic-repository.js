"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.subscribe = void 0;
exports.signIn = signIn;
exports.registerPatient = registerPatient;
exports.getProfile = getProfile;
exports.updateProfile = updateProfile;
exports.listSpecialties = listSpecialties;
exports.listDoctors = listDoctors;
exports.getDoctor = getDoctor;
exports.listSlots = listSlots;
exports.listPatientAppointments = listPatientAppointments;
exports.bookAppointment = bookAppointment;
exports.getPatientDepositRequirement = getPatientDepositRequirement;
exports.cancelByPatient = cancelByPatient;
exports.getDoctorWorkspace = getDoctorWorkspace;
exports.saveProfessional = saveProfessional;
exports.doctorAddSlots = doctorAddSlots;
exports.doctorDeleteSlot = doctorDeleteSlot;
exports.doctorReschedule = doctorReschedule;
exports.doctorAct = doctorAct;
/**
 * Data access for the whole app. Async API that mirrors what the web app did with Supabase.
 * Currently backed by the in-memory mock DB.
 *
 * TODO(supabase): re-implement each function with `@supabase/supabase-js`
 * (tables: profiles, specialties, doctors, time_slots, appointments; RLS + triggers stay server-side)
 * and read the URL/key from `@/core/config/env`. Keep the signatures so hooks/UI do not change.
 */
const errors_1 = require("../errors");
const absence_rules_1 = require("../domain/absence-rules");
const appointment_rules_1 = require("../domain/appointment-rules");
const slot_rules_1 = require("../domain/slot-rules");
const profile_rules_1 = require("../domain/profile-rules");
const store_1 = require("./store");
var store_2 = require("./store");
Object.defineProperty(exports, "subscribe", { enumerable: true, get: function () { return store_2.subscribe; } });
// ---------- auth ----------
async function signIn(email, password) {
    await (0, store_1.delay)(400);
    const profile = store_1.db.profiles.find((p) => p.email.toLowerCase() === email.trim().toLowerCase());
    if (!profile || store_1.db.passwords[profile.id] !== password)
        throw new errors_1.AppError('INVALID_CREDENTIALS');
    return (0, store_1.toSessionUser)(profile);
}
async function registerPatient(input) {
    await (0, store_1.delay)(400);
    const email = input.email.trim().toLowerCase();
    if (store_1.db.profiles.some((p) => p.email.toLowerCase() === email))
        throw new errors_1.AppError('EMAIL_TAKEN');
    const ts = (0, store_1.nowIso)();
    const profile = {
        id: 'u-' + (0, store_1.uid)(),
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
    store_1.db.profiles.push(profile);
    store_1.db.passwords[profile.id] = input.password;
    (0, store_1.emitChange)();
    return (0, store_1.toSessionUser)(profile);
}
// ---------- profile ----------
async function getProfile(userId) {
    await (0, store_1.delay)(150);
    return { ...(0, store_1.requireProfile)(userId) };
}
async function updateProfile(userId, input, expectedUpdatedAt) {
    await (0, store_1.delay)(400);
    const profile = (0, store_1.requireProfile)(userId);
    if (profile.updated_at !== expectedUpdatedAt)
        throw new errors_1.AppError('CONFLICT');
    if (Object.keys((0, profile_rules_1.validateProfile)(input)).length)
        throw new errors_1.AppError('VALIDATION');
    Object.assign(profile, {
        full_name: input.full_name.trim(),
        phone: input.phone.trim(),
        date_of_birth: input.date_of_birth,
        gender: input.gender,
        address: input.address.trim(),
        updated_at: (0, store_1.nowIso)(),
    });
    (0, store_1.emitChange)();
    return { ...profile };
}
// ---------- catalog (patient) ----------
async function listSpecialties() {
    await (0, store_1.delay)();
    return [...store_1.db.specialties]
        .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
        .map((s) => ({ ...s, doctorCount: store_1.db.doctors.filter((d) => d.is_active && d.specialty_id === s.id).length }));
}
async function listDoctors() {
    await (0, store_1.delay)();
    return store_1.db.doctors
        .filter((d) => d.is_active)
        .sort((a, b) => b.years_experience - a.years_experience)
        .map((d) => (0, store_1.doctorCard)(d.id))
        .filter((c) => c !== null);
}
async function getDoctor(doctorId) {
    await (0, store_1.delay)(150);
    const card = (0, store_1.doctorCard)(doctorId);
    if (!card)
        throw new errors_1.AppError('NOT_FOUND');
    return card;
}
async function listSlots(doctorId, date) {
    await (0, store_1.delay)();
    return store_1.db.slots
        .filter((s) => s.doctor_id === doctorId && s.slot_date === date)
        .sort((a, b) => a.start_time.localeCompare(b.start_time))
        .map((s) => ({ ...s }));
}
// ---------- appointments (patient) ----------
async function listPatientAppointments(userId) {
    await (0, store_1.delay)();
    return (0, store_1.views)(store_1.db.appointments
        .filter((a) => a.patient_id === userId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)));
}
/** FR-06: book a free slot. Rejects locked/taken/past slots, doctor absences, and overlaps with the patient's own active appointments. */
async function bookAppointment(userId, slotId, reason, options = {}) {
    await (0, store_1.delay)(500);
    (0, store_1.requireProfile)(userId);
    const slot = store_1.db.slots.find((s) => s.id === slotId);
    // Inactive doctors are hidden from the catalog and cannot be booked by patients.
    const doctor = slot && store_1.db.doctors.find((d) => d.id === slot.doctor_id);
    if (!slot || !doctor?.is_active)
        throw new errors_1.AppError('NOT_FOUND');
    if (slot.is_locked)
        throw new errors_1.AppError('SLOT_LOCKED');
    if ((0, absence_rules_1.isSlotCoveredByAbsence)(slot, store_1.db.absences))
        throw new errors_1.AppError('DOCTOR_ABSENT');
    if ((0, appointment_rules_1.isSlotPast)(slot))
        throw new errors_1.AppError('SLOT_PAST');
    if (slot.is_booked)
        throw new errors_1.AppError('SLOT_TAKEN');
    if ((0, store_1.patientOverlaps)(userId, slot))
        throw new errors_1.AppError('SELF_OVERLAP');
    // Enforce no-show deposit policy only when enabled by Admin and patient is flagged
    if (store_1.db.noShowPolicy.enabled) {
        const flag = store_1.db.patientRiskFlags.find((f) => f.patient_id === userId && f.require_deposit);
        if (flag && !options.depositPaid) {
            throw new errors_1.AppError('DEPOSIT_REQUIRED');
        }
    }
    const ts = (0, store_1.nowIso)();
    const id = (0, store_1.nextAppointmentId)();
    const qrExpires = new Date((0, appointment_rules_1.slotInstant)(slot, true) + 30 * 60_000).toISOString();
    const appointment = {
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
    store_1.db.appointments.push(appointment);
    slot.is_booked = true; // mirrors DB trigger trg_sync_slot_booked
    // If deposit was paid at booking time, record payment linked to existing payment system
    if (options.depositPaid) {
        store_1.db.payments.push({
            id: 'pay-' + (0, store_1.uid)(),
            appointment_id: appointment.id,
            patient_id: userId,
            amount: store_1.db.noShowPolicy.deposit_amount_vnd,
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
    (0, store_1.logEvent)(appointment, 'created', 'patient');
    (0, store_1.emitChange)();
    return (0, store_1.appointmentView)(appointment);
}
/** Returns whether the patient is currently required to pay a deposit under active no-show policy. */
async function getPatientDepositRequirement(userId) {
    (0, store_1.requireProfile)(userId);
    if (!store_1.db.noShowPolicy.enabled) {
        return { required: false, depositAmountVnd: store_1.db.noShowPolicy.deposit_amount_vnd, reason: '' };
    }
    const flag = store_1.db.patientRiskFlags.find((f) => f.patient_id === userId && f.require_deposit);
    return {
        required: !!flag,
        depositAmountVnd: store_1.db.noShowPolicy.deposit_amount_vnd,
        reason: flag?.reason ?? '',
    };
}
/** FR-07: patient cancels; the slot is released. */
async function cancelByPatient(userId, appointmentId, reason) {
    await (0, store_1.delay)(400);
    const a = store_1.db.appointments.find((x) => x.id === appointmentId && x.patient_id === userId);
    if (!a || !(0, appointment_rules_1.canPatientCancel)(a))
        throw new errors_1.AppError('STATE_CHANGED');
    a.status = 'cancelled';
    a.cancel_reason = reason.trim();
    a.updated_at = (0, store_1.nowIso)();
    (0, store_1.releaseSlot)(a);
    (0, store_1.logEvent)(a, 'cancel', 'patient', { reason: a.cancel_reason });
    (0, store_1.emitChange)();
}
function requireDoctor(userId) {
    const doctor = store_1.db.doctors.find((d) => d.profile_id === userId);
    if (!doctor)
        throw new errors_1.AppError('FORBIDDEN');
    return doctor;
}
async function getDoctorWorkspace(userId) {
    await (0, store_1.delay)();
    const doctor = requireDoctor(userId);
    const me = (0, store_1.doctorCard)(doctor.id);
    if (!me)
        throw new errors_1.AppError('FORBIDDEN');
    return {
        me,
        appointments: (0, store_1.views)(store_1.db.appointments.filter((a) => a.doctor_id === doctor.id)),
        slots: store_1.db.slots.filter((s) => s.doctor_id === doctor.id).map((s) => ({ ...s })),
        events: store_1.db.events.filter((e) => e.doctor_id === doctor.id).slice(0, 100).map((e) => ({ ...e })),
    };
}
/** Web: doctor ProfileView "Lưu chuyên môn". Specialty, experience and status stay admin-only. */
async function saveProfessional(userId, input) {
    await (0, store_1.delay)(400);
    const doctor = requireDoctor(userId);
    if (!Number.isSafeInteger(input.consultation_fee) || input.consultation_fee < 0)
        throw new errors_1.AppError('VALIDATION');
    doctor.bio = input.bio.trim().slice(0, 4000);
    doctor.room = input.room.trim().slice(0, 100);
    doctor.consultation_fee = input.consultation_fee;
    (0, store_1.emitChange)();
}
/** Web: ScheduleView SlotCreator. Overlapping or past slots are skipped. */
async function doctorAddSlots(userId, drafts) {
    await (0, store_1.delay)(400);
    const doctor = requireDoctor(userId);
    const result = (0, store_1.insertSlots)(doctor.id, drafts);
    (0, store_1.emitChange)();
    return result;
}
/** Only free, future slots without any appointment history can be removed. */
async function doctorDeleteSlot(userId, slotId) {
    await (0, store_1.delay)(300);
    const doctor = requireDoctor(userId);
    const slot = store_1.db.slots.find((s) => s.id === slotId && s.doctor_id === doctor.id);
    if (!slot)
        throw new errors_1.AppError('NOT_FOUND');
    if ((0, slot_rules_1.slotLock)(slot, store_1.db.appointments))
        throw new errors_1.AppError('IN_USE');
    store_1.db.slots.splice(store_1.db.slots.indexOf(slot), 1);
    (0, store_1.emitChange)();
}
/** Web: AppointmentDetailModal "Đổi lịch" (reason required). */
async function doctorReschedule(userId, appointmentId, slotId, reason) {
    await (0, store_1.delay)(400);
    const doctor = requireDoctor(userId);
    const a = store_1.db.appointments.find((x) => x.id === appointmentId && x.doctor_id === doctor.id);
    if (!a)
        throw new errors_1.AppError('NOT_FOUND');
    if (!reason.trim())
        throw new errors_1.AppError('REASON_REQUIRED');
    (0, store_1.moveAppointment)(a, slotId, 'doctor', reason.trim());
    (0, store_1.emitChange)();
}
/** FR-09 / FR-11: doctor workflow transitions. Same guards as the web app's AppointmentDetails. */
async function doctorAct(userId, appointmentId, action, input = {}) {
    await (0, store_1.delay)(400);
    const doctor = store_1.db.doctors.find((d) => d.profile_id === userId);
    const a = doctor && store_1.db.appointments.find((x) => x.id === appointmentId && x.doctor_id === doctor.id);
    const slot = a && store_1.db.slots.find((s) => s.id === a.slot_id);
    if (!doctor || !a || !slot)
        throw new errors_1.AppError('NOT_FOUND');
    const now = new Date();
    const otherOngoing = store_1.db.appointments.some((x) => x.doctor_id === doctor.id && x.id !== a.id && x.status === 'confirmed' && !!x.started_at);
    const allowed = (0, appointment_rules_1.allowedDoctorActions)(a, slot, { now, otherOngoing });
    if (action === 'start' && allowed.startBlocked)
        throw new errors_1.AppError('ANOTHER_ONGOING');
    if (!allowed[action])
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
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
            if (!input.note?.trim())
                throw new errors_1.AppError('NOTE_REQUIRED');
            a.status = 'completed';
            a.doctor_note = input.note.trim();
            a.completed_at = ts;
            break;
        case 'cancel':
            if (!input.reason?.trim())
                throw new errors_1.AppError('REASON_REQUIRED');
            a.status = 'cancelled';
            a.cancel_reason = input.reason.trim();
            (0, store_1.releaseSlot)(a);
            break;
        case 'no_show':
            a.status = 'no_show';
            break;
        case 'save_note':
            a.doctor_note = (input.note ?? '').trim();
            break;
    }
    a.updated_at = ts;
    (0, store_1.logEvent)(a, action, 'doctor', { reason: action === 'cancel' ? a.cancel_reason : '' });
    (0, store_1.emitChange)();
}
