/**
 * Pure selectors for the doctor's secondary screens (ported from modules/doctor/views:
 * PatientsView, ReportsView, ActivityView and the reschedule guard of AppointmentDetailModal).
 */
import { averageDuration, byDay, inRange, rate, statusCounts } from '@/core/domain/analytics';
import { isActive, isSlotBookable, slotInstant } from '@/core/domain/appointment-rules';
import type { Appointment, AppointmentEvent, AppointmentView, EventAction, Profile, TimeSlot } from '@/core/domain/types';
import { addDays, clinicDate, searchText } from '@/core/utils/format';

/** Same guard as the repository's moveAppointment: active, not checked in, not started. */
export const canReschedule = (a: Appointment) => isActive(a.status) && !a.checked_in_at && !a.started_at;

/** Free future slots the appointment could move to. */
export const freeSlotsFor = (slots: readonly TimeSlot[], now: Date = new Date()) =>
  slots.filter((s) => isSlotBookable(s, now)).sort((a, b) => slotInstant(a) - slotInstant(b));

// ---------------------------------------------------------------------------------------------
// Patients

export interface DoctorPatientRow {
  patient: Profile;
  visits: number;
  completed: number;
  noShow: number;
  /** Latest past (or today's) visit date. */
  lastVisit: string | null;
  /** Next active appointment date. */
  nextVisit: string | null;
}

export function doctorPatients(views: readonly AppointmentView[], now: Date = new Date()): DoctorPatientRow[] {
  const map = new Map<string, DoctorPatientRow>();
  for (const v of views) {
    const row =
      map.get(v.patient.id) ??
      ({ patient: v.patient, visits: 0, completed: 0, noShow: 0, lastVisit: null, nextVisit: null } satisfies DoctorPatientRow);
    row.visits += 1;
    if (v.appointment.status === 'completed') row.completed += 1;
    if (v.appointment.status === 'no_show') row.noShow += 1;
    const date = v.slot.slot_date;
    const future = slotInstant(v.slot) > now.getTime();
    if (future && isActive(v.appointment.status)) {
      if (!row.nextVisit || date < row.nextVisit) row.nextVisit = date;
    } else if (!future && (!row.lastVisit || date > row.lastVisit)) {
      row.lastVisit = date;
    }
    map.set(v.patient.id, row);
  }
  return [...map.values()].sort((a, b) => (b.lastVisit ?? b.nextVisit ?? '').localeCompare(a.lastVisit ?? a.nextVisit ?? ''));
}

export function filterDoctorPatients(rows: readonly DoctorPatientRow[], query: string, upcomingOnly: boolean) {
  const q = searchText(query);
  return rows.filter(
    (r) => (!upcomingOnly || !!r.nextVisit) && (!q || searchText(`${r.patient.full_name} ${r.patient.phone} ${r.patient.email}`).includes(q)),
  );
}

// ---------------------------------------------------------------------------------------------
// Reports

export type DoctorReportPeriod = 'week' | 'month' | 'quarter';
const PERIOD_DAYS: Record<DoctorReportPeriod, number> = { week: 7, month: 30, quarter: 90 };

export function doctorReport(views: readonly AppointmentView[], period: DoctorReportPeriod, now: Date = new Date()) {
  const to = clinicDate(now);
  const from = addDays(to, -(PERIOD_DAYS[period] - 1));
  const list = views.filter((v) => inRange(v, from, to));
  const prevList = views.filter((v) => inRange(v, addDays(from, -PERIOD_DAYS[period]), addDays(from, -1)));
  const counts = statusCounts(list);
  const decided = counts.completed + counts.no_show;
  return {
    from,
    to,
    total: list.length,
    previousTotal: prevList.length,
    counts,
    patients: new Set(list.map((v) => v.patient.id)).size,
    completionRate: rate(counts.completed, list.length),
    noShowRate: rate(counts.no_show, decided),
    duration: averageDuration(list),
    /** Chart shows at most the last 14 days of the period. */
    chart: byDay(list, PERIOD_DAYS[period] > 14 ? addDays(to, -13) : from, to),
    days: byDay(list, from, to)
      .filter((d) => d.total > 0)
      .reverse(),
  };
}

// ---------------------------------------------------------------------------------------------
// Activity log

export type ActivityFilter = 'all' | Extract<EventAction, 'created' | 'confirm' | 'complete' | 'cancel' | 'no_show' | 'reschedule'>;

export function filterEvents(events: readonly AppointmentEvent[], filter: ActivityFilter) {
  return filter === 'all' ? [...events] : events.filter((e) => e.action === filter);
}
