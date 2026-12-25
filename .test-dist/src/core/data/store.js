"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.nextAppointmentId = exports.views = exports.uid = exports.nowIso = exports.delay = exports.db = void 0;
exports.emitChange = emitChange;
exports.subscribe = subscribe;
exports.toSessionUser = toSessionUser;
exports.doctorCard = doctorCard;
exports.appointmentView = appointmentView;
exports.requireProfile = requireProfile;
exports.requireAdmin = requireAdmin;
exports.logEvent = logEvent;
exports.patientOverlaps = patientOverlaps;
exports.moveAppointment = moveAppointment;
exports.releaseSlot = releaseSlot;
exports.insertSlots = insertSlots;
exports.writeAuditLog = writeAuditLog;
exports.enqueueNotification = enqueueNotification;
exports.resetDb = resetDb;
/**
 * Internal state shared by the repositories (patient/doctor in clinic-repository, admin in
 * admin-repository). Holds the mock DB, change notifications, joins and the audit log writer.
 * Not imported by UI code — use the repository functions.
 */
const absence_rules_1 = require("../domain/absence-rules");
const appointment_rules_1 = require("../domain/appointment-rules");
const errors_1 = require("../errors");
const mock_db_1 = require("./mock-db");
exports.db = (0, mock_db_1.createMockDb)();
const listeners = new Set();
const delay = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
exports.delay = delay;
const nowIso = () => new Date().toISOString();
exports.nowIso = nowIso;
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
exports.uid = uid;
/** Notifies subscribers (hooks refetch) after any mutation. */
function emitChange() {
    listeners.forEach((listener) => listener());
}
function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
// ---------- joins (return copies so React state never shares mutable objects) ----------
function toSessionUser(p) {
    return { id: p.id, email: p.email, full_name: p.full_name, role: p.role };
}
function doctorCard(doctorId) {
    const doctor = exports.db.doctors.find((d) => d.id === doctorId);
    const profile = doctor && exports.db.profiles.find((p) => p.id === doctor.profile_id);
    if (!doctor || !profile)
        return null;
    const specialty = exports.db.specialties.find((s) => s.id === doctor.specialty_id) ?? null;
    return { doctor: { ...doctor }, profile: { ...profile }, specialty: specialty && { ...specialty } };
}
function appointmentView(a) {
    const slot = exports.db.slots.find((s) => s.id === a.slot_id);
    const doctor = doctorCard(a.doctor_id);
    const patient = exports.db.profiles.find((p) => p.id === a.patient_id);
    if (!slot || !doctor || !patient)
        return null;
    return { appointment: { ...a }, slot: { ...slot }, doctor, patient: { ...patient } };
}
const views = (items) => items.map(appointmentView).filter((v) => v !== null);
exports.views = views;
function requireProfile(userId) {
    const profile = exports.db.profiles.find((p) => p.id === userId);
    if (!profile)
        throw new errors_1.AppError('NOT_FOUND');
    return profile;
}
function requireAdmin(userId) {
    const profile = requireProfile(userId);
    if (profile.role !== 'admin')
        throw new errors_1.AppError('FORBIDDEN');
    return profile;
}
const nextAppointmentId = () => String(Math.max(2000, ...exports.db.appointments.map((a) => Number(a.id) || 0)) + 1);
exports.nextAppointmentId = nextAppointmentId;
/** Mirrors the web app's appointment_events trigger: every transition is recorded. */
function logEvent(a, action, actor, extra = {}) {
    const event = {
        id: 'e-' + (0, exports.uid)(),
        appointment_id: a.id,
        patient_id: a.patient_id,
        doctor_id: a.doctor_id,
        action,
        actor_role: actor,
        reason: extra.reason ?? '',
        old_slot_id: extra.oldSlotId ?? null,
        new_slot_id: a.slot_id,
        created_at: (0, exports.nowIso)(),
    };
    exports.db.events.unshift(event);
    return event;
}
/** True when `patientId` already holds an active appointment overlapping `slot`. */
function patientOverlaps(patientId, slot, exceptAppointmentId) {
    return exports.db.appointments.some((a) => {
        if (a.patient_id !== patientId || a.id === exceptAppointmentId || !(0, appointment_rules_1.isActive)(a.status))
            return false;
        const other = exports.db.slots.find((s) => s.id === a.slot_id);
        return !!other && (0, appointment_rules_1.slotsOverlap)(other, slot);
    });
}
/**
 * Moves an active appointment to another free future slot of the same doctor (web: RPC
 * reschedule_appointment). The old slot is released and the new one marked booked.
 */
