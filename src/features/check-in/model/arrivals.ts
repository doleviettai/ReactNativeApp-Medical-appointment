/** Pure selectors for the reception screen. */
import { awaitingResults, callNumbers, sortQueue } from '@/core/domain/queue-rules';
import type { AppointmentView } from '@/core/domain/types';
import { searchText } from '@/core/utils/format';

export interface QueueRow {
  view: AppointmentView;
  /** Call number inside the doctor's queue; null while being examined or waiting for results. */
  turn: number | null;
}

export function filterArrivals(views: readonly AppointmentView[], query: string): AppointmentView[] {
  const q = searchText(query);
  return views.filter((v) => !q || searchText(`${v.patient.full_name} ${v.patient.phone} #${v.appointment.id}`).includes(q));
}

/** Every doctor's queue one after the other: being examined, waiting in call order, waiting for results. */
export function queueRows(present: readonly AppointmentView[], now: Date = new Date()): QueueRow[] {
  const byDoctor = new Map<string, AppointmentView[]>();
  for (const v of present) byDoctor.set(v.doctor.doctor.id, [...(byDoctor.get(v.doctor.doctor.id) ?? []), v]);
  return [...byDoctor.values()]
    .sort((a, b) => a[0].doctor.profile.full_name.localeCompare(b[0].doctor.profile.full_name, 'vi'))
    .flatMap((list) => {
      const turns = callNumbers(list, now);
      return [...sortQueue(list, now), ...awaitingResults(list, now)].map((view) => ({
        view,
        turn: turns.get(view.appointment.id) ?? null,
      }));
    });
}
