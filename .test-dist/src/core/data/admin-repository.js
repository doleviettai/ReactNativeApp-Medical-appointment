"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAdminSnapshot = getAdminSnapshot;
exports.adminConfirm = adminConfirm;
exports.adminCancel = adminCancel;
exports.adminComplete = adminComplete;
exports.adminNoShow = adminNoShow;
exports.adminReschedule = adminReschedule;
exports.adminCreateAppointment = adminCreateAppointment;
exports.adminCreatePatient = adminCreatePatient;
exports.adminUpdatePatient = adminUpdatePatient;
exports.adminSaveDoctor = adminSaveDoctor;
exports.adminSetDoctorActive = adminSetDoctorActive;
exports.adminDeleteDoctor = adminDeleteDoctor;
exports.adminAddSlots = adminAddSlots;
exports.adminDeleteSlots = adminDeleteSlots;
exports.adminSaveSpecialty = adminSaveSpecialty;
exports.adminDeleteSpecialty = adminDeleteSpecialty;
exports.adminSetUserRole = adminSetUserRole;
/**
 * Admin data access (web: modules/admin/store/store.tsx + the admin_* Supabase RPCs).
 * Every function takes the acting admin's id and checks the role, like the RLS policies do.
 *
 * TODO(supabase): map each function to its RPC (admin_create_appointment, admin_create_patient,
 * admin_save_doctor, admin_set_doctor_active, admin_delete_doctor, admin_save_specialty,
 * admin_set_user_role) and the time_slots / appointments table writes.
 */
