/**
 * Pure TypeScript No-Show Analytics, Revenue Accounting & Patient Risk Engine (R5).
 *
 * Strict accounting & statistical invariants:
 * - Future appointments (not yet started & not terminal) are EXCLUDED from the no-show denominator.
 * - Actual collected revenue ONLY counts `paid` payments (never `pending` or `failed`), deduplicated by payment id.
 * - Refunded amounts are tracked separately and subtracted for net revenue.
 * - Valid cancellations (e.g. doctor absence) are excused when `policy.excuse_valid_cancellations` is true.
 */
import { addDays, clinicDate } from '../utils/format';
import { slotInstant } from './appointment-rules';
import { feeOf } from './payment-rules';
import type {
  AppointmentView,
  Branch,
  NoShowPolicy,
  PatientRiskFlag,
  Payment,
  Profile,
} from './types';

export type AnalyticsDatePreset =
  | 'today'
  | 'last7'
  | 'last30'
  | 'this_month'
  | 'last_month'
  | 'custom';

export interface AnalyticsFilter {
  preset: AnalyticsDatePreset;
  from?: string;
  to?: string;
  branchId?: string;
  doctorId?: string;
  specialtyId?: string;
}

export function resolveDateRange(
  preset: AnalyticsDatePreset,
  customFrom?: string,
  customTo?: string,
  now: Date = new Date(),
): [string, string] {
  const today = clinicDate(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));

  switch (preset) {
    case 'today':
      return [today, today];
    case 'last7':
      return [addDays(today, -6), today];
    case 'last30':
      return [addDays(today, -29), today];
    case 'this_month': {
      const start = `${year}-${String(month).padStart(2, '0')}-01`;
      return [start, today];
    }
    case 'last_month': {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonth = month === 1 ? 12 : month - 1;
      const start = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`;
      const lastDayDate = new Date(Date.UTC(year, month - 1, 0));
      const end = lastDayDate.toISOString().slice(0, 10);
      return [start, end];
    }
    case 'custom':
      return [customFrom || addDays(today, -29), customTo || today];
  }
}

/**
 * Determines if an appointment belongs in the statistical denominator for no-show / attendance / cancel rates.
 * Excludes future non-terminal appointments (`pending` / `confirmed` whose slot has not started yet).
 */
export function isEligibleForNoShowDenominator(view: AppointmentView, now: Date = new Date()): boolean {
  const s = view.appointment.status;
  if (s === 'completed' || s === 'cancelled' || s === 'no_show') return true;
  return slotInstant(view.slot, false) <= now.getTime();
}

export interface RevenueBreakdown {
  expectedRevenue: number;
  actualRevenue: number;
  refundedAmount: number;
  netRevenue: number;
  pendingPaymentCount: number;
  failedPaymentCount: number;
}

export interface AnalyticsBucket {
  key: string;
  label: string;
  eligible: number;
  noShow: number;
  cancelled: number;
  completed: number;
  noShowRate: number;
}

export interface NoShowAnalyticsResult {
  from: string;
  to: string;
  totalAppointments: number;
  eligibleAppointments: number;
  futureExcludedCount: number;
  completedCount: number;
  cancelledCount: number;
  noShowCount: number;
  noShowRate: number;
  cancelledRate: number;
  attendanceRate: number;
  revenue: RevenueBreakdown;
  byDay: AnalyticsBucket[];
  byTimeSlot: AnalyticsBucket[];
  byBranch: AnalyticsBucket[];
  byDoctor: AnalyticsBucket[];
  cancelReasons: { reason: string; count: number }[];
  noShowItems: AppointmentView[];
}

export function computeNoShowAnalytics(input: {
  appointments: readonly AppointmentView[];
  payments: readonly Payment[];
  branches: readonly Branch[];
  filter: AnalyticsFilter;
  now?: Date;
}): NoShowAnalyticsResult {
  const now = input.now ?? new Date();
  const [from, to] = resolveDateRange(input.filter.preset, input.filter.from, input.filter.to, now);

  const filtered = input.appointments.filter((v) => {
    if (v.slot.slot_date < from || v.slot.slot_date > to) return false;
    if (input.filter.branchId) {
      const bId = v.appointment.branch_id ?? v.doctor.doctor.branch_id ?? 'b1';
      if (bId !== input.filter.branchId) return false;
    }
    if (input.filter.doctorId && v.doctor.doctor.id !== input.filter.doctorId) return false;
    if (input.filter.specialtyId && v.doctor.doctor.specialty_id !== input.filter.specialtyId) return false;
    return true;
  });

  const eligible = filtered.filter((v) => isEligibleForNoShowDenominator(v, now));
  const futureExcludedCount = filtered.length - eligible.length;

  const completedCount = eligible.filter((v) => v.appointment.status === 'completed').length;
  const cancelledCount = eligible.filter((v) => v.appointment.status === 'cancelled').length;
  const noShowCount = eligible.filter((v) => v.appointment.status === 'no_show').length;
  const denom = eligible.length;

  const safeRate = (n: number, d: number) => (d > 0 ? n / d : 0);

  // Revenue accounting:
  // - Expected revenue = the fee locked at booking for all non-cancelled appointments in range
  // - Actual collected = ONLY `paid` payments (deduplicated by payment.id), never `pending` or `failed`
  // - Refunded = sum of `refunded_amount` across unique payments
  const filteredApptIds = new Set(filtered.map((v) => v.appointment.id));
  const expectedRevenue = filtered.reduce(
    (sum, v) => sum + (v.appointment.status === 'cancelled' ? 0 : feeOf(v)),
    0,
  );

  const seenPaymentIds = new Set<string>();
  const seenIdempotencyKeys = new Set<string>();
  let actualRevenue = 0;
  let refundedAmount = 0;
  let netRevenue = 0;
  let pendingPaymentCount = 0;
  let failedPaymentCount = 0;

  for (const p of input.payments) {
    if (!filteredApptIds.has(p.appointment_id)) continue;
    if (seenPaymentIds.has(p.id)) continue;
    if (p.idempotency_key && seenIdempotencyKeys.has(p.idempotency_key)) continue;
    seenPaymentIds.add(p.id);
    if (p.idempotency_key) seenIdempotencyKeys.add(p.idempotency_key);

    if (p.status === 'paid') {
      const partialRefund = Math.min(p.amount, Math.max(0, p.refunded_amount || 0));
      actualRevenue += p.amount;
      refundedAmount += partialRefund;
      netRevenue += Math.max(0, p.amount - partialRefund);
    } else if (p.status === 'refunded') {
      const refunded = Math.min(p.amount, Math.max(0, p.refunded_amount || p.amount));
      refundedAmount += refunded;
      netRevenue += Math.max(0, p.amount - refunded);
    } else if (p.status === 'pending') {
      pendingPaymentCount++;
    } else if (p.status === 'failed') {
      failedPaymentCount++;
    }
  }

  const branchNameById = new Map(input.branches.map((b) => [b.id, b.name]));

  const groupBuckets = (
    items: readonly AppointmentView[],
    keyFn: (v: AppointmentView) => [string, string],
  ): AnalyticsBucket[] => {
    const map = new Map<string, AnalyticsBucket>();
    for (const v of items) {
      const [key, label] = keyFn(v);
      let b = map.get(key);
      if (!b) {
        b = { key, label, eligible: 0, noShow: 0, cancelled: 0, completed: 0, noShowRate: 0 };
        map.set(key, b);
      }
      b.eligible++;
      if (v.appointment.status === 'no_show') b.noShow++;
      if (v.appointment.status === 'cancelled') b.cancelled++;
      if (v.appointment.status === 'completed') b.completed++;
    }
    return [...map.values()].map((b) => ({ ...b, noShowRate: safeRate(b.noShow, b.eligible) }));
  };

  const byDay = groupBuckets(eligible, (v) => [v.slot.slot_date, v.slot.slot_date]).sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const byTimeSlot = groupBuckets(eligible, (v) => {
    const hhmm = v.slot.start_time.slice(0, 5);
    return [hhmm, hhmm];
  }).sort((a, b) => a.key.localeCompare(b.key));
  const byBranch = groupBuckets(eligible, (v) => {
    const id = v.appointment.branch_id ?? v.doctor.doctor.branch_id ?? 'b1';
    return [id, branchNameById.get(id) ?? id];
  }).sort((a, b) => b.noShow - a.noShow);
  const byDoctor = groupBuckets(eligible, (v) => [v.doctor.doctor.id, v.doctor.profile.full_name]).sort(
    (a, b) => b.noShow - a.noShow,
  );

  const reasonMap = new Map<string, number>();
  for (const v of eligible) {
    if (v.appointment.status !== 'cancelled') continue;
    const r = v.appointment.cancel_reason.trim() || '(Không ghi lý do)';
    reasonMap.set(r, (reasonMap.get(r) ?? 0) + 1);
  }
  const cancelReasons = [...reasonMap.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const noShowItems = eligible
    .filter((v) => v.appointment.status === 'no_show')
    .sort((a, b) => b.slot.slot_date.localeCompare(a.slot.slot_date));

  return {
    from,
    to,
    totalAppointments: filtered.length,
    eligibleAppointments: denom,
    futureExcludedCount,
    completedCount,
    cancelledCount,
    noShowCount,
    noShowRate: safeRate(noShowCount, denom),
    cancelledRate: safeRate(cancelledCount, denom),
    attendanceRate: safeRate(completedCount, denom),
    revenue: {
      expectedRevenue,
      actualRevenue,
      refundedAmount,
      netRevenue,
      pendingPaymentCount,
      failedPaymentCount,
    },
    byDay,
    byTimeSlot,
    byBranch,
    byDoctor,
    cancelReasons,
    noShowItems,
  };
}

export interface PatientRiskProfile {
  patient: Profile;
  totalBooked: number;
  noShowCount: number;
  cancelledCount: number;
  excusedCancelCount: number;
  noShowRate: number;
  lastNoShowAt: string | null;
  exceedsThreshold: boolean;
  isFlagged: boolean;
  flagReason: string;
}

const VALID_CANCEL_KEYWORDS = ['bác sĩ', 'phòng khám', 'công tác', 'nghỉ đột xuất'];

/** Evaluates patient no-show history against the configurable clinic policy. */
export function evaluatePatientNoShowRisks(input: {
  profiles: readonly Profile[];
  appointments: readonly AppointmentView[];
  policy: NoShowPolicy;
  flags: readonly PatientRiskFlag[];
  now?: Date;
}): PatientRiskProfile[] {
  const now = input.now ?? new Date();
  const flagByPatient = new Map(input.flags.map((f) => [f.patient_id, f]));
  const patients = input.profiles.filter((p) => p.role === 'patient');

  const results: PatientRiskProfile[] = [];
  for (const patient of patients) {
    const appts = input.appointments.filter((v) => v.appointment.patient_id === patient.id);
    if (appts.length === 0) continue;

    const eligible = appts.filter((v) => isEligibleForNoShowDenominator(v, now));
    const noShows = eligible.filter((v) => v.appointment.status === 'no_show');
    const cancels = eligible.filter((v) => v.appointment.status === 'cancelled');

    const excusedCancelCount = input.policy.excuse_valid_cancellations
      ? cancels.filter((v) => {
          const reason = v.appointment.cancel_reason.toLowerCase();
          return VALID_CANCEL_KEYWORDS.some((kw) => reason.includes(kw));
        }).length
      : 0;

    const effectiveDenom = Math.max(0, eligible.length - excusedCancelCount);
    const noShowRate = effectiveDenom > 0 ? noShows.length / effectiveDenom : 0;
    const lastNoShow = noShows
      .map((v) => v.slot.slot_date)
      .sort()
      .slice(-1)[0] ?? null;

    const exceedsThreshold =
      noShows.length >= input.policy.no_show_threshold_count ||
      (effectiveDenom >= 2 && noShowRate >= input.policy.no_show_threshold_rate);

    const flag = flagByPatient.get(patient.id);
    results.push({
      patient,
      totalBooked: appts.length,
      noShowCount: noShows.length,
      cancelledCount: cancels.length,
      excusedCancelCount,
      noShowRate,
      lastNoShowAt: lastNoShow,
      exceedsThreshold,
      isFlagged: !!flag?.require_deposit,
      flagReason: flag?.reason ?? '',
    });
  }

  return results.sort((a, b) => b.noShowCount - a.noShowCount || b.noShowRate - a.noShowRate);
}

/** Exports the filtered No-Show Analytics report as an RFC-4180 CSV string. */
export function exportNoShowReportCsv(report: NoShowAnalyticsResult): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const lines: string[] = [
    ['Bao cao No-Show & Doanh thu', `${report.from} -> ${report.to}`].map(esc).join(','),
    ['Tong lich', 'Du dieu kien', 'Hoan thanh', 'Huy', 'No-show', 'Ty le No-show (%)', 'Doanh thu du kien', 'Thuc thu', 'Hoan tien', 'Doanh thu thuan']
      .map(esc)
      .join(','),
    [
      report.totalAppointments,
      report.eligibleAppointments,
      report.completedCount,
      report.cancelledCount,
      report.noShowCount,
      (report.noShowRate * 100).toFixed(1),
      report.revenue.expectedRevenue,
      report.revenue.actualRevenue,
      report.revenue.refundedAmount,
      report.revenue.netRevenue,
    ]
      .map(esc)
      .join(','),
    '',
    ['Ma lich', 'Ngay kham', 'Gio', 'Benh nhan', 'Bac si', 'Chuyen khoa'].map(esc).join(','),
    ...report.noShowItems.map((v) =>
      [
        v.appointment.id,
        v.slot.slot_date,
        v.slot.start_time.slice(0, 5),
        v.patient.full_name,
        v.doctor.profile.full_name,
        v.doctor.specialty?.name ?? '',
      ]
        .map(esc)
        .join(','),
    ),
  ];
  return lines.join('\n');
}
