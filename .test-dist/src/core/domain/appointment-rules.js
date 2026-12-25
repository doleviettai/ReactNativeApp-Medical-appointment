"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.canPatientCancel = exports.isActive = exports.ACTIVE_STATUSES = exports.isSlotBookable = void 0;
exports.slotInstant = slotInstant;
exports.isSlotPast = isSlotPast;
exports.slotsOverlap = slotsOverlap;
exports.bookingDays = bookingDays;
exports.doctorStage = doctorStage;
exports.allowedDoctorActions = allowedDoctorActions;
exports.quickDoctorAction = quickDoctorAction;
exports.sortQueue = sortQueue;
/**
 * Business rules for appointments, ported from the web app
 * (client/booking, client/appointments, modules/doctor/workflow + DoctorUI).
 * Status flow: pending → confirmed → (checked in) → (started) → completed; pending|confirmed → cancelled | no_show.
 */
const format_1 = require("../utils/format");
/** Absolute instant (ms) of a slot's start/end in clinic time (UTC+7). */
function slotInstant(slot, end = false) {
    return Date.parse(`${slot.slot_date}T${end ? slot.end_time : slot.start_time}+07:00`);
}
/** A slot whose start time has passed (booking UI greys these out as "Qua"). */
function isSlotPast(slot, now = new Date()) {
    const { date, time } = (0, format_1.clinicNow)(now);
    if (slot.slot_date !== date)
        return slot.slot_date < date;
    return slot.start_time.slice(0, 5) <= time;
}
const isSlotBookable = (slot, now = new Date()) => !slot.is_booked && !slot.is_locked && !isSlotPast(slot, now);
exports.isSlotBookable = isSlotBookable;
function slotsOverlap(a, b) {
    return a.slot_date === b.slot_date && a.start_time < b.end_time && a.end_time > b.start_time;
}
exports.ACTIVE_STATUSES = ['pending', 'confirmed'];
const isActive = (status) => exports.ACTIVE_STATUSES.includes(status);
exports.isActive = isActive;
/** Patients may cancel while the appointment is pending or confirmed (FR-07). */
const canPatientCancel = (a) => (0, exports.isActive)(a.status) && !a.started_at;
exports.canPatientCancel = canPatientCancel;
/** The next `count` booking days, starting today (clinic time). */
function bookingDays(now = new Date(), count = 14) {
    const today = (0, format_1.clinicDate)(now);
    return Array.from({ length: count }, (_, i) => {
        const date = (0, format_1.addDays)(today, i);
        return { date, offset: i, weekday: (0, format_1.weekdayOf)(date) };
    });
}
function doctorStage(a) {
    if (a.status === 'confirmed' && a.started_at)
        return 'ongoing';
    if (a.status === 'confirmed' && a.checked_in_at)
        return 'waiting';
    return a.status;
}
/** Which workflow actions are currently allowed for an appointment (mirrors AppointmentDetails). */
function allowedDoctorActions(a, slot, ctx) {
    const today = (0, format_1.clinicDate)(ctx.now);
    const nowMs = ctx.now.getTime();
    const canStart = slot.slot_date === today && a.status === 'confirmed' && !!a.checked_in_at && !a.started_at;
    return {
        confirm: a.status === 'pending' && slotInstant(slot, true) > nowMs,
        check_in: a.status === 'confirmed' && !a.checked_in_at && slot.slot_date === today,
        start: canStart && !ctx.otherOngoing,
        /** Start would be allowed if no other exam were ongoing. */
        startBlocked: canStart && ctx.otherOngoing,
        complete: a.status === 'confirmed' && !!a.started_at,
        no_show: a.status === 'confirmed' && !a.checked_in_at && slotInstant(slot) <= nowMs,
        cancel: (0, exports.isActive)(a.status) && !a.started_at,
        save_note: true,
    };
}
/** The single primary action shown on list rows (mirrors QuickAction). */
function quickDoctorAction(a, slot, ctx) {
    const allowed = allowedDoctorActions(a, slot, ctx);
    if (allowed.confirm)
        return 'confirm';
    if (allowed.check_in)
        return 'check_in';
    if (allowed.start)
        return 'start';
    return null;
}
/** Today's queue: checked-in, not finished; ongoing first, then by check-in time. */
function sortQueue(items, now = new Date()) {
    const today = (0, format_1.clinicDate)(now);
    return items
        .filter((i) => i.appointment.status === 'confirmed' && i.appointment.checked_in_at && i.slot.slot_date === today)
        .sort((x, y) => Number(!!y.appointment.started_at) - Number(!!x.appointment.started_at) ||
        (x.appointment.checked_in_at ?? '').localeCompare(y.appointment.checked_in_at ?? '') ||
        slotInstant(x.slot) - slotInstant(y.slot));
}
