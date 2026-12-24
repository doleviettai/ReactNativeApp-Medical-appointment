/**
 * Report/KPI helpers (web: lib/analytics.ts). Work on joined `AppointmentView`s so revenue can use
 * each doctor's fee. "Doanh thu ước tính" = consultation fee × completed visits.
 */
import { addDays } from '../utils/format';
import type { AppointmentStatus, AppointmentView, TimeSlot } from './types';

export const STATUSES: readonly AppointmentStatus[] = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];

export type StatusCounts = Record<AppointmentStatus, number>;

export function statusCounts(views: readonly AppointmentView[]): StatusCounts {
  const counts: StatusCounts = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
  for (const v of views) counts[v.appointment.status]++;
  return counts;
}

/** Safe ratio in [0, 1]. */
export const rate = (part: number, total: number) => (total > 0 ? part / total : 0);

/** Percentage change, e.g. 12 → 15 = 25. Returns 0 when both are 0, 100 when growing from 0. */
export function pctChange(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : 100;
  return ((current - previous) / previous) * 100;
}

export const revenue = (views: readonly AppointmentView[]) =>
  views.reduce((sum, v) => sum + (v.appointment.status === 'completed' ? v.doctor.doctor.consultation_fee : 0), 0);

/** Slot date within [from, to] (inclusive, `YYYY-MM-DD`). Empty bounds are open. */
export const inRange = (v: AppointmentView, from: string, to: string) =>
  (!from || v.slot.slot_date >= from) && (!to || v.slot.slot_date <= to);

export interface DayBucket {
  date: string;
  total: number;
  completed: number;
  cancelled: number;
  no_show: number;
  pending: number;
}

/** One bucket per day in [from, to] (empty days included). */
export function byDay(views: readonly AppointmentView[], from: string, to: string): DayBucket[] {
  const buckets = new Map<string, DayBucket>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    buckets.set(d, { date: d, total: 0, completed: 0, cancelled: 0, no_show: 0, pending: 0 });
    if (buckets.size > 400) break;
  }
  for (const v of views) {
    const b = buckets.get(v.slot.slot_date);
    if (!b) continue;
    b.total++;
    if (v.appointment.status === 'completed') b.completed++;
    if (v.appointment.status === 'cancelled') b.cancelled++;
    if (v.appointment.status === 'no_show') b.no_show++;
    if (v.appointment.status === 'pending') b.pending++;
  }
  return [...buckets.values()];
}

/** Booked share of slots in [from, to]. */
export function fillRate(slots: readonly TimeSlot[], from: string, to: string) {
  const inside = slots.filter((s) => s.slot_date >= from && s.slot_date <= to);
  const booked = inside.filter((s) => s.is_booked).length;
  return { booked, total: inside.length, rate: rate(booked, inside.length) };
}

/** Average exam length in minutes from started_at → completed_at, and how many visits had both. */
export function averageDuration(views: readonly AppointmentView[]) {
  const minutes = views
    .map((v) => v.appointment)
    .filter((a) => a.status === 'completed' && a.started_at && a.completed_at)
    .map((a) => (Date.parse(a.completed_at!) - Date.parse(a.started_at!)) / 60_000)
    .filter((m) => Number.isFinite(m) && m >= 0);
  return { average: minutes.length ? minutes.reduce((s, m) => s + m, 0) / minutes.length : null, samples: minutes.length };
}
