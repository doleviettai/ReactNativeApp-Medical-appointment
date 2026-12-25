"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getNoShowAnalyticsReport = getNoShowAnalyticsReport;
exports.getNoShowRiskDashboard = getNoShowRiskDashboard;
exports.adminUpdateNoShowPolicy = adminUpdateNoShowPolicy;
exports.adminSetPatientDepositFlag = adminSetPatientDepositFlag;
/**
 * Server-side aggregate repository for No-Show Analytics & Patient Risk Management (R5: pure TS).
 * Strictly enforces Admin authorization on every operation.
 */
const no_show_analytics_1 = require("../domain/no-show-analytics");
const errors_1 = require("../errors");
const store_1 = require("./store");
async function getNoShowAnalyticsReport(adminId, filter, options = {}) {
    await (0, store_1.delay)(150);
    (0, store_1.requireAdmin)(adminId);
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(50, Math.max(5, options.pageSize ?? 10));
    const allViews = (0, store_1.views)(store_1.db.appointments);
    const analytics = (0, no_show_analytics_1.computeNoShowAnalytics)({
        appointments: allViews,
        payments: store_1.db.payments,
        branches: store_1.db.branches,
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
async function getNoShowRiskDashboard(adminId, now = new Date()) {
    await (0, store_1.delay)(120);
    (0, store_1.requireAdmin)(adminId);
    const risks = (0, no_show_analytics_1.evaluatePatientNoShowRisks)({
        profiles: store_1.db.profiles,
        appointments: (0, store_1.views)(store_1.db.appointments),
        policy: store_1.db.noShowPolicy,
        flags: store_1.db.patientRiskFlags,
        now,
    });
    return {
        policy: { ...store_1.db.noShowPolicy },
        risks,
        history: store_1.db.patientRiskFlagHistory.map((h) => ({ ...h })),
    };
}
async function adminUpdateNoShowPolicy(adminId, patch) {
    await (0, store_1.delay)(200);
    (0, store_1.requireAdmin)(adminId);
    if (patch.no_show_threshold_count !== undefined &&
        (!Number.isFinite(patch.no_show_threshold_count) || patch.no_show_threshold_count < 1)) {
        throw new errors_1.AppError('VALIDATION');
    }
    if (patch.no_show_threshold_rate !== undefined &&
        (!Number.isFinite(patch.no_show_threshold_rate) ||
            patch.no_show_threshold_rate < 0 ||
            patch.no_show_threshold_rate > 1)) {
        throw new errors_1.AppError('VALIDATION');
    }
    if (patch.deposit_amount_vnd !== undefined &&
        (!Number.isFinite(patch.deposit_amount_vnd) || patch.deposit_amount_vnd < 0)) {
        throw new errors_1.AppError('VALIDATION');
    }
    if (patch.deposit_percent !== undefined &&
        (!Number.isFinite(patch.deposit_percent) || patch.deposit_percent < 0 || patch.deposit_percent > 100)) {
        throw new errors_1.AppError('VALIDATION');
    }
    const before = { ...store_1.db.noShowPolicy };
    Object.assign(store_1.db.noShowPolicy, patch, {
        updated_by: adminId,
        updated_at: (0, store_1.nowIso)(),
    });
    (0, store_1.writeAuditLog)({
        actorId: adminId,
        actorRole: 'admin',
        action: 'update_no_show_policy',
        entityType: 'no_show_policy',
        entityId: store_1.db.noShowPolicy.id,
        beforeData: before,
        afterData: { ...store_1.db.noShowPolicy },
    });
    (0, store_1.emitChange)();
    return { ...store_1.db.noShowPolicy };
}
/**
 * Flags or unflags a patient for mandatory deposit on future bookings.
 * - Never locks/bans the patient account.
 * - Requires an explicit reason and records full audit + flag history.
 * - Sends a clear notification explaining the policy change to the patient.
 */
async function adminSetPatientDepositFlag(adminId, patientId, requireDeposit, reason) {
    await (0, store_1.delay)(200);
    (0, store_1.requireAdmin)(adminId);
    const trimmedReason = reason.trim();
    if (!trimmedReason)
        throw new errors_1.AppError('REASON_REQUIRED');
    const patient = store_1.db.profiles.find((p) => p.id === patientId && p.role === 'patient');
    if (!patient)
        throw new errors_1.AppError('NOT_FOUND');
    const ts = (0, store_1.nowIso)();
    const existing = store_1.db.patientRiskFlags.find((f) => f.patient_id === patientId);
    const before = existing ? { ...existing } : null;
    if (existing) {
        existing.require_deposit = requireDeposit;
        existing.reason = trimmedReason;
        existing.flagged_by = adminId;
        existing.updated_at = ts;
    }
    else {
        store_1.db.patientRiskFlags.push({
            patient_id: patientId,
            require_deposit: requireDeposit,
            reason: trimmedReason,
            flagged_by: adminId,
            flagged_at: ts,
            updated_at: ts,
        });
    }
    store_1.db.patientRiskFlagHistory.unshift({
        id: 'rfh-' + (0, store_1.uid)(),
        patient_id: patientId,
        action: requireDeposit ? 'flagged' : 'unflagged',
        reason: trimmedReason,
        actor_id: adminId,
        created_at: ts,
    });
    (0, store_1.writeAuditLog)({
        actorId: adminId,
        actorRole: 'admin',
        action: requireDeposit ? 'flag_patient_no_show' : 'unflag_patient_no_show',
        entityType: 'patient_risk_flag',
        entityId: patientId,
        beforeData: before,
        afterData: { patient_id: patientId, require_deposit: requireDeposit, reason: trimmedReason },
        reason: trimmedReason,
    });
    (0, store_1.enqueueNotification)({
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
    (0, store_1.emitChange)();
}
