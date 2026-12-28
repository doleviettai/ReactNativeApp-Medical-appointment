/**
 * Server-side aggregate repository for No-Show Analytics & Patient Risk Management (R5: pure TS).
 * Strictly enforces Admin authorization on every operation.
 */
import {
  computeNoShowAnalytics,
  evaluatePatientNoShowRisks,
  type AnalyticsFilter,
  type NoShowAnalyticsResult,
  type PatientRiskProfile,
} from '../domain/no-show-analytics';
import type {
  AppointmentView,
  NoShowPolicy,
  PatientRiskFlagHistory,
} from '../domain/types';
import { AppError } from '../errors';
import { isRemote, rpcWrite, sync } from './remote';
import {
  db,
  delay,
  emitChange,
  enqueueNotification,
  nowIso,
  requireAdmin,
  uid,
  views,
  writeAuditLog,
} from './store';

export interface PaginatedNoShowReport {
  analytics: NoShowAnalyticsResult;
  page: number;
  pageSize: number;
  totalNoShowItems: number;
  pageItems: AppointmentView[];
}

export async function getNoShowAnalyticsReport(
  adminId: string,
  filter: AnalyticsFilter,
  options: { page?: number; pageSize?: number; now?: Date } = {},
): Promise<PaginatedNoShowReport> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'payments', 'branches'], 150);
  requireAdmin(adminId);

  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(50, Math.max(5, options.pageSize ?? 10));

  const allViews = views(db.appointments);
  const analytics = computeNoShowAnalytics({
    appointments: allViews,
    payments: db.payments,
    branches: db.branches,
    filter,
    now: options.now,
  });

  const start = (page - 1) * pageSize;
  const pageItems = analytics.noShowItems.slice(start, start + pageSize);

  return {
    analytics,
    page,
    pageSize,
    totalNoShowItems: analytics.noShowItems.length,
    pageItems,
  };
}

export async function getNoShowRiskDashboard(
  adminId: string,
  now: Date = new Date(),
): Promise<{
  policy: NoShowPolicy;
  risks: PatientRiskProfile[];
  history: PatientRiskFlagHistory[];
}> {
  await sync(['profiles', 'specialties', 'doctors', 'appointments', 'policy', 'flags'], 120);
  requireAdmin(adminId);

  const risks = evaluatePatientNoShowRisks({
    profiles: db.profiles,
    appointments: views(db.appointments),
    policy: db.noShowPolicy,
    flags: db.patientRiskFlags,
    now,
  });

  return {
    policy: { ...db.noShowPolicy },
    risks,
    history: db.patientRiskFlagHistory.map((h) => ({ ...h })),
  };
}

export async function adminUpdateNoShowPolicy(
  adminId: string,
  patch: Partial<
    Pick<
      NoShowPolicy,
      | 'enabled'
      | 'no_show_threshold_count'
      | 'no_show_threshold_rate'
      | 'deposit_amount_vnd'
      | 'deposit_percent'
      | 'excuse_valid_cancellations'
    >
  >,
): Promise<NoShowPolicy> {
  if (isRemote()) return rpcWrite('app_admin_update_no_show_policy', { p_patch: patch });
  await delay(200);
  requireAdmin(adminId);

  if (
    patch.no_show_threshold_count !== undefined &&
    (!Number.isFinite(patch.no_show_threshold_count) || patch.no_show_threshold_count < 1)
  ) {
    throw new AppError('VALIDATION');
  }
  if (
    patch.no_show_threshold_rate !== undefined &&
    (!Number.isFinite(patch.no_show_threshold_rate) ||
      patch.no_show_threshold_rate < 0 ||
      patch.no_show_threshold_rate > 1)
  ) {
    throw new AppError('VALIDATION');
  }
  if (
    patch.deposit_amount_vnd !== undefined &&
    (!Number.isFinite(patch.deposit_amount_vnd) || patch.deposit_amount_vnd < 0)
  ) {
    throw new AppError('VALIDATION');
  }
  if (
    patch.deposit_percent !== undefined &&
    (!Number.isFinite(patch.deposit_percent) || patch.deposit_percent < 0 || patch.deposit_percent > 100)
  ) {
    throw new AppError('VALIDATION');
  }

  const before = { ...db.noShowPolicy };
  Object.assign(db.noShowPolicy, patch, {
    updated_by: adminId,
    updated_at: nowIso(),
  });

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_no_show_policy',
    entityType: 'no_show_policy',
    entityId: db.noShowPolicy.id,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...db.noShowPolicy } as unknown as Record<string, unknown>,
  });

  emitChange();
  return { ...db.noShowPolicy };
}

/**
 * Flags or unflags a patient for mandatory deposit on future bookings.
 * - Never locks/bans the patient account.
 * - Requires an explicit reason and records full audit + flag history.
 * - Sends a clear notification explaining the policy change to the patient.
 */
export async function adminSetPatientDepositFlag(
  adminId: string,
  patientId: string,
  requireDeposit: boolean,
  reason: string,
): Promise<void> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) throw new AppError('REASON_REQUIRED');

  if (isRemote()) {
    return rpcWrite('app_admin_set_deposit_flag', { p_patient_id: patientId, p_require: requireDeposit, p_reason: trimmedReason });
  }
  await delay(200);
  requireAdmin(adminId);

  const patient = db.profiles.find((p) => p.id === patientId && p.role === 'patient');
  if (!patient) throw new AppError('NOT_FOUND');

  const ts = nowIso();
  const existing = db.patientRiskFlags.find((f) => f.patient_id === patientId);
  if (existing && existing.require_deposit === requireDeposit) {
    return;
  }
  const before = existing ? { ...existing } : null;

  if (existing) {
    existing.require_deposit = requireDeposit;
    existing.reason = trimmedReason;
    existing.flagged_by = adminId;
    existing.updated_at = ts;
  } else {
    db.patientRiskFlags.push({
      patient_id: patientId,
      require_deposit: requireDeposit,
      reason: trimmedReason,
      flagged_by: adminId,
      flagged_at: ts,
      updated_at: ts,
    });
  }

  db.patientRiskFlagHistory.unshift({
    id: 'rfh-' + uid(),
    patient_id: patientId,
    action: requireDeposit ? 'flagged' : 'unflagged',
    reason: trimmedReason,
    actor_id: adminId,
    created_at: ts,
  });

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: requireDeposit ? 'flag_patient_no_show' : 'unflag_patient_no_show',
    entityType: 'patient_risk_flag',
    entityId: patientId,
    beforeData: before as unknown as Record<string, unknown> | null,
    afterData: { patient_id: patientId, require_deposit: requireDeposit, reason: trimmedReason },
    reason: trimmedReason,
  });

  enqueueNotification({
    userId: patientId,
    channel: 'in_app',
    category: 'no_show_policy',
    title: requireDeposit
      ? 'Thông báo áp dụng chính sách đặt cọc khi đặt lịch'
      : 'Đã gỡ yêu cầu đặt cọc bắt buộc',
    body: requireDeposit
      ? `Tài khoản của bạn cần đặt cọc cho các lần đặt lịch tiếp theo. Lý do: ${trimmedReason}.`
      : `Yêu cầu đặt cọc bắt buộc cho tài khoản của bạn đã được gỡ bỏ. Ghi chú: ${trimmedReason}.`,
    deepLink: '/client/booking',
    dedupeKey: `risk-flag-${patientId}-${requireDeposit ? 'on' : 'off'}-${ts.slice(0, 16)}`,
  });

  emitChange();
}
