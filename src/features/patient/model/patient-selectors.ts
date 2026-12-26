/** Pure selectors for the patient portal (ported from client/doctors, client/appointments, client/page). */
import { isActive, isSlotBookable, slotInstant } from '@/core/domain/appointment-rules';
import type { AppointmentStatus, AppointmentView, DoctorCard, TimeSlot } from '@/core/domain/types';
import { clinicDate, searchText } from '@/core/utils/format';

/** FR-05: filter doctors by specialty id ('all' = no filter) and accent-insensitive name/specialty query. */
export function filterDoctors(cards: readonly DoctorCard[], specialtyId: string, query: string): DoctorCard[] {
  const q = searchText(query);
  return cards.filter((c) => {
    if (specialtyId !== 'all' && c.doctor.specialty_id !== specialtyId) return false;
    if (!q) return true;
    return searchText(c.profile.full_name).includes(q) || searchText(c.specialty?.name ?? '').includes(q);
  });
}

export type PatientTab = 'all' | Extract<AppointmentStatus, 'pending' | 'confirmed' | 'completed' | 'cancelled'>;
export const PATIENT_TABS: PatientTab[] = ['all', 'pending', 'confirmed', 'completed', 'cancelled'];

export function countByTab(items: readonly AppointmentView[]): Record<PatientTab, number> {
  const counts = { all: items.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
  for (const v of items) {
    const s = v.appointment.status;
    if (s in counts && s !== ('all' as string)) counts[s as Exclude<PatientTab, 'all'>]++;
  }
  return counts;
}

export function filterByTab(items: readonly AppointmentView[], tab: PatientTab): AppointmentView[] {
  return tab === 'all' ? [...items] : items.filter((v) => v.appointment.status === tab);
}

/** Active and not over: the slot has not ended, or the patient is at the clinic waiting past it. */
const isOpen = (v: AppointmentView, now: Date) =>
  isActive(v.appointment.status) &&
  (slotInstant(v.slot, true) > now.getTime() || (!!v.appointment.checked_in_at && v.slot.slot_date === clinicDate(now)));

/** Doctors a patient may switch to when their own is absent: same specialty, their own doctor first. */
export const reschedulableDoctors = (cards: readonly DoctorCard[], current: DoctorCard): DoctorCard[] => [
  current,
  ...cards.filter((c) => c.doctor.id !== current.doctor.id && c.doctor.specialty_id === current.doctor.specialty_id),
];

/** Soonest active (pending/confirmed) appointment that is not over. */
export function nextAppointment(items: readonly AppointmentView[], now: Date = new Date()): AppointmentView | null {
  return (
    items
      .filter((v) => isOpen(v, now))
      .sort((a, b) => slotInstant(a.slot) - slotInstant(b.slot))[0] ?? null
  );
}

/** "Sắp tới" = active and not over (soonest first); "Đã qua" = everything else (latest first). */
export function splitAppointments(items: readonly AppointmentView[], now: Date = new Date()) {
  const upcoming: AppointmentView[] = [];
  const past: AppointmentView[] = [];
  for (const v of items) {
    (isOpen(v, now) ? upcoming : past).push(v);
  }
  upcoming.sort((a, b) => slotInstant(a.slot) - slotInstant(b.slot));
  past.sort((a, b) => slotInstant(b.slot) - slotInstant(a.slot));
  return { upcoming, past };
}

export type DaySession = 'morning' | 'afternoon' | 'evening';

/** Bookable slots of one day grouped by session (booked/past ones are left out to keep the choice simple). */
export function freeSlotsBySession(slots: readonly TimeSlot[], now: Date = new Date()) {
  const groups: Record<DaySession, TimeSlot[]> = { morning: [], afternoon: [], evening: [] };
  for (const s of slots) {
    if (!isSlotBookable(s, now)) continue;
    const hour = Number(s.start_time.slice(0, 2));
    groups[hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'].push(s);
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.start_time.localeCompare(b.start_time));
  return groups;
}
