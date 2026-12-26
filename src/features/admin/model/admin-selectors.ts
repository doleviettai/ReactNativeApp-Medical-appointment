/**
 * Pure selectors for the admin portal (web: modules/admin/views/*). Everything is derived from one
 * `AdminSnapshot`, like the web store derived its views from the five tables.
 */
import type { AdminSnapshot } from '@/core/data/admin-repository';
import {
  byDay,
  fillRate,
  inRange,
  pctChange,
  rate,
  receivedByAppointment,
  revenue,
  statusCounts,
  type StatusCounts,
} from '@/core/domain/analytics';
import { isSlotBookable, slotInstant } from '@/core/domain/appointment-rules';
import { collectedBetween, needsConfirmation } from '@/core/domain/payment-rules';
import type { AppointmentStatus, AppointmentView, DoctorCard, Gender, Payment, Profile, Role } from '@/core/domain/types';
import { addDays, clinicDate, searchText } from '@/core/utils/format';

const bySlotAsc = (a: AppointmentView, b: AppointmentView) => slotInstant(a.slot) - slotInstant(b.slot);
const live = (v: AppointmentView) => v.appointment.status !== 'cancelled';
const day = (iso: string) => iso.slice(0, 10);

// ---------- dashboard ----------

export function adminDashboard(snap: AdminSnapshot, now: Date = new Date()) {
  const t = clinicDate(now);
  const all = snap.appointments;
  const onDate = (d: string) => all.filter((v) => v.slot.slot_date === d && live(v)).length;
  const between = (from: string, to: string) => all.filter((v) => inRange(v, from, to));
  const thisWeek = between(addDays(t, -6), t);
  const lastWeek = between(addDays(t, -13), addDays(t, -7));
  const count = (list: AppointmentView[], statuses: AppointmentStatus[]) =>
    list.filter((v) => statuses.includes(v.appointment.status)).length;

  const pending = all.filter(needsConfirmation).sort(bySlotAsc);
  const createdIn = (fromOffset: number, toOffset: number) =>
    pending.filter((v) => {
      const d = day(v.appointment.created_at);
      return d > addDays(t, fromOffset) && d <= addDays(t, toOffset);
    }).length;

  const collected = collectedBetween(snap.payments, addDays(t, -13), t);
  const collectedBefore = collectedBetween(snap.payments, addDays(t, -27), addDays(t, -14));
  const fillNext = fillRate(snap.slots, t, addDays(t, 6));
  const fillPrev = fillRate(snap.slots, addDays(t, -7), addDays(t, -1));
  const activeDoctors = snap.doctors.filter((d) => d.doctor.is_active).length;
  const patients = snap.profiles.filter((p) => p.role === 'patient');
  const patientsBefore = patients.filter((p) => day(p.created_at) <= addDays(t, -30)).length;

  const specialtyCounts = snap.specialties
    .map((s) => ({ id: s.id, name: s.name, value: all.filter((v) => v.doctor.specialty?.id === s.id).length }))
    .sort((a, b) => b.value - a.value);

  return {
    today: t,
    kpi: {
      today: onDate(t),
      todayTrend: pctChange(onDate(t), onDate(addDays(t, -7))),
      pending: pending.length,
      pendingTrend: pctChange(createdIn(-7, 0), createdIn(-14, -7)),
      confirmed: all.filter((v) => v.appointment.status === 'confirmed').length,
      confirmedTrend: pctChange(count(thisWeek, ['confirmed']), count(lastWeek, ['confirmed'])),
      cancelNoShow: count(all, ['cancelled', 'no_show']),
      cancelNoShowTrend: pctChange(count(thisWeek, ['cancelled', 'no_show']), count(lastWeek, ['cancelled', 'no_show'])),
      activeDoctors,
      patients: patients.length,
      patientsTrend: pctChange(patients.length, patientsBefore),
      fill: fillNext.rate,
      fillDelta: (fillNext.rate - fillPrev.rate) * 100,
      revenue: collected,
      revenueTrend: pctChange(collected, collectedBefore),
    },
    last7: byDay(all, addDays(t, -6), t),
    last7Total: thisWeek.length,
    bySpecialty: specialtyCounts,
    pending,
  };
}

// ---------- appointments ----------

export type DatePreset = 'all' | 'today' | 'next7' | 'past7';

export interface AdminAppointmentFilters {
  query: string;
  status: AppointmentStatus | 'all';
  specialtyId: string;
  doctorId: string;
  preset: DatePreset;
}

export const EMPTY_APPOINTMENT_FILTERS: AdminAppointmentFilters = {
  query: '',
  status: 'all',
  specialtyId: '',
  doctorId: '',
  preset: 'all',
};

