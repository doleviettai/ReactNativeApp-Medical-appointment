"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isTime = exports.MAX_SLOTS_PER_BATCH = exports.MAX_RANGE_DAYS = exports.SLOT_GAPS = exports.SLOT_DURATIONS = void 0;
exports.toMinutes = toMinutes;
exports.fromMinutes = fromMinutes;
exports.planSlots = planSlots;
exports.slotLock = slotLock;
exports.calendarDates = calendarDates;
/**
 * Time-slot planning rules shared by the admin "Tạo khung giờ hàng loạt" form and the doctor
 * "Tạo khung giờ khám" form (web: admin/views/Slots.tsx SlotGenerator + doctor/views/ScheduleView.tsx).
 */
const format_1 = require("../utils/format");
const appointment_rules_1 = require("./appointment-rules");
exports.SLOT_DURATIONS = [15, 20, 30, 45, 60];
exports.SLOT_GAPS = [0, 5, 10, 15];
/** Longest date range one batch may cover (web admin: 2 months). */
exports.MAX_RANGE_DAYS = 62;
/** Safety cap per batch so one tap cannot create thousands of rows. */
exports.MAX_SLOTS_PER_BATCH = 200;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** `HH:mm` (or `HH:mm:ss`) → minutes after midnight; NaN when malformed. */
function toMinutes(time) {
    const m = HHMM.exec(time.slice(0, 5));
    return m && (time.length === 5 || time.length === 8) ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}
/** Minutes after midnight → `HH:mm`. */
function fromMinutes(minutes) {
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
const isTime = (value) => Number.isFinite(toMinutes(value)) && value.length === 5;
exports.isTime = isTime;
const isIsoDate = (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v))
        return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
/** Expands the form input into concrete slots and flags conflicts with `existing` (same doctor). */
function planSlots(input, existing, now = new Date()) {
    const empty = (error) => ({ slots: [], skippedPast: 0, error });
    const today = (0, format_1.clinicNow)(now).date;
    if (!isIsoDate(input.from) || !isIsoDate(input.to) || input.to < input.from)
        return empty('RANGE_INVALID');
    if (input.to < today)
        return empty('RANGE_PAST');
    if ((0, format_1.addDays)(input.from, exports.MAX_RANGE_DAYS) < input.to)
        return empty('RANGE_TOO_LONG');
    if (!input.weekdays.length)
        return empty('NO_WEEKDAY');
    const start = toMinutes(input.start);
    const end = toMinutes(input.end);
    if (!(0, exports.isTime)(input.start) || !(0, exports.isTime)(input.end) || end <= start)
        return empty('TIME_INVALID');
    if (end - start < input.duration)
        return empty('TOO_SHORT');
    let rest = null;
    if (input.rest) {
        const rs = toMinutes(input.rest.start);
        const re = toMinutes(input.rest.end);
        if (!(0, exports.isTime)(input.rest.start) || !(0, exports.isTime)(input.rest.end) || re <= rs)
            return empty('REST_INVALID');
        rest = [rs, re];
    }
    const step = input.duration + (input.gap ?? 0);
    const slots = [];
    let skippedPast = 0;
    for (let date = input.from; date <= input.to; date = (0, format_1.addDays)(date, 1)) {
        if (!input.weekdays.includes((0, format_1.weekdayOf)(date)))
            continue;
        for (let m = start; m + input.duration <= end; m += step) {
            if (rest && m < rest[1] && m + input.duration > rest[0])
                continue;
            const draft = { slot_date: date, start_time: fromMinutes(m) + ':00', end_time: fromMinutes(m + input.duration) + ':00' };
            if ((0, appointment_rules_1.slotInstant)(draft) <= now.getTime()) {
                skippedPast++;
                continue;
            }
            const conflict = existing.some((s) => s.slot_date === date &&
                (s.start_time === draft.start_time || (s.start_time < draft.end_time && s.end_time > draft.start_time)));
            slots.push({ ...draft, conflict });
            if (slots.length > exports.MAX_SLOTS_PER_BATCH)
                return { slots, skippedPast, error: 'TOO_MANY' };
        }
    }
    return { slots, skippedPast, error: null };
}
function slotLock(slot, appointments, now = new Date()) {
    if (slot.is_booked)
        return 'BOOKED';
    if (slot.is_locked)
        return 'ABSENCE_LOCKED';
    if (appointments.some((a) => a.slot_id === slot.id))
        return 'HAS_HISTORY';
    if ((0, appointment_rules_1.slotInstant)(slot) <= now.getTime())
        return 'PAST';
    return null;
}
/** Monday-based week (7 dates) containing `isoDate`, or just that day. */
function calendarDates(anchor, mode) {
    if (mode === 'day')
        return [anchor];
    const monday = (0, format_1.addDays)(anchor, -(((0, format_1.weekdayOf)(anchor) + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => (0, format_1.addDays)(monday, i));
}
