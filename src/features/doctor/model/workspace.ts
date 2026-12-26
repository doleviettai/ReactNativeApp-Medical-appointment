/** Pure selectors for the doctor portal (ported from modules/doctor/views TodayView + AppointmentsView). */
import { doctorStage, isActive, slotInstant } from '@/core/domain/appointment-rules';
import { needsConfirmation } from '@/core/domain/payment-rules';
import { awaitingResults, isWaiting, sortQueue } from '@/core/domain/queue-rules';
import type { AppointmentView } from '@/core/domain/types';
import { clinicDate, searchText } from '@/core/utils/format';

export type DoctorTab = 'all' | 'pending' | 'upcoming' | 'queue' | 'ongoing' | 'awaiting_results' | 'completed' | 'cancelled' | 'no_show';
export const DOCTOR_TABS: DoctorTab[] = ['all', 'pending', 'upcoming', 'queue', 'ongoing', 'awaiting_results', 'completed', 'cancelled', 'no_show'];

const bySlotTime = (a: AppointmentView, b: AppointmentView) => slotInstant(a.slot) - slotInstant(b.slot);

export function queueIds(views: readonly AppointmentView[], now: Date = new Date()): Set<string> {
  return new Set(sortQueue([...views], now).map((v) => v.appointment.id));
}

export function matchesTab(v: AppointmentView, tab: DoctorTab, queue: Set<string>): boolean {
  const a = v.appointment;
  switch (tab) {
    case 'all':
      return true;
    case 'pending':
      return needsConfirmation(v);
    case 'upcoming':
      return a.status === 'confirmed' && !a.checked_in_at;
    case 'queue':
      return queue.has(a.id);
    case 'ongoing':
    case 'awaiting_results':
      return doctorStage(a) === tab;
    default:
      return a.status === tab;
  }
}

export function countTabs(views: readonly AppointmentView[], now: Date = new Date()): Record<DoctorTab, number> {
  const queue = queueIds(views, now);
  return Object.fromEntries(DOCTOR_TABS.map((t) => [t, views.filter((v) => matchesTab(v, t, queue)).length])) as Record<
    DoctorTab,
    number
  >;
}

/** FR-12: search by patient name / phone / appointment code, filter by tab and (optionally) today. */
export function filterDoctorAppointments(
  views: readonly AppointmentView[],
  filters: { tab: DoctorTab; query: string; todayOnly: boolean },
  now: Date = new Date(),
): AppointmentView[] {
  const queue = queueIds(views, now);
  const q = searchText(filters.query);
  const today = clinicDate(now);
  const result = views.filter(
    (v) =>
      matchesTab(v, filters.tab, queue) &&
      (!filters.todayOnly || v.slot.slot_date === today) &&
      (!q || searchText(`${v.patient.full_name} ${v.patient.phone} #${v.appointment.id}`).includes(q)),
  );
  return filters.tab === 'queue' ? sortQueue(result, now) : result.sort(bySlotTime);
}

/** FR-08: everything the "Tổng quan" screen shows. */
export function doctorDashboard(views: readonly AppointmentView[], now: Date = new Date()) {
  const today = clinicDate(now);
  const todayList = views.filter((v) => v.slot.slot_date === today).sort(bySlotTime);
  const queue = sortQueue([...views], now);
  const current = views.find((v) => v.appointment.status === 'confirmed' && !!v.appointment.started_at) ?? null;
  const pending = views.filter(needsConfirmation).sort(bySlotTime);
  const upcoming = views
    .filter((v) => isActive(v.appointment.status) && !v.appointment.checked_in_at && slotInstant(v.slot) > now.getTime())
    .sort(bySlotTime)
    .slice(0, 5);
  return {
    today: todayList,
    queue,
    awaiting: awaitingResults(views, now),
    current,
    pending,
    upcoming,
    metrics: {
      today: todayList.length,
      pending: pending.length,
      checkedIn: todayList.filter((v) => v.appointment.checked_in_at).length,
      waiting: queue.filter((v) => isWaiting(v.appointment)).length,
      completed: todayList.filter((v) => v.appointment.status === 'completed').length,
      cancelledOrNoShow: todayList.filter((v) => ['cancelled', 'no_show'].includes(v.appointment.status)).length,
    },
  };
}

/** True when another appointment (not `id`) is currently being examined. */
export const hasOtherOngoing = (views: readonly AppointmentView[], id: string) =>
  views.some((v) => v.appointment.id !== id && v.appointment.status === 'confirmed' && !!v.appointment.started_at);
