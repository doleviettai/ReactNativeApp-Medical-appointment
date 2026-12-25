"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSlotInAbsenceSession = isSlotInAbsenceSession;
exports.isSlotCoveredByAbsence = isSlotCoveredByAbsence;
exports.classifyAffectedAppointment = classifyAffectedAppointment;
exports.isReassignableCategory = isReassignableCategory;
exports.validateReassignment = validateReassignment;
exports.rankSubstituteDoctors = rankSubstituteDoctors;
exports.summarizeAffectedAppointments = summarizeAffectedAppointments;
/**
 * Pure TypeScript domain rules for Doctor Absence & Bulk Reschedule (R5).
 * Directly integrates `src/core/domain/appointment-rules.ts` for all overlap & slot checks.
 */
const appointment_rules_1 = require("./appointment-rules");
/** True when `slot` falls within the doctor's absence date and session (full_day / morning / afternoon). */
function isSlotInAbsenceSession(slot, absenceDate, session) {
    if (slot.slot_date !== absenceDate)
        return false;
    if (session === 'full_day')
        return true;
    const hhmm = slot.start_time.slice(0, 5);
    if (session === 'morning')
        return hhmm < '12:00';
    return hhmm >= '12:00';
}
/** True when `slot` overlaps any active absence of its doctor. */
function isSlotCoveredByAbsence(slot, absences) {
    return absences.some((ab) => ab.status === 'active' &&
        ab.doctor_id === slot.doctor_id &&
        isSlotInAbsenceSession(slot, ab.absence_date, ab.session));
}
/** Classifies an appointment into the 7 operational categories for bulk reschedule decisions. */
function classifyAffectedAppointment(a) {
    if (a.status === 'completed')
        return 'completed';
    if (a.status === 'cancelled' || a.status === 'no_show')
        return 'cancelled';
    if (a.started_at)
        return 'ongoing';
    if (a.checked_in_at)
        return 'checked_in';
    if (a.payment_status === 'paid' || a.payment_status === 'deposit_paid')
        return 'paid';
    if (a.status === 'confirmed')
        return 'confirmed';
    return 'pending';
}
/**
 * Only pending, confirmed (not checked-in/ongoing), and paid (not checked-in/ongoing) appointments
 * may be automatically reassigned. Completed, checked-in, ongoing, and cancelled are protected.
 */
function isReassignableCategory(category) {
    return category === 'pending' || category === 'confirmed' || category === 'paid';
}
/**
 * Unified anti-overlap validation integrating `src/core/domain/appointment-rules.ts`.
 * Checks:
 * 1. Appointment is in a reassignable state (not completed, checked-in, ongoing, or cancelled).
 * 2. Target doctor is active and owns the target slot.
 * 3. Target slot is not locked and not covered by an active doctor absence.
 * 4. Target slot is in the future and not already booked.
 * 5. Target doctor has no overlapping active appointment.
 * 6. Patient has no overlapping active appointment (excluding the one being moved).
 */
function validateReassignment(input) {
    const now = input.now ?? new Date();
    const category = classifyAffectedAppointment(input.appointment);
    if (!isReassignableCategory(category))
        return 'ACTION_NOT_ALLOWED';
    const { targetSlot, targetDoctor } = input;
    if (!targetDoctor || !targetDoctor.doctor.is_active)
        return 'NOT_FOUND';
    if (targetSlot.doctor_id !== targetDoctor.doctor.id)
        return 'NOT_FOUND';
    if (targetSlot.is_locked)
        return 'SLOT_LOCKED';
    if (isSlotCoveredByAbsence(targetSlot, input.activeAbsences))
        return 'DOCTOR_ABSENT';
    if ((0, appointment_rules_1.isSlotPast)(targetSlot, now))
        return 'SLOT_PAST';
    if (targetSlot.is_booked)
        return 'SLOT_TAKEN';
    const slotById = new Map(input.allSlots.map((s) => [s.id, s]));
    // Check doctor does not have an overlapping active appointment
    const doctorConflict = input.allAppointments.some((other) => {
        if (other.id === input.appointment.id || other.doctor_id !== targetDoctor.doctor.id)
            return false;
        if (!(0, appointment_rules_1.isActive)(other.status))
            return false;
        const otherSlot = slotById.get(other.slot_id);
        return !!otherSlot && (0, appointment_rules_1.slotsOverlap)(otherSlot, targetSlot);
    });
    if (doctorConflict)
        return 'SLOT_TAKEN';
    // Check patient does not have an overlapping active appointment
    const patientConflict = input.allAppointments.some((other) => {
        if (other.id === input.appointment.id || other.patient_id !== input.appointment.patient_id)
            return false;
        if (!(0, appointment_rules_1.isActive)(other.status))
            return false;
        const otherSlot = slotById.get(other.slot_id);
        return !!otherSlot && (0, appointment_rules_1.slotsOverlap)(otherSlot, targetSlot);
    });
    if (patientConflict)
        return 'SELF_OVERLAP';
    return null;
}
/**
 * Ranks substitute doctors according to clinical priority:
 * 1. Same specialty
 * 2. Same branch
 * 3. Available unlocked future slots
 * 4. No schedule conflict
 * 5. Experience / clinical capability
 * 6. Matching working session/date
 */
function rankSubstituteDoctors(input) {
    const now = input.now ?? new Date();
    const suggestions = [];
    for (const cand of input.candidates) {
        if (cand.doctor.id === input.absentDoctor.doctor.id || !cand.doctor.is_active)
            continue;
        const freeSlots = input.allSlots
            .filter((s) => s.doctor_id === cand.doctor.id &&
            !s.is_booked &&
            !s.is_locked &&
            !(0, appointment_rules_1.isSlotPast)(s, now) &&
            !isSlotCoveredByAbsence(s, input.activeAbsences) &&
            s.slot_date >= input.absenceDate)
            .sort((a, b) => a.slot_date.localeCompare(b.slot_date) || a.start_time.localeCompare(b.start_time));
        if (freeSlots.length === 0)
            continue;
        const sameSpecialty = cand.doctor.specialty_id === input.absentDoctor.doctor.specialty_id;
        const candBranch = cand.doctor.branch_id ?? 'b1';
        const sameBranch = candBranch === input.branchId;
        const hasSameSessionSlot = freeSlots.some((s) => isSlotInAbsenceSession(s, input.absenceDate, input.session));
        const score = (sameSpecialty ? 100 : 0) +
            (sameBranch ? 50 : 0) +
            30 + // has free unlocked slots
            (hasSameSessionSlot ? 20 : 0) +
            Math.min(20, cand.doctor.years_experience);
        suggestions.push({
            doctor: cand,
            branchId: candBranch,
            sameSpecialty,
            sameBranch,
            availableSlots: freeSlots.slice(0, 20),
            score,
        });
    }
    return suggestions.sort((a, b) => b.score - a.score);
}
function summarizeAffectedAppointments(views) {
    const byCategory = {
        pending: 0,
        confirmed: 0,
        paid: 0,
        checked_in: 0,
        ongoing: 0,
        completed: 0,
        cancelled: 0,
    };
    const items = views.map((view) => {
        const category = classifyAffectedAppointment(view.appointment);
        byCategory[category]++;
        return { view, category, reassignable: isReassignableCategory(category) };
    });
    const reassignableCount = items.filter((i) => i.reassignable).length;
    return {
        totalAffected: items.length,
        reassignableCount,
        protectedCount: items.length - reassignableCount,
        byCategory,
        items,
    };
}
