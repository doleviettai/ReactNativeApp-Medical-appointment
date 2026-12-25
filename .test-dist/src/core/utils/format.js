"use strict";
/**
 * Platform-agnostic formatting helpers (ported from the web app's lib/format.ts).
 * Clinic time is Asia/Ho_Chi_Minh (UTC+7, no DST), computed with a fixed offset so it does
 * not depend on Intl time-zone support in the JS engine (Hermes / browsers).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.timeLabel = exports.fmtClock = exports.fmtShortDate = exports.weekdayOf = exports.clinicDate = void 0;
exports.clinicNow = clinicNow;
exports.addDays = addDays;
exports.fmtDate = fmtDate;
exports.fmtDateTime = fmtDateTime;
exports.fmtVND = fmtVND;
exports.ageOf = ageOf;
exports.searchText = searchText;
exports.initials = initials;
exports.parseVNDate = parseVNDate;
exports.fmtPct = fmtPct;
exports.fmtCompactVND = fmtCompactVND;
exports.diffDays = diffDays;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
/** Current clinic date/time parts. */
function clinicNow(now = new Date()) {
    const d = new Date(now.getTime() + VN_OFFSET_MS);
    return {
        date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
        time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    };
}
/** Today in clinic time as `YYYY-MM-DD`. */
const clinicDate = (now = new Date()) => clinicNow(now).date;
exports.clinicDate = clinicDate;
/** Adds `days` to an ISO date (`YYYY-MM-DD`). */
function addDays(isoDate, days) {
    const d = new Date(isoDate.slice(0, 10) + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
/** 0 = Sunday … 6 = Saturday. */
const weekdayOf = (isoDate) => new Date(isoDate.slice(0, 10) + 'T00:00:00Z').getUTCDay();
exports.weekdayOf = weekdayOf;
/** `YYYY-MM-DD` → `dd/MM/yyyy`. */
function fmtDate(isoDate) {
    if (!isoDate)
        return '—';
    const [y, m, d] = isoDate.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
}
/** `YYYY-MM-DD` → `dd/MM`. */
const fmtShortDate = (isoDate) => fmtDate(isoDate).slice(0, 5);
exports.fmtShortDate = fmtShortDate;
/** ISO timestamp → `dd/MM/yyyy HH:mm` in clinic time. */
function fmtDateTime(isoTimestamp) {
    if (!isoTimestamp || !Number.isFinite(Date.parse(isoTimestamp)))
        return '—';
    const { date, time } = clinicNow(new Date(isoTimestamp));
    return `${fmtDate(date)} ${time}`;
}
/** ISO timestamp → `HH:mm` in clinic time. */
const fmtClock = (isoTimestamp) => clinicNow(new Date(isoTimestamp)).time;
exports.fmtClock = fmtClock;
/** `HH:mm:ss` → `HH:mm`. */
const timeLabel = (time) => time.slice(0, 5);
exports.timeLabel = timeLabel;
/** 350000 → `350.000 ₫` (no Intl dependency). */
function fmtVND(amount) {
    const n = Math.round(amount ?? 0);
    const grouped = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${n < 0 ? '-' : ''}${grouped} ₫`;
}
/** Full years between a birth date and today (clinic time), or null. */
function ageOf(birthDate, now = new Date()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))
        return null;
    const today = (0, exports.clinicDate)(now);
    const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(today.slice(5) < birthDate.slice(5));
    return years < 0 ? null : years;
}
const VN_DIACRITICS = [
    [/[àáạảãâầấậẩẫăằắặẳẵ]/g, 'a'],
    [/[èéẹẻẽêềếệểễ]/g, 'e'],
    [/[ìíịỉĩ]/g, 'i'],
    [/[òóọỏõôồốộổỗơờớợởỡ]/g, 'o'],
    [/[ùúụủũưừứựửữ]/g, 'u'],
    [/[ỳýỵỷỹ]/g, 'y'],
    [/đ/g, 'd'],
];
/** Lowercase + strip Vietnamese diacritics, for accent-insensitive search. */
function searchText(value) {
    return VN_DIACRITICS.reduce((s, [re, ch]) => s.replace(re, ch), value.toLowerCase()).trim();
}
/** Initials for avatars: "BS. Trần Thị Bích" → "TB". */
function initials(name) {
    return (name
        .replace(/^(BS|ThS|TS|PGS)\.?\s*/i, '')
        .trim()
        .split(/\s+/)
        .slice(-2)
        .map((w) => w[0] ?? '')
        .join('')
        .toUpperCase() || '?');
}
/** `dd/MM/yyyy` → `YYYY-MM-DD`, or null when malformed. Empty input → ''. */
function parseVNDate(value) {
    const v = value.trim();
    if (!v)
        return '';
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
    if (!m)
        return null;
    const iso = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    const d = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
/** 0.256 → `25,6%`. */
function fmtPct(ratio, digits = 1) {
    return `${(ratio * 100).toFixed(digits).replace('.', ',')}%`;
}
/** Compact money for charts: 1_250_000 → `1,3 tr ₫`, 350_000 → `350 N ₫`. */
function fmtCompactVND(amount) {
    const n = Math.round(amount);
    if (Math.abs(n) >= 1_000_000_000)
        return `${(n / 1_000_000_000).toFixed(1).replace('.', ',')} tỷ ₫`;
    if (Math.abs(n) >= 1_000_000)
        return `${(n / 1_000_000).toFixed(1).replace('.', ',')} tr ₫`;
    if (Math.abs(n) >= 1_000)
        return `${Math.round(n / 1_000)} N ₫`;
    return `${n} ₫`;
}
/** Number of whole days from `from` to `to` (both `YYYY-MM-DD`). */
function diffDays(to, from) {
    return Math.round((Date.parse(to.slice(0, 10) + 'T00:00:00Z') - Date.parse(from.slice(0, 10) + 'T00:00:00Z')) / 86_400_000);
}