const absence_rules_1 = require("../domain/absence-rules");
const appointment_rules_1 = require("../domain/appointment-rules");
const slot_rules_1 = require("../domain/slot-rules");
const errors_1 = require("../errors");
const store_1 = require("./store");
/** Whole-clinic snapshot the admin screens derive everything from (web: StoreProvider readAll). */
async function getAdminSnapshot(adminId) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    return {
        profiles: store_1.db.profiles.map((p) => ({ ...p })),
        specialties: store_1.db.specialties.map((s) => ({ ...s })),
        doctors: store_1.db.doctors.map((d) => (0, store_1.doctorCard)(d.id)).filter((c) => c !== null),
        slots: store_1.db.slots.map((s) => ({ ...s })),
        appointments: (0, store_1.views)(store_1.db.appointments),
        events: store_1.db.events.map((e) => ({ ...e })),
    };
}
const requireAppointment = (id) => {
    const a = store_1.db.appointments.find((x) => x.id === id);
    if (!a)
        throw new errors_1.AppError('NOT_FOUND');
    return a;
};
// ---------- appointments ----------
/** Confirms every pending appointment in `ids`; returns how many changed. */
async function adminConfirm(adminId, ids) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    let changed = 0;
    for (const id of ids) {
        const a = store_1.db.appointments.find((x) => x.id === id);
        if (!a || a.status !== 'pending')
            continue;
        a.status = 'confirmed';
        a.updated_at = (0, store_1.nowIso)();
        (0, store_1.logEvent)(a, 'confirm', 'admin');
        changed++;
    }
    if (!changed)
        throw new errors_1.AppError('STATE_CHANGED');
    (0, store_1.emitChange)();
    return changed;
}
async function adminCancel(adminId, id, reason) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const a = requireAppointment(id);
    if (!(0, appointment_rules_1.isActive)(a.status) || a.started_at)
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    if (!reason.trim())
        throw new errors_1.AppError('REASON_REQUIRED');
    a.status = 'cancelled';
    a.cancel_reason = reason.trim();
    a.updated_at = (0, store_1.nowIso)();
    (0, store_1.releaseSlot)(a);
    (0, store_1.logEvent)(a, 'cancel', 'admin', { reason: a.cancel_reason });
    (0, store_1.emitChange)();
}
async function adminComplete(adminId, id, note = '') {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const a = requireAppointment(id);
    if (a.status !== 'confirmed')
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    const ts = (0, store_1.nowIso)();
    a.status = 'completed';
    if (note.trim())
        a.doctor_note = note.trim();
    a.completed_at = ts;
    a.updated_at = ts;
    (0, store_1.logEvent)(a, 'complete', 'admin');
    (0, store_1.emitChange)();
}
async function adminNoShow(adminId, id) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const a = requireAppointment(id);
    const slot = store_1.db.slots.find((s) => s.id === a.slot_id);
    if (a.status !== 'confirmed' ||
        a.started_at ||
        a.checked_in_at ||
        !slot ||
        (0, appointment_rules_1.slotInstant)(slot) > Date.now()) {
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    }
    a.status = 'no_show';
    a.updated_at = (0, store_1.nowIso)();
    (0, store_1.logEvent)(a, 'no_show', 'admin');
    (0, store_1.emitChange)();
}
async function adminReschedule(adminId, id, slotId) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    (0, store_1.moveAppointment)(requireAppointment(id), slotId, 'admin');
    (0, store_1.emitChange)();
}
/** Web: RPC admin_create_appointment. Returns the new appointment id. */
async function adminCreateAppointment(adminId, input) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    const patient = store_1.db.profiles.find((p) => p.id === input.patientId && p.role === 'patient');
    const slot = store_1.db.slots.find((s) => s.id === input.slotId);
    if (!patient || !slot)
        throw new errors_1.AppError('NOT_FOUND');
    const doctor = store_1.db.doctors.find((d) => d.id === slot.doctor_id);
    if (!doctor?.is_active)
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    if (slot.is_locked)
        throw new errors_1.AppError('SLOT_LOCKED');
    if ((0, absence_rules_1.isSlotCoveredByAbsence)(slot, store_1.db.absences))
        throw new errors_1.AppError('DOCTOR_ABSENT');
    if ((0, appointment_rules_1.isSlotPast)(slot))
        throw new errors_1.AppError('SLOT_PAST');
    if (slot.is_booked)
        throw new errors_1.AppError('SLOT_TAKEN');
    if ((0, store_1.patientOverlaps)(patient.id, slot))
        throw new errors_1.AppError('SELF_OVERLAP');
    if (!input.reason.trim())
        throw new errors_1.AppError('REASON_REQUIRED');
    const ts = (0, store_1.nowIso)();
    const id = (0, store_1.nextAppointmentId)();
    const qrExpires = new Date((0, appointment_rules_1.slotInstant)(slot, true) + 30 * 60_000).toISOString();
    const a = {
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
        needs_manual_reschedule: false,
        patient_reselect_required: false,
        follow_up_of_id: null,
        created_at: ts,
        updated_at: ts,
    };
    store_1.db.appointments.push(a);
    slot.is_booked = true;
    (0, store_1.logEvent)(a, 'created', 'admin');
    if (input.status === 'confirmed')
        (0, store_1.logEvent)(a, 'confirm', 'admin');
    (0, store_1.emitChange)();
    return a.id;
}
// ---------- patients ----------
const emailOwner = (email, exceptId) => email.trim() ? store_1.db.profiles.find((p) => p.id !== exceptId && p.email.toLowerCase() === email.trim().toLowerCase()) : undefined;
/** Web: RPC admin_create_patient — walk-in record, no login (email optional). */
async function adminCreatePatient(adminId, input) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    if (emailOwner(input.email))
        throw new errors_1.AppError('EMAIL_TAKEN');
    const ts = (0, store_1.nowIso)();
    const profile = {
        id: 'u-' + (0, store_1.uid)(),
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
    store_1.db.profiles.push(profile);
    (0, store_1.emitChange)();
    return { ...profile };
}
/** Email is the login identity and stays read-only once set. */
async function adminUpdatePatient(adminId, patientId, input) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    const p = store_1.db.profiles.find((x) => x.id === patientId && x.role === 'patient');
    if (!p)
        throw new errors_1.AppError('NOT_FOUND');
    if (!p.email && input.email.trim()) {
        if (emailOwner(input.email, p.id))
            throw new errors_1.AppError('EMAIL_TAKEN');
        p.email = input.email.trim().toLowerCase();
    }
    Object.assign(p, {
        full_name: input.full_name.trim(),
        phone: input.phone.trim(),
        gender: input.gender,
        date_of_birth: input.date_of_birth,
        address: input.address.trim(),
        updated_at: (0, store_1.nowIso)(),
    });
    (0, store_1.emitChange)();
}
// ---------- doctors ----------
/**
 * Web: RPC admin_save_doctor. New doctors must already have an account (they register first);
 * the account is promoted from patient to doctor. Returns the doctor id.
 */