export function presetRange(preset: DatePreset, now: Date = new Date()): [string, string] {
  const t = clinicDate(now);
  if (preset === 'today') return [t, t];
  if (preset === 'next7') return [t, addDays(t, 6)];
  if (preset === 'past7') return [addDays(t, -6), t];
  return ['', ''];
}

/** Search by patient name / phone / `#id`, then filters; newest day first, by time within a day. */
export function filterAdminAppointments(
  views: readonly AppointmentView[],
  f: AdminAppointmentFilters,
  now: Date = new Date(),
): AppointmentView[] {
  const q = searchText(f.query.trim().replace(/^#/, ''));
  const [from, to] = presetRange(f.preset, now);
  return views
    .filter(
      (v) =>
        (!q ||
          searchText(v.patient.full_name).includes(q) ||
          v.patient.phone.includes(q) ||
          v.appointment.id.includes(q)) &&
        inRange(v, from, to) &&
        (f.status === 'all' || v.appointment.status === f.status) &&
        (!f.specialtyId || v.doctor.specialty?.id === f.specialtyId) &&
        (!f.doctorId || v.doctor.doctor.id === f.doctorId),
    )
    .sort((a, b) => b.slot.slot_date.localeCompare(a.slot.slot_date) || a.slot.start_time.localeCompare(b.slot.start_time));
}

export const activeFilterCount = (f: AdminAppointmentFilters) =>
  [f.query, f.specialtyId, f.doctorId].filter(Boolean).length + Number(f.status !== 'all') + Number(f.preset !== 'all');

/** Consecutive runs of the same slot date → SectionList sections (input must be date-sorted). */
export function sectionsByDate(views: readonly AppointmentView[]) {
  const sections: { date: string; data: AppointmentView[] }[] = [];
  for (const v of views) {
    const last = sections[sections.length - 1];
    if (last?.date === v.slot.slot_date) last.data.push(v);
    else sections.push({ date: v.slot.slot_date, data: [v] });
  }
  return sections;
}

/** Final states are read-only (web: "Lịch hẹn đã ở trạng thái cuối, chỉ có thể xem"). */
export const isFinal = (status: AppointmentStatus) => status === 'completed' || status === 'cancelled' || status === 'no_show';

export function adminActions(v: AppointmentView) {
  const a = v.appointment;
  const active = a.status === 'pending' || a.status === 'confirmed';
  return {
    confirm: a.status === 'pending',
    cancel: active && !a.started_at && !a.awaiting_results_at,
    checkIn: active && !a.checked_in_at && v.slot.slot_date === clinicDate(),
    priority: a.status === 'confirmed' && !!a.checked_in_at && !a.started_at,
    reschedule: active && !a.started_at && !a.checked_in_at,
    complete: a.status === 'confirmed',
    noShow: a.status === 'confirmed' && !a.started_at,
  };
}

// ---------- doctors ----------

/** Pending + confirmed appointments from today on, per doctor id. */
export function upcomingByDoctor(views: readonly AppointmentView[], now: Date = new Date()) {
  const t = clinicDate(now);
  const map = new Map<string, number>();
  for (const v of views) {
    if ((v.appointment.status === 'pending' || v.appointment.status === 'confirmed') && v.slot.slot_date >= t) {
      map.set(v.doctor.doctor.id, (map.get(v.doctor.doctor.id) ?? 0) + 1);
    }
  }
  return map;
}

export type ActiveFilter = 'all' | 'active' | 'inactive';

export function filterDoctors(
  doctors: readonly DoctorCard[],
  f: { query: string; specialtyId: string; active: ActiveFilter },
): DoctorCard[] {
  const q = searchText(f.query);
  return doctors
    .filter(
      (d) =>
        (!q || searchText(`${d.profile.full_name} ${d.doctor.room}`).includes(q)) &&
        (!f.specialtyId || d.doctor.specialty_id === f.specialtyId) &&
        (f.active === 'all' || d.doctor.is_active === (f.active === 'active')),
    )
    .sort((a, b) => a.profile.full_name.localeCompare(b.profile.full_name, 'vi'));
}

export function doctorStats(views: readonly AppointmentView[], payments: readonly Payment[]) {
  const c = statusCounts(views);
  return {
    counts: c,
    total: views.length,
    completionRate: rate(c.completed, views.length),
    cancelRate: rate(c.cancelled, views.length),
    noShowRate: rate(c.no_show, c.no_show + c.completed),
    revenue: revenue(views, receivedByAppointment(payments)),
  };
}

/** Free future slots of a doctor (reschedule / create appointment). */
export const freeSlotsOf = (snap: AdminSnapshot, doctorId: string, now: Date = new Date()) =>
  snap.slots.filter((s) => s.doctor_id === doctorId && isSlotBookable(s, now));

// ---------- patients ----------

export interface PatientStat {
  count: number;
  completed: number;
  noShow: number;
  /** Last completed visit date. */
  last: string | null;
}

export function patientStats(views: readonly AppointmentView[], now: Date = new Date()) {
  const t = clinicDate(now);
  const map = new Map<string, PatientStat>();
  for (const v of views) {
    const s = map.get(v.patient.id) ?? { count: 0, completed: 0, noShow: 0, last: null };
    s.count++;
    if (v.appointment.status === 'no_show') s.noShow++;
    if (v.appointment.status === 'completed') {
      s.completed++;
      if (v.slot.slot_date <= t && (!s.last || v.slot.slot_date > s.last)) s.last = v.slot.slot_date;
    }
    map.set(v.patient.id, s);
  }
  return map;
}

export const EMPTY_STAT: PatientStat = { count: 0, completed: 0, noShow: 0, last: null };
/** Patients flagged in the list (web: "Vắng mặt từ 2 lần"). */
export const NO_SHOW_RISK = 2;

export function filterPatients(
  profiles: readonly Profile[],
  stats: Map<string, PatientStat>,
  f: { query: string; gender: Gender | ''; risk: boolean },
): Profile[] {
  const q = searchText(f.query);
  return profiles
    .filter(
      (p) =>
        p.role === 'patient' &&
        (!q || searchText(p.full_name).includes(q) || p.phone.includes(q) || p.email.toLowerCase().includes(q)) &&
        (!f.gender || p.gender === f.gender) &&
        (!f.risk || (stats.get(p.id)?.noShow ?? 0) >= NO_SHOW_RISK),
    )
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi'));
}

// ---------- accounts ----------

export function filterAccounts(profiles: readonly Profile[], f: { query: string; role: Role | 'all' }): Profile[] {
  const q = searchText(f.query);
  return profiles
    .filter((p) => (!q || searchText(`${p.full_name} ${p.email}`).includes(q)) && (f.role === 'all' || p.role === f.role))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// ---------- specialties ----------

export function specialtyRows(snap: AdminSnapshot, query: string) {
  const q = searchText(query);
  return snap.specialties
    .filter((s) => !q || searchText(s.name).includes(q))
    .map((s) => ({ ...s, doctorCount: snap.doctors.filter((d) => d.doctor.specialty_id === s.id).length }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

// ---------- reports ----------

export type ReportPreset = '7' | '30' | 'next14' | 'all';

export function reportRange(preset: ReportPreset, now: Date = new Date()): [string, string] {
  const t = clinicDate(now);
  if (preset === '7') return [addDays(t, -6), t];
  if (preset === 'next14') return [t, addDays(t, 13)];
  if (preset === 'all') return [addDays(t, -30), addDays(t, 14)];
  return [addDays(t, -29), t];
}

export interface ReportRow {
  id: string;
  name: string;
  sub?: string;
  total: number;
  counts: StatusCounts;
  revenue: number;
}

export function buildReport(snap: AdminSnapshot, from: string, to: string) {
  const list = snap.appointments.filter((v) => inRange(v, from, to));
  const counts = statusCounts(list);
  const received = receivedByAppointment(snap.payments);
  const row = (id: string, name: string, items: AppointmentView[], sub?: string): ReportRow => ({
    id,
    name,
    sub,
    total: items.length,
    counts: statusCounts(items),
    revenue: revenue(items, received),
  });
  const byDoctor = snap.doctors
    .map((d) => row(d.doctor.id, d.profile.full_name, list.filter((v) => v.doctor.doctor.id === d.doctor.id), d.specialty?.name))
    .sort((a, b) => b.total - a.total);
  const bySpecialty = snap.specialties
    .map((s) => row(s.id, s.name, list.filter((v) => v.doctor.specialty?.id === s.id)))
    .sort((a, b) => b.total - a.total);
  const reasons = new Map<string, number>();
  for (const v of list) {
    if (v.appointment.status !== 'cancelled') continue;
    const key = v.appointment.cancel_reason.trim();
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  return {
    list,
    total: list.length,
    counts,
    revenue: revenue(list, received),
    completionRate: rate(counts.completed, list.length),
    cancelRate: rate(counts.cancelled, list.length),
    days: from && to && from <= to ? byDay(list, from, to) : [],
    byDoctor,
    bySpecialty,
    reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  };
}
