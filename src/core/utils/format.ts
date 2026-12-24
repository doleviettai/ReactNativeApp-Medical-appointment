/**
 * Platform-agnostic formatting helpers (ported from the web app's lib/format.ts).
 * Clinic time is Asia/Ho_Chi_Minh (UTC+7, no DST), computed with a fixed offset so it does
 * not depend on Intl time-zone support in the JS engine (Hermes / browsers).
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Current clinic date/time parts. */
export function clinicNow(now: Date = new Date()) {
  const d = new Date(now.getTime() + VN_OFFSET_MS);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

/** Today in clinic time as `YYYY-MM-DD`. */
export const clinicDate = (now: Date = new Date()) => clinicNow(now).date;

/** Adds `days` to an ISO date (`YYYY-MM-DD`). */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate.slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (isoDate: string) => new Date(isoDate.slice(0, 10) + 'T00:00:00Z').getUTCDay();

/** `YYYY-MM-DD` → `dd/MM/yyyy`. */
export function fmtDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** `YYYY-MM-DD` → `dd/MM`. */
export const fmtShortDate = (isoDate: string) => fmtDate(isoDate).slice(0, 5);

/** ISO timestamp → `dd/MM/yyyy HH:mm` in clinic time. */
export function fmtDateTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp || !Number.isFinite(Date.parse(isoTimestamp))) return '—';
  const { date, time } = clinicNow(new Date(isoTimestamp));
  return `${fmtDate(date)} ${time}`;
}

/** ISO timestamp → `HH:mm` in clinic time. */
export const fmtClock = (isoTimestamp: string) => clinicNow(new Date(isoTimestamp)).time;

/** `HH:mm:ss` → `HH:mm`. */
export const timeLabel = (time: string) => time.slice(0, 5);

/** 350000 → `350.000 ₫` (no Intl dependency). */
export function fmtVND(amount: number | null | undefined): string {
  const n = Math.round(amount ?? 0);
  const grouped = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}${grouped} ₫`;
}

/** Full years between a birth date and today (clinic time), or null. */
export function ageOf(birthDate: string, now: Date = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const today = clinicDate(now);
  const years =
    Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(today.slice(5) < birthDate.slice(5));
  return years < 0 ? null : years;
}

const VN_DIACRITICS: [RegExp, string][] = [
  [/[àáạảãâầấậẩẫăằắặẳẵ]/g, 'a'],
  [/[èéẹẻẽêềếệểễ]/g, 'e'],
  [/[ìíịỉĩ]/g, 'i'],
  [/[òóọỏõôồốộổỗơờớợởỡ]/g, 'o'],
  [/[ùúụủũưừứựửữ]/g, 'u'],
  [/[ỳýỵỷỹ]/g, 'y'],
  [/đ/g, 'd'],
];

/** Lowercase + strip Vietnamese diacritics, for accent-insensitive search. */
export function searchText(value: string): string {
  return VN_DIACRITICS.reduce((s, [re, ch]) => s.replace(re, ch), value.toLowerCase()).trim();
}

/** Initials for avatars: "BS. Trần Thị Bích" → "TB". */
export function initials(name: string): string {
  return (
    name
      .replace(/^(BS|ThS|TS|PGS)\.?\s*/i, '')
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((w) => w[0] ?? '')
      .join('')
      .toUpperCase() || '?'
  );
}

/** `dd/MM/yyyy` → `YYYY-MM-DD`, or null when malformed. Empty input → ''. */
export function parseVNDate(value: string): string | null {
  const v = value.trim();
  if (!v) return '';
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
  const d = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** 0.256 → `25,6%`. */
export function fmtPct(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits).replace('.', ',')}%`;
}

/** Compact money for charts: 1_250_000 → `1,3 tr ₫`, 350_000 → `350 N ₫`. */
export function fmtCompactVND(amount: number): string {
  const n = Math.round(amount);
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace('.', ',')} tỷ ₫`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} tr ₫`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)} N ₫`;
  return `${n} ₫`;
}

/** Number of whole days from `from` to `to` (both `YYYY-MM-DD`). */
export function diffDays(to: string, from: string): number {
  return Math.round((Date.parse(to.slice(0, 10) + 'T00:00:00Z') - Date.parse(from.slice(0, 10) + 'T00:00:00Z')) / 86_400_000);
}