async function adminSaveDoctor(adminId, input, doctorId) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    if (!store_1.db.specialties.some((s) => s.id === input.specialty_id))
        throw new errors_1.AppError('VALIDATION');
    let doctor = doctorId ? store_1.db.doctors.find((d) => d.id === doctorId) : undefined;
    if (doctorId && !doctor)
        throw new errors_1.AppError('NOT_FOUND');
    const account = doctor
        ? store_1.db.profiles.find((p) => p.id === doctor.profile_id)
        : store_1.db.profiles.find((p) => p.email && p.email.toLowerCase() === input.email.trim().toLowerCase());
    if (!account)
        throw new errors_1.AppError('NO_ACCOUNT');
    if (!doctor) {
        if (account.role === 'admin')
            throw new errors_1.AppError('FORBIDDEN');
        if (store_1.db.doctors.some((d) => d.profile_id === account.id))
            throw new errors_1.AppError('ALREADY_DOCTOR');
        doctor = {
            id: 'd-' + (0, store_1.uid)(),
            profile_id: account.id,
            specialty_id: input.specialty_id,
            branch_id: store_1.db.branches.find((b) => b.is_active)?.id ?? 'b1',
            bio: '',
            room: '',
            years_experience: 0,
            consultation_fee: 0,
            is_active: true,
            created_at: (0, store_1.nowIso)(),
        };
        store_1.db.doctors.push(doctor);
        account.role = 'doctor';
    }
    Object.assign(account, { full_name: input.full_name.trim(), phone: input.phone.trim(), updated_at: (0, store_1.nowIso)() });
    Object.assign(doctor, {
        specialty_id: input.specialty_id,
        room: input.room.trim(),
        years_experience: input.years_experience,
        consultation_fee: input.consultation_fee,
        bio: input.bio.trim(),
        is_active: input.is_active,
    });
    (0, store_1.emitChange)();
    return doctor.id;
}
/** Inactive doctors disappear from patient booking; existing appointments are kept. */
async function adminSetDoctorActive(adminId, doctorId, active) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const doctor = store_1.db.doctors.find((d) => d.id === doctorId);
    if (!doctor)
        throw new errors_1.AppError('NOT_FOUND');
    doctor.is_active = active;
    (0, store_1.emitChange)();
}
/** Only doctors without any appointment can be deleted; the account goes back to "patient". */
async function adminDeleteDoctor(adminId, doctorId) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    removeDoctor(doctorId);
    (0, store_1.emitChange)();
}
function removeDoctor(doctorId) {
    const doctor = store_1.db.doctors.find((d) => d.id === doctorId);
    if (!doctor)
        throw new errors_1.AppError('NOT_FOUND');
    if (store_1.db.appointments.some((a) => a.doctor_id === doctorId))
        throw new errors_1.AppError('IN_USE');
    store_1.db.slots = store_1.db.slots.filter((s) => s.doctor_id !== doctorId);
    store_1.db.doctors = store_1.db.doctors.filter((d) => d.id !== doctorId);
    const account = store_1.db.profiles.find((p) => p.id === doctor.profile_id);
    if (account)
        Object.assign(account, { role: 'patient', updated_at: (0, store_1.nowIso)() });
}
// ---------- slots ----------
async function adminAddSlots(adminId, doctorId, drafts) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    if (!store_1.db.doctors.some((d) => d.id === doctorId))
        throw new errors_1.AppError('NOT_FOUND');
    const result = (0, store_1.insertSlots)(doctorId, drafts);
    (0, store_1.emitChange)();
    return result;
}
/** Deletes free slots; booked or history-referenced ones are kept and counted as skipped. */
async function adminDeleteSlots(adminId, ids) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const removable = new Set(ids.filter((id) => {
        const slot = store_1.db.slots.find((s) => s.id === id);
        const lock = slot && (0, slot_rules_1.slotLock)(slot, store_1.db.appointments);
        return slot && (!lock || lock === 'PAST');
    }));
    store_1.db.slots = store_1.db.slots.filter((s) => !removable.has(s.id));
    (0, store_1.emitChange)();
    return { deleted: removable.size, skipped: ids.length - removable.size };
}
// ---------- specialties ----------
async function adminSaveSpecialty(adminId, input) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    const name = input.name.trim();
    if (!name)
        throw new errors_1.AppError('VALIDATION');
    if (store_1.db.specialties.some((s) => s.id !== input.id && s.name.trim().toLowerCase() === name.toLowerCase())) {
        throw new errors_1.AppError('NAME_TAKEN');
    }
    if (input.id) {
        const s = store_1.db.specialties.find((x) => x.id === input.id);
        if (!s)
            throw new errors_1.AppError('NOT_FOUND');
        s.name = name;
        s.description = input.description.trim();
    }
    else {
        store_1.db.specialties.push({ id: 's-' + (0, store_1.uid)(), name, description: input.description.trim(), created_at: (0, store_1.nowIso)() });
    }
    (0, store_1.emitChange)();
}
async function adminDeleteSpecialty(adminId, id) {
    await (0, store_1.delay)(300);
    (0, store_1.requireAdmin)(adminId);
    if (store_1.db.doctors.some((d) => d.specialty_id === id))
        throw new errors_1.AppError('IN_USE');
    store_1.db.specialties = store_1.db.specialties.filter((s) => s.id !== id);
    (0, store_1.emitChange)();
}
// ---------- accounts ----------
/**
 * Web: RPC admin_set_user_role. Promoting to doctor creates the professional record (0 years of
 * experience); demoting a doctor removes it, which is blocked once they have appointments.
 */