function moveAppointment(a, newSlotId, actor, reason = '') {
    if (!(0, appointment_rules_1.isActive)(a.status) || a.started_at || a.checked_in_at)
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    const target = exports.db.slots.find((s) => s.id === newSlotId);
    if (!target || target.doctor_id !== a.doctor_id || target.id === a.slot_id)
        throw new errors_1.AppError('NOT_FOUND');
    if (target.is_locked)
        throw new errors_1.AppError('SLOT_LOCKED');
    if ((0, absence_rules_1.isSlotCoveredByAbsence)(target, exports.db.absences))
        throw new errors_1.AppError('DOCTOR_ABSENT');
    if ((0, appointment_rules_1.isSlotPast)(target))
        throw new errors_1.AppError('SLOT_PAST');
    if (target.is_booked)
        throw new errors_1.AppError('SLOT_TAKEN');
    if (patientOverlaps(a.patient_id, target, a.id))
        throw new errors_1.AppError('SELF_OVERLAP');
    const old = exports.db.slots.find((s) => s.id === a.slot_id);
    if (old)
        old.is_booked = false;
    target.is_booked = true;
    const oldSlotId = a.slot_id;
    a.slot_id = target.id;
    a.updated_at = (0, exports.nowIso)();
    logEvent(a, 'reschedule', actor, { reason, oldSlotId });
}
/** Releases the slot of an appointment that stops being active (cancel). */
function releaseSlot(a) {
    const slot = exports.db.slots.find((s) => s.id === a.slot_id);
    if (slot)
        slot.is_booked = false;
}
/** Inserts free slots for a doctor, skipping any that overlap existing ones. */
function insertSlots(doctorId, drafts) {
    let created = 0;
    let skipped = 0;
    for (const d of drafts) {
        const clash = exports.db.slots.some((s) => s.doctor_id === doctorId &&
            s.slot_date === d.slot_date &&
            (s.start_time === d.start_time || (s.start_time < d.end_time && s.end_time > d.start_time)));
        if (clash || (0, appointment_rules_1.isSlotPast)({ ...d, id: '', doctor_id: doctorId, is_booked: false })) {
            skipped++;
            continue;
        }
        const activeAbsence = exports.db.absences.find((ab) => ab.status === 'active' && ab.doctor_id === doctorId && (0, absence_rules_1.isSlotInAbsenceSession)(d, ab.absence_date, ab.session));
        exports.db.slots.push({
            id: `${doctorId}-${d.slot_date}-${d.start_time.slice(0, 5).replace(':', '')}-${(0, exports.uid)().slice(0, 4)}`,
            doctor_id: doctorId,
            branch_id: exports.db.doctors.find((doc) => doc.id === doctorId)?.branch_id ?? 'b1',
            is_booked: false,
            is_locked: !!activeAbsence,
            locked_reason: activeAbsence?.reason ?? '',
            absence_id: activeAbsence?.id ?? null,
            ...d,
        });
        created++;
    }
    return { created, skipped };
}
/** Writes an immutable audit log entry for security-sensitive / operational actions. */
function writeAuditLog(input) {
    const entry = {
        id: 'aud-' + (0, exports.uid)(),
        actor_id: input.actorId,
        actor_role: input.actorRole,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId,
        before_data: input.beforeData ?? null,
        after_data: input.afterData ?? null,
        reason: (input.reason ?? '').trim(),
        created_at: (0, exports.nowIso)(),
    };
    exports.db.auditLogs.unshift(entry);
    return entry;
}
/**
 * Enqueues a deduplicated notification (transactional outbox style — called only after commit).
 * Notification failures never roll back completed business mutations.
 */
function enqueueNotification(input) {
    if (exports.db.notifications.some((n) => n.dedupe_key === input.dedupeKey)) {
        return null;
    }
    const n = {
        id: 'ntf-' + (0, exports.uid)(),
        user_id: input.userId,
        channel: input.channel ?? 'in_app',
        category: input.category,
        title: input.title,
        body: input.body,
        deep_link: input.deepLink,
        dedupe_key: input.dedupeKey,
        read_at: null,
        created_at: (0, exports.nowIso)(),
    };
    exports.db.notifications.unshift(n);
    return n;
}
/** Resets the in-memory DB cleanly (used by automated tests). */
function resetDb(now = new Date()) {
    const fresh = (0, mock_db_1.createMockDb)(now);
    Object.assign(exports.db, fresh);
    emitChange();
}