async function adminSetUserRole(adminId, profileId, role, doctorInfo) {
    await (0, store_1.delay)(400);
    (0, store_1.requireAdmin)(adminId);
    if (profileId === adminId)
        throw new errors_1.AppError('SELF_ROLE');
    const account = store_1.db.profiles.find((p) => p.id === profileId);
    if (!account)
        throw new errors_1.AppError('NOT_FOUND');
    if (account.role === role)
        return;
    const doctor = store_1.db.doctors.find((d) => d.profile_id === profileId);
    if (account.role === 'doctor' && doctor) {
        if (store_1.db.appointments.some((a) => a.doctor_id === doctor.id))
            throw new errors_1.AppError('ROLE_BLOCKED');
        removeDoctor(doctor.id);
    }
    if (role === 'doctor') {
        if (!doctorInfo || !store_1.db.specialties.some((s) => s.id === doctorInfo.specialty_id))
            throw new errors_1.AppError('VALIDATION');
        store_1.db.doctors.push({
            id: 'd-' + (0, store_1.uid)(),
            profile_id: profileId,
            specialty_id: doctorInfo.specialty_id,
            branch_id: store_1.db.branches.find((b) => b.is_active)?.id ?? 'b1',
            bio: '',
            room: doctorInfo.room.trim(),
            years_experience: 0,
            consultation_fee: doctorInfo.consultation_fee,
            is_active: true,
            created_at: (0, store_1.nowIso)(),
        });
    }
    account.role = role;
    account.updated_at = (0, store_1.nowIso)();
    (0, store_1.emitChange)();
}
