"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Comprehensive Unit & Integration Test Suite for all 5 Advanced Features + Regression.
 * Run with: node --test tests/advanced-features.test.ts
 */
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const admin_repository_1 = require("../src/core/data/admin-repository");
const absence_repository_1 = require("../src/core/data/absence-repository");
const analytics_repository_1 = require("../src/core/data/analytics-repository");
const branch_repository_1 = require("../src/core/data/branch-repository");
const clinic_repository_1 = require("../src/core/data/clinic-repository");
const medication_repository_1 = require("../src/core/data/medication-repository");
const offline_repository_1 = require("../src/core/data/offline-repository");
const store_1 = require("../src/core/data/store");
const appointment_rules_1 = require("../src/core/domain/appointment-rules");
const slot_rules_1 = require("../src/core/domain/slot-rules");
const geo_rules_1 = require("../src/core/domain/geo-rules");
const medication_rules_1 = require("../src/core/domain/medication-rules");
const navigation_rules_1 = require("../src/core/domain/navigation-rules");
const no_show_analytics_1 = require("../src/core/domain/no-show-analytics");
const errors_1 = require("../src/core/errors");
const sync_engine_1 = require("../src/core/offline/sync-engine");
const storage_1 = require("../src/core/storage/storage");
const format_1 = require("../src/core/utils/format");
(0, node_test_1.beforeEach)(() => {
    (0, store_1.resetDb)();
});
// ============================================================================
// FEATURE 1: OFFLINE-FIRST & BACKGROUND SYNC
// ============================================================================
(0, node_test_1.describe)('Feature 1: Offline-First & Background Sync', () => {
    (0, node_test_1.it)('fetches patient & doctor offline bundles and isolates cache across accounts on logout', async () => {
        const storage = new storage_1.MemoryStorage();
        const sync = new sync_engine_1.OfflineSyncManager(storage);
        const pBundle = await (0, offline_repository_1.fetchPatientOfflineBundle)('u-p1');
        strict_1.default.ok(pBundle.upcomingAppointments.length > 0);
        strict_1.default.ok(pBundle.branches.length >= 3);
        strict_1.default.ok(pBundle.latestPrescriptions.length > 0);
        strict_1.default.ok(pBundle.emergencyContacts.length >= 3);
        await sync.savePatientBundle(pBundle);
        strict_1.default.ok(await sync.getPatientBundle('u-p1'));
        // Different account cannot read u-p1 cache
        strict_1.default.equal(await sync.getPatientBundle('u-p2'), null);
        // Logout clears u-p1 cache completely
        await sync.clearUserData('u-p1');
        strict_1.default.equal(await sync.getPatientBundle('u-p1'), null);
        // Doctor offline bundle contains only today's schedule (not arbitrary unrelated records)
        const dBundle = await (0, offline_repository_1.fetchDoctorOfflineBundle)('u-d1');
        strict_1.default.equal(dBundle.doctorId, 'd1');
        strict_1.default.equal(dBundle.todayDate, (0, format_1.clinicDate)());
        strict_1.default.ok(dBundle.todaySlots.every((s) => s.slot_date === dBundle.todayDate));
    });
    (0, node_test_1.it)('validates server-issued QR codes, rejects expired/cancelled QR, and blocks offline self-check-in', () => {
        strict_1.default.throws(() => (0, offline_repository_1.assertOnlineForCheckIn)(false), (e) => e instanceof errors_1.AppError && e.code === 'OFFLINE_NOT_ALLOWED');
        strict_1.default.doesNotThrow(() => (0, offline_repository_1.assertOnlineForCheckIn)(true));
        const activeAppt = store_1.db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed');
        const activeSlot = store_1.db.slots.find((s) => s.id === activeAppt.slot_id);
        strict_1.default.equal((0, sync_engine_1.evaluateCheckinQr)(activeAppt, activeSlot).valid, true);
        // Expired QR is rejected
        const expiredAppt = { ...activeAppt, checkin_qr_expires_at: '2020-01-01T00:00:00.000Z' };
        const expiredRes = (0, sync_engine_1.evaluateCheckinQr)(expiredAppt, activeSlot);
        strict_1.default.equal(expiredRes.valid, false);
        // Cancelled appointment QR is marked invalid
        const cancelledAppt = { ...activeAppt, status: 'cancelled' };
        const cancelledRes = (0, sync_engine_1.evaluateCheckinQr)(cancelledAppt, activeSlot);
        strict_1.default.equal(cancelledRes.valid, false);
    });
    (0, node_test_1.it)('prevents duplicate appointments on retry via idempotency key and applies exponential backoff', async () => {
        const freeSlot = store_1.db.slots.find((s) => s.doctor_id === 'd2' && (0, appointment_rules_1.isSlotBookable)(s));
        const beforeCount = store_1.db.appointments.length;
        const first = await (0, offline_repository_1.bookAppointmentIdempotent)('u-p1', freeSlot.id, 'Khám tổng quát', 'idem-book-1');
        const retry = await (0, offline_repository_1.bookAppointmentIdempotent)('u-p1', freeSlot.id, 'Khám tổng quát', 'idem-book-1');
        strict_1.default.equal(first.appointment.id, retry.appointment.id);
        strict_1.default.equal(store_1.db.appointments.length, beforeCount + 1);
        // Exponential backoff & network vs business error classification
        strict_1.default.equal((0, sync_engine_1.computeBackoffMs)(1), 2000);
        strict_1.default.equal((0, sync_engine_1.computeBackoffMs)(2), 4000);
        strict_1.default.equal((0, sync_engine_1.computeBackoffMs)(3), 8000);
        const sync = new sync_engine_1.OfflineSyncManager(new storage_1.MemoryStorage());
        await sync.enqueue({
            userId: 'u-p1',
            idempotencyKey: 'q-net-1',
            type: 'medication_mark_taken',
            payload: { reminderId: store_1.db.medicationReminders[0].id },
            maxAttempts: 3,
        });
        // Offline attempt → stays pending with next_retry_at
        const netSummary = await sync.processQueue('u-p1', (item) => (0, offline_repository_1.executeSyncQueueItem)(item, false));
        strict_1.default.equal(netSummary.deferred, 1);
        strict_1.default.equal(netSummary.failed, 0);
        // Back online → succeeds
        const onlineSummary = await sync.processQueue('u-p1', (item) => (0, offline_repository_1.executeSyncQueueItem)(item, true), { now: new Date(Date.now() + 60_000) });
        strict_1.default.equal(onlineSummary.synced, 1);
    });
});
// ============================================================================
// FEATURE 2: DOCTOR ABSENCE & BULK RESCHEDULE
// ============================================================================
(0, node_test_1.describe)('Feature 2: Doctor Absence & Bulk Reschedule', () => {
    (0, node_test_1.it)('previews affected categories, locks full/half day slots, protects ongoing/checked-in, and bulk reschedules cleanly', async () => {
        const today = (0, format_1.clinicDate)();
        const preview = await (0, absence_repository_1.previewDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: today,
            session: 'morning',
        });
        // Today d1 has completed (08:00), ongoing (08:30), checked_in (09:00), confirmed (09:30)
        strict_1.default.ok(preview.affected.byCategory.ongoing >= 1);
        strict_1.default.ok(preview.affected.byCategory.checked_in >= 1);
        strict_1.default.ok(preview.affected.protectedCount >= 3);
        strict_1.default.ok(preview.affected.reassignableCount >= 1);
        // Lock morning schedule
        const lockRes = await (0, absence_repository_1.createDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: today,
            session: 'morning',
            reason: 'Hội chẩn khẩn cấp',
        });
        strict_1.default.ok(lockRes.lockedSlotsCount > 0);
        // Locked slot cannot be booked
        const lockedSlot = store_1.db.slots.find((s) => s.absence_id === lockRes.absence.id);
        strict_1.default.equal((0, appointment_rules_1.isSlotBookable)(lockedSlot), false);
        await strict_1.default.rejects(() => (0, clinic_repository_1.bookAppointment)('u-p1', lockedSlot.id, 'Đặt vào giờ nghỉ'), (e) => e instanceof errors_1.AppError && e.code === 'SLOT_LOCKED');
        // Bulk reschedule: reassign confirmed appointment, attempt ongoing (must fail without breaking batch)
        const ongoingAppt = preview.affected.items.find((i) => i.category === 'ongoing').view.appointment;
        const confirmedAppt = preview.affected.items.find((i) => i.reassignable).view.appointment;
        const sub = preview.substitutes[0];
        strict_1.default.ok(sub, 'Expected at least one ranked substitute doctor');
        const batch = await (0, absence_repository_1.executeBulkReschedule)('u-admin', {
            absenceId: lockRes.absence.id,
            reason: 'Chuyển sang bác sĩ thay thế',
            instructions: [
                {
                    appointmentId: confirmedAppt.id,
                    strategy: 'reassign_doctor',
                    targetDoctorId: sub.doctor.doctor.id,
                    targetSlotId: sub.availableSlots[0].id,
                },
                {
                    appointmentId: ongoingAppt.id,
                    strategy: 'reassign_doctor',
                    targetDoctorId: sub.doctor.doctor.id,
                    targetSlotId: sub.availableSlots[1]?.id ?? sub.availableSlots[0].id,
                },
            ],
        }, 
        // Simulate notification failure to prove DB commit is never rolled back
        { notifyFailureHook: () => { throw new Error('Push gateway timeout'); } });
        strict_1.default.equal(batch.total_count, 2);
        strict_1.default.equal(batch.succeeded_count, 1);
        strict_1.default.equal(batch.failed_count, 1);
        strict_1.default.equal(store_1.db.appointments.find((a) => a.id === confirmedAppt.id)?.doctor_id, sub.doctor.doctor.id);
        strict_1.default.equal(store_1.db.appointments.find((a) => a.id === ongoingAppt.id)?.doctor_id, 'd1');
        // Reopen absence unlocks slots
        const reopened = await (0, absence_repository_1.reopenDoctorAbsence)('u-admin', lockRes.absence.id, 'Bác sĩ quay lại');
        strict_1.default.equal(reopened.status, 'reopened');
        strict_1.default.equal(store_1.db.slots.find((s) => s.id === lockedSlot.id)?.is_locked, false);
    });
});
// ============================================================================
// FEATURE 3: BRANCH MAP, GPS & ROUTING
// ============================================================================
(0, node_test_1.describe)('Feature 3: Branch Map, GPS & Routing', () => {
    (0, node_test_1.it)('validates coordinates, calculates distance, handles routing fallback, deep links, and deduplicated travel reminders', async () => {
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(10.7719, 106.6938), true);
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(95, 106.6938), false);
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(null, 106.6938), false);
        // Admin cannot save invalid coordinates
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-admin', {
            name: 'Bad Branch',
            address: '123 Test',
            latitude: 120,
            longitude: 106,
            phone: '0281234',
            emergency_phone: '1900',
            operating_hours: '08:00-17:00',
            contact_email: 'a@b.c',
            is_active: true,
        }), (e) => e instanceof errors_1.AppError && e.code === 'INVALID_COORDINATES');
        const branches = await (0, branch_repository_1.listBranches)({ specialtyId: 's1' });
        strict_1.default.ok(branches.length >= 1);
        const dist = (0, geo_rules_1.haversineDistanceKm)({ latitude: 10.7725, longitude: 106.698 }, { latitude: 10.7719, longitude: 106.6938 });
        strict_1.default.ok(dist > 0 && dist < 2);
        // Fallback when provider URL fails
        const fallback = await (0, branch_repository_1.fetchRouteEstimate)({ latitude: 10.7725, longitude: 106.698 }, { latitude: 10.8505, longitude: 106.7623 }, {
            providerUrl: 'https://fake-router.invalid',
            fetchImpl: async () => {
                throw new Error('Provider down');
            },
        });
        strict_1.default.equal(fallback.source, 'haversine_estimate');
        strict_1.default.equal(fallback.isLiveTraffic, false);
        strict_1.default.equal(fallback.providerError, 'PROVIDER_UNAVAILABLE');
        // Deep links
        const links = (0, geo_rules_1.buildMapDeepLinks)(branches[0]);
        strict_1.default.ok(links?.googleMapsUrl.includes('google.com/maps'));
        strict_1.default.ok(links?.appleMapsUrl.includes('maps.apple.com'));
        strict_1.default.ok(links?.defaultGeoUrl.startsWith('geo:'));
        // Travel reminder plan & deduplication
        const upcomingP1 = store_1.db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed');
        const slotP1 = store_1.db.slots.find((s) => s.id === upcomingP1.slot_id);
        const plan = (0, geo_rules_1.buildTravelReminderPlan)(upcomingP1, slotP1, 20);
        strict_1.default.ok(plan);
        strict_1.default.equal(plan.minutesBeforeAppointment, 45);
        strict_1.default.ok(plan.body.includes('45 phút') && plan.body.includes('20 phút'));
        const firstNotif = await (0, branch_repository_1.scheduleTravelReminder)('u-p1', upcomingP1.id, 20);
        const dupNotif = await (0, branch_repository_1.scheduleTravelReminder)('u-p1', upcomingP1.id, 20);
        strict_1.default.ok(firstNotif);
        strict_1.default.equal(dupNotif, null);
    });
});
// ============================================================================
// FEATURE 4: MEDICATION REMINDER & FOLLOW-UP
// ============================================================================
(0, node_test_1.describe)('Feature 4: Medication Reminder & Follow-up', () => {
    (0, node_test_1.it)('generates multi-day reminders, rejects unspecified schedule, cancels on revision, and books follow-up', async () => {
        const apptD1 = store_1.db.appointments.find((a) => a.doctor_id === 'd1');
        // Rejects prescription when doctor did not specify intake_times
        await strict_1.default.rejects(() => (0, medication_repository_1.doctorCreatePrescription)('u-d1', {
            appointmentId: apptD1.id,
            diagnosis: 'Test',
            instructions: '',
            items: [
                {
                    medication_name: 'Thuốc A',
                    strength: '500mg',
                    dosage: '1 viên',
                    intake_times: [],
                    duration_days: 5,
                    instructions: '',
                },
            ],
        }), (e) => e instanceof errors_1.AppError && e.code === 'PRESCRIPTION_SCHEDULE_INCOMPLETE');
        // Valid 3x/day for 5 days = 15 reminders
        const created = await (0, medication_repository_1.doctorCreatePrescription)('u-d1', {
            appointmentId: apptD1.id,
            diagnosis: 'Tăng huyết áp nhẹ',
            instructions: 'Uống đều đặn',
            items: [
                {
                    medication_name: 'Thuốc A',
                    strength: '500mg',
                    dosage: '1 viên',
                    intake_times: ['08:00', '12:00', '20:00'],
                    duration_days: 5,
                    instructions: 'Sau ăn',
                },
            ],
        });
        strict_1.default.equal(created.reminders.length, 15);
        // Patient ownership check: u-p1 cannot mark another patient's reminder
        if (apptD1.patient_id !== 'u-p1') {
            await strict_1.default.rejects(() => (0, medication_repository_1.patientUpdateReminderStatus)('u-p1', created.reminders[0].id, 'taken'), (e) => e instanceof errors_1.AppError && e.code === 'NOT_FOUND');
        }
        // Revising/cancelling prescription cancels pending reminders
        const cancelled = await (0, medication_repository_1.doctorUpdateOrCancelPrescription)('u-d1', created.prescription.id, 'cancel', undefined, 'Đổi phác đồ');
        strict_1.default.equal(cancelled.cancelledReminders, 15);
        // OS notification batching & timezone change
        const batch = (0, medication_rules_1.batchRemindersForOsSchedule)(created.reminders, new Date('2020-01-01T00:00:00Z'), 10);
        strict_1.default.equal(batch.batch.length, 10);
        strict_1.default.equal(batch.remainingCount, 5);
        strict_1.default.equal(batch.hasMoreBatches, true);
        const tzUpdated = (0, medication_rules_1.applyTimezoneChange)(created.reminders, 'Asia/Tokyo', new Date().toISOString());
        strict_1.default.ok(tzUpdated.every((r) => r.timezone === 'Asia/Tokyo'));
        // Follow-up creation (3-day reminder) & explicit patient booking cancels invite reminder
        const targetDate = (0, format_1.addDays)((0, format_1.clinicDate)(), 4);
        strict_1.default.equal((0, medication_rules_1.computeFollowUpReminderDate)(targetDate), (0, format_1.addDays)(targetDate, -3));
        const fu = await (0, medication_repository_1.doctorCreateFollowUp)('u-d1', {
            appointmentId: store_1.db.appointments.find((a) => a.patient_id === 'u-p1' && a.doctor_id === 'd1').id,
            recommendedDate: targetDate,
            reason: 'Tái khám tim mạch',
        });
        strict_1.default.equal(fu.reminder_date, (0, format_1.addDays)(targetDate, -3));
        const freeSlot = store_1.db.slots.find((s) => s.doctor_id === 'd1' && s.slot_date === targetDate && (0, appointment_rules_1.isSlotBookable)(s));
        const booked = await (0, medication_repository_1.patientBookFollowUp)('u-p1', fu.id, freeSlot.id);
        strict_1.default.equal(booked.followUp.status, 'booked');
        strict_1.default.equal(booked.followUp.booked_appointment_id, booked.appointment.appointment.id);
        strict_1.default.equal(store_1.db.notifications.some((n) => n.dedupe_key === `follow-up-${fu.id}`), false);
        // Patient can list their own meds
        const pMeds = await (0, medication_repository_1.listPatientMedicationsAndFollowUps)('u-p1');
        strict_1.default.ok(pMeds.prescriptions.length > 0);
    });
});
// ============================================================================
// FEATURE 5: NO-SHOW ANALYTICS & RISK MANAGEMENT + REGRESSION
// ============================================================================
(0, node_test_1.describe)('Feature 5: No-Show Analytics, Risk Policy & Regression', () => {
    (0, node_test_1.it)('excludes future appointments from denominator, separates pending/failed payments from actual revenue, and enforces deposit policy only when enabled', async () => {
        // Non-admin is forbidden from viewing analytics
        await strict_1.default.rejects(() => (0, analytics_repository_1.getNoShowAnalyticsReport)('u-p1', { preset: 'last30' }), (e) => e instanceof errors_1.AppError && e.code === 'FORBIDDEN');
        const report = await (0, analytics_repository_1.getNoShowAnalyticsReport)('u-admin', { preset: 'last30' });
        const a = report.analytics;
        strict_1.default.ok(a.eligibleAppointments > 0);
        strict_1.default.equal(a.noShowRate, a.noShowCount / a.eligibleAppointments);
        strict_1.default.equal(a.cancelledRate, a.cancelledCount / a.eligibleAppointments);
        strict_1.default.equal(a.attendanceRate, a.completedCount / a.eligibleAppointments);
        // Verify actualRevenue matches ONLY `paid` payments in range
        const filteredIds = new Set(store_1.db.appointments
            .filter((ap) => {
            const sl = store_1.db.slots.find((s) => s.id === ap.slot_id);
            return sl && sl.slot_date >= a.from && sl.slot_date <= a.to;
        })
            .map((ap) => ap.id));
        const expectedPaidSum = store_1.db.payments
            .filter((p) => filteredIds.has(p.appointment_id) && p.status === 'paid')
            .reduce((s, p) => s + p.amount, 0);
        strict_1.default.equal(a.revenue.actualRevenue, expectedPaidSum);
        // CSV Export
        const csv = (0, no_show_analytics_1.exportNoShowReportCsv)(a);
        strict_1.default.ok(csv.includes('Bao cao No-Show'));
        // Risk policy: flagging u-p1 does NOT block booking while policy.enabled === false
        await (0, analytics_repository_1.adminSetPatientDepositFlag)('u-admin', 'u-p1', true, 'Vắng mặt nhiều lần');
        const slot1 = store_1.db.slots.find((s) => s.doctor_id === 'd2' && (0, appointment_rules_1.isSlotBookable)(s));
        const bookedWhileDisabled = await (0, clinic_repository_1.bookAppointment)('u-p1', slot1.id, 'Khám khi chưa bật chính sách');
        strict_1.default.ok(bookedWhileDisabled.appointment.id);
        // Enable policy → booking without deposit now throws DEPOSIT_REQUIRED; with deposit succeeds
        await (0, analytics_repository_1.adminUpdateNoShowPolicy)('u-admin', { enabled: true, deposit_amount_vnd: 100_000 });
        const slot2 = store_1.db.slots.find((s) => s.doctor_id === 'd3' && s.slot_date !== slot1.slot_date && (0, appointment_rules_1.isSlotBookable)(s));
        await strict_1.default.rejects(() => (0, clinic_repository_1.bookAppointment)('u-p1', slot2.id, 'Chưa đặt cọc'), (e) => e instanceof errors_1.AppError && e.code === 'DEPOSIT_REQUIRED');
        const bookedWithDeposit = await (0, clinic_repository_1.bookAppointment)('u-p1', slot2.id, 'Đã đặt cọc', { depositPaid: true });
        strict_1.default.equal(bookedWithDeposit.appointment.payment_status, 'deposit_paid');
        // Unflagging records history & notifies patient
        await (0, analytics_repository_1.adminSetPatientDepositFlag)('u-admin', 'u-p1', false, 'Đã cải thiện');
        const riskDash = await (0, analytics_repository_1.getNoShowRiskDashboard)('u-admin');
        strict_1.default.equal(riskDash.history.length, 2);
        // Regression: cancelByPatient & doctorAct still work cleanly
        await (0, clinic_repository_1.cancelByPatient)('u-p1', bookedWithDeposit.appointment.id, 'Hủy thử hồi quy');
        const pendingD1 = store_1.db.appointments.find((ap) => ap.doctor_id === 'd1' && ap.status === 'pending');
        await (0, clinic_repository_1.doctorAct)('u-d1', pendingD1.id, 'confirm');
        strict_1.default.equal(store_1.db.appointments.find((ap) => ap.id === pendingD1.id)?.status, 'confirmed');
    });
    (0, node_test_1.it)('accurately computes netRevenue with full & partial refunds and deduplicates by idempotency_key', () => {
        const today = (0, format_1.clinicDate)();
        const ap1 = store_1.db.appointments.find((a) => a.status === 'completed');
        const ap2 = store_1.db.appointments.find((a) => a.id !== ap1.id && a.status === 'cancelled');
        const slot1 = store_1.db.slots.find((s) => s.id === ap1.slot_id);
        const slot2 = store_1.db.slots.find((s) => s.id === ap2.slot_id);
        const view1 = {
            appointment: ap1,
            slot: { ...slot1, slot_date: today },
            doctor: { doctor: store_1.db.doctors[0], profile: store_1.db.profiles[0], specialty: store_1.db.specialties[0] },
            patient: store_1.db.profiles[0],
        };
        const view2 = {
            appointment: ap2,
            slot: { ...slot2, slot_date: today },
            doctor: { doctor: store_1.db.doctors[0], profile: store_1.db.profiles[0], specialty: store_1.db.specialties[0] },
            patient: store_1.db.profiles[0],
        };
        const res = (0, no_show_analytics_1.computeNoShowAnalytics)({
            appointments: [view1, view2],
            branches: store_1.db.branches,
            filter: { preset: 'today' },
            payments: [
                // Paid 300k, no refund
                {
                    id: 'pay-a',
                    appointment_id: ap1.id,
                    patient_id: ap1.patient_id,
                    amount: 300_000,
                    refunded_amount: 0,
                    payment_type: 'consultation',
                    status: 'paid',
                    method: 'card',
                    idempotency_key: 'ik-a',
                    paid_at: new Date().toISOString(),
                    refunded_at: null,
                    created_at: new Date().toISOString(),
                },
                // Duplicate transaction with same idempotency_key (must not double count)
                {
                    id: 'pay-a-dup',
                    appointment_id: ap1.id,
                    patient_id: ap1.patient_id,
                    amount: 300_000,
                    refunded_amount: 0,
                    payment_type: 'consultation',
                    status: 'paid',
                    method: 'card',
                    idempotency_key: 'ik-a',
                    paid_at: new Date().toISOString(),
                    refunded_at: null,
                    created_at: new Date().toISOString(),
                },
                // Refunded 300k on cancelled appointment B (must NOT subtract from A's revenue!)
                {
                    id: 'pay-b',
                    appointment_id: ap2.id,
                    patient_id: ap2.patient_id,
                    amount: 300_000,
                    refunded_amount: 300_000,
                    payment_type: 'consultation',
                    status: 'refunded',
                    method: 'card',
                    idempotency_key: 'ik-b',
                    paid_at: null,
                    refunded_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
            ],
        });
        strict_1.default.equal(res.revenue.actualRevenue, 300_000);
        strict_1.default.equal(res.revenue.refundedAmount, 300_000);
        strict_1.default.equal(res.revenue.netRevenue, 300_000);
    });
});
// ============================================================================
// AUDIT REGRESSION: FEATURE 1, 2, 3 (IN-APP GPS NAVIGATION), 4
// ============================================================================
(0, node_test_1.describe)('Audit Regression: In-App GPS Navigation & Edge Cases', () => {
    (0, node_test_1.it)('parses OSRM GeoJSON route & Vietnamese turn-by-turn steps, handles offline/quota errors without faking', async () => {
        const origin = { latitude: 10.7725, longitude: 106.698 };
        const dest = { latitude: 10.7719, longitude: 106.6938 };
        const sampleOsrm = {
            code: 'Ok',
            routes: [
                {
                    distance: 850,
                    duration: 180,
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [106.698, 10.7725],
                            [106.696, 10.7722],
                            [106.6938, 10.7719],
                        ],
                    },
                    legs: [
                        {
                            steps: [
                                {
                                    distance: 350,
                                    duration: 75,
                                    name: 'Đường Lê Lợi',
                                    maneuver: { type: 'depart', modifier: 'straight', location: [106.698, 10.7725] },
                                },
                                {
                                    distance: 500,
                                    duration: 105,
                                    name: 'Đường Nguyễn Thị Minh Khai',
                                    maneuver: { type: 'turn', modifier: 'right', location: [106.696, 10.7722] },
                                },
                                {
                                    distance: 0,
                                    duration: 0,
                                    name: 'Đường Nguyễn Thị Minh Khai',
                                    maneuver: { type: 'arrive', modifier: 'right', location: [106.6938, 10.7719] },
                                },
                            ],
                        },
                    ],
                },
            ],
        };
        const parsed = (0, navigation_rules_1.parseOsrmRoute)(sampleOsrm, origin, dest);
        strict_1.default.ok(parsed);
        strict_1.default.equal(parsed.isLiveTraffic, false);
        strict_1.default.equal(parsed.geometry.length, 3);
        strict_1.default.equal(parsed.steps.length, 3);
        strict_1.default.ok(parsed.steps[0].instruction.includes('Lê Lợi'));
        strict_1.default.ok(parsed.steps[1].instruction.includes('Rẽ phải'));
        strict_1.default.ok(parsed.steps[2].instruction.includes('bên phải'));
        strict_1.default.ok((0, navigation_rules_1.formatVietnameseManeuver)({
            name: 'Vòng xoay Dân Chủ',
            maneuver: { type: 'roundabout', exit: 2 },
        }).includes('lối thứ 2'));
        // Offline returns explicit OFFLINE error (never fabricates steps)
        const offlineRes = await (0, branch_repository_1.fetchNavigationRoute)(origin, dest, { isOnline: false });
        strict_1.default.equal(offlineRes.ok, false);
        strict_1.default.equal('errorCode' in offlineRes ? offlineRes.errorCode : null, 'OFFLINE');
        // HTTP 429 returns QUOTA_EXCEEDED
        const quotaRes = await (0, branch_repository_1.fetchNavigationRoute)(origin, dest, {
            isOnline: true,
            fetchImpl: async () => new Response('Too Many Requests', { status: 429 }),
        });
        strict_1.default.equal(quotaRes.ok, false);
        strict_1.default.equal('errorCode' in quotaRes ? quotaRes.errorCode : null, 'QUOTA_EXCEEDED');
        // Web Mercator tiles, fit viewport & polyline projection
        const vp = (0, navigation_rules_1.computeFitViewport)(parsed.geometry, 360, 340);
        strict_1.default.ok(vp.zoom >= 11 && vp.zoom <= 18);
        const tiles = (0, navigation_rules_1.computeVisibleTiles)(vp.center, vp.zoom, 360, 340, 'osm');
        strict_1.default.ok(tiles.length > 0 && tiles[0].url.includes('tile.openstreetmap.org'));
        const segs = (0, navigation_rules_1.projectPolylineSegments)(parsed.geometry, vp.center, vp.zoom, 360, 340);
        strict_1.default.ok(segs.length >= 2);
    });
    (0, node_test_1.it)('detects off-route only with accurate GPS & 3 confirmations, enforces cooldown, and detects arrival without auto check-in', () => {
        const origin = { latitude: 10.7725, longitude: 106.698 };
        const dest = { latitude: 10.7725, longitude: 106.692 };
        const route = (0, navigation_rules_1.parseOsrmRoute)({
            code: 'Ok',
            routes: [
                {
                    distance: 660,
                    duration: 120,
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [106.698, 10.7725],
                            [106.695, 10.7725],
                            [106.692, 10.7725],
                        ],
                    },
                    legs: [
                        {
                            steps: [
                                { distance: 330, duration: 60, name: 'Đường A', maneuver: { type: 'depart', location: [106.698, 10.7725] } },
                                { distance: 330, duration: 60, name: 'Đường B', maneuver: { type: 'turn', modifier: 'left', location: [106.695, 10.7725] } },
                                { distance: 0, duration: 0, name: 'Đường B', maneuver: { type: 'arrive', location: [106.692, 10.7725] } },
                            ],
                        },
                    ],
                },
            ],
        }, origin, dest);
        // On-route point has ~0m distance
        strict_1.default.ok((0, navigation_rules_1.distanceToPolylineMeters)({ latitude: 10.7725, longitude: 106.696 }, route.geometry).distanceMeters <= 5);
        // GPS quality evaluation
        strict_1.default.equal((0, navigation_rules_1.evaluateGpsQuality)(15, 1000, 2000), 'good');
        strict_1.default.equal((0, navigation_rules_1.evaluateGpsQuality)(60, 1000, 2000), 'weak');
        strict_1.default.equal((0, navigation_rules_1.evaluateGpsQuality)(120, 1000, 2000), 'poor');
        strict_1.default.equal((0, navigation_rules_1.evaluateGpsQuality)(10, 1000, 20_000), 'lost');
        // Noisy GPS (>50m accuracy) off-route must NOT trigger reroute
        let state = (0, navigation_rules_1.createInitialNavState)();
        const offPoint = { latitude: 10.7735, longitude: 106.695 }; // ~111m north of route
        for (let i = 0; i < 4; i++) {
            const upd = (0, navigation_rules_1.evaluateNavigationProgress)(route, state, { coords: offPoint, accuracyMeters: 95, heading: null, speedMps: 5, timestampMs: 1000 + i * 2000 });
            state = upd.nextState;
            strict_1.default.equal(upd.shouldReroute, false);
        }
        // Accurate GPS (12m) off-route triggers reroute ONLY on 3rd consecutive fix
        const u1 = (0, navigation_rules_1.evaluateNavigationProgress)(route, state, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 10_000 });
        strict_1.default.equal(u1.shouldReroute, false);
        const u2 = (0, navigation_rules_1.evaluateNavigationProgress)(route, u1.nextState, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 12_000 });
        strict_1.default.equal(u2.shouldReroute, false);
        const u3 = (0, navigation_rules_1.evaluateNavigationProgress)(route, u2.nextState, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 14_000 });
        strict_1.default.equal(u3.shouldReroute, true);
        // Arrival within 60m with accurate GPS marks arrived=true
        const arrivedUpd = (0, navigation_rules_1.evaluateNavigationProgress)(route, (0, navigation_rules_1.createInitialNavState)(), {
            coords: { latitude: 10.7725, longitude: 106.6921 },
            accuracyMeters: 10,
            heading: null,
            speedMps: 1,
            timestampMs: 30_000,
        });
        strict_1.default.equal(arrivedUpd.arrived, true);
    });
    (0, node_test_1.it)('protects ongoing/checked_in appointments across all bulk reschedule strategies & guards prescription revision atomicity', async () => {
        const today = (0, format_1.clinicDate)();
        const preview = await (0, absence_repository_1.previewDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: today,
            session: 'morning',
        });
        const lockRes = await (0, absence_repository_1.createDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: today,
            session: 'morning',
            reason: 'Kiểm tra bảo vệ ongoing',
        });
        const ongoingAppt = preview.affected.items.find((i) => i.category === 'ongoing').view.appointment;
        const batch = await (0, absence_repository_1.executeBulkReschedule)('u-admin', {
            absenceId: lockRes.absence.id,
            reason: 'Thử notify_patient_reselect lên ongoing',
            instructions: [{ appointmentId: ongoingAppt.id, strategy: 'notify_patient_reselect' }],
        });
        strict_1.default.equal(batch.failed_count, 1);
        strict_1.default.equal(batch.items[0].error_code, 'ACTION_NOT_ALLOWED');
        strict_1.default.equal(store_1.db.appointments.find((a) => a.id === ongoingAppt.id)?.patient_reselect_required, false);
        // Prescription revision with invalid empty intake_times must NOT cancel existing reminders
        const apptD1 = store_1.db.appointments.find((a) => a.doctor_id === 'd1');
        const rx = await (0, medication_repository_1.doctorCreatePrescription)('u-d1', {
            appointmentId: apptD1.id,
            diagnosis: 'Test atomic revise',
            instructions: '',
            items: [
                {
                    medication_name: 'Thuốc X',
                    strength: '100mg',
                    dosage: '1 viên',
                    intake_times: ['08:00'],
                    duration_days: 3,
                    instructions: '',
                },
            ],
        });
        await strict_1.default.rejects(() => (0, medication_repository_1.doctorUpdateOrCancelPrescription)('u-d1', rx.prescription.id, 'revise', [
            {
                medication_name: 'Thuốc lỗi',
                strength: '100mg',
                dosage: '1 viên',
                intake_times: [],
                duration_days: 3,
                instructions: '',
            },
        ]), (e) => e instanceof errors_1.AppError && e.code === 'PRESCRIPTION_SCHEDULE_INCOMPLETE');
        const stillPending = store_1.db.medicationReminders.filter((r) => r.prescription_id === rx.prescription.id && r.status === 'pending');
        strict_1.default.equal(stillPending.length, 3);
    });
    (0, node_test_1.it)('prevents stale offline medication_mark_missed from overwriting already-taken server state', async () => {
        const reminder = store_1.db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending');
        await (0, medication_repository_1.patientUpdateReminderStatus)('u-p1', reminder.id, 'taken');
        await strict_1.default.rejects(() => (0, offline_repository_1.executeSyncQueueItem)({
            id: 'sq-stale',
            user_id: 'u-p1',
            idempotency_key: 'idem-stale-missed',
            type: 'medication_mark_missed',
            payload: { reminderId: reminder.id },
            status: 'pending',
            attempts: 0,
            max_attempts: 3,
            next_retry_at: null,
            last_error: null,
            error_kind: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        }, true), (e) => e instanceof errors_1.AppError && e.code === 'STATE_CHANGED');
        strict_1.default.equal(store_1.db.medicationReminders.find((r) => r.id === reminder.id)?.status, 'taken');
    });
});
// ============================================================================
// FINAL AUDIT REGRESSION: CROSS-LAYER INTEGRITY, CONCURRENCY & VALIDATION
// ============================================================================
(0, node_test_1.describe)('Final Audit Regression: Cross-Layer Integrity & Concurrency', () => {
    (0, node_test_1.it)('blocks rescheduling & admin booking into locked absence slots and populates QR/branch on admin booking', async () => {
        const tomorrow = (0, format_1.addDays)((0, format_1.clinicDate)(), 1);
        const lockRes = await (0, absence_repository_1.createDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: tomorrow,
            session: 'morning',
            reason: 'Hội nghị chuyên khoa',
        });
        const lockedSlot = store_1.db.slots.find((s) => s.absence_id === lockRes.absence.id && !s.is_booked);
        strict_1.default.ok(lockedSlot);
        strict_1.default.equal((0, slot_rules_1.slotLock)(lockedSlot, store_1.db.appointments), 'ABSENCE_LOCKED');
        // Admin cannot create an appointment in a locked slot
        await strict_1.default.rejects(() => (0, admin_repository_1.adminCreateAppointment)('u-admin', {
            patientId: 'u-p1',
            slotId: lockedSlot.id,
            reason: 'Khám thử slot bị khóa',
            status: 'confirmed',
        }), (e) => e instanceof errors_1.AppError && e.code === 'SLOT_LOCKED');
        // Admin/doctor reschedule cannot move an appointment into a locked slot
        const activeD1Appt = store_1.db.appointments.find((a) => a.doctor_id === 'd1' && (a.status === 'pending' || a.status === 'confirmed') && !a.checked_in_at && !a.started_at);
        await strict_1.default.rejects(() => (0, admin_repository_1.adminReschedule)('u-admin', activeD1Appt.id, lockedSlot.id), (e) => e instanceof errors_1.AppError && e.code === 'SLOT_LOCKED');
        // Newly added slots during an active absence are automatically locked
        const added = await (0, clinic_repository_1.doctorAddSlots)('u-d1', [
            { slot_date: tomorrow, start_time: '07:30:00', end_time: '08:00:00' },
        ]);
        strict_1.default.equal(added.created, 1);
        const newSlot = store_1.db.slots.find((s) => s.doctor_id === 'd1' && s.slot_date === tomorrow && s.start_time === '07:30:00');
        strict_1.default.equal(newSlot.is_locked, true);
        strict_1.default.equal(newSlot.absence_id, lockRes.absence.id);
        // Admin booking into a free unlocked slot populates checkin_qr_token & branch_id
        const freeSlot = store_1.db.slots.find((s) => s.doctor_id === 'd2' && (0, appointment_rules_1.isSlotBookable)(s));
        const newApptId = await (0, admin_repository_1.adminCreateAppointment)('u-admin', {
            patientId: 'u-p1',
            slotId: freeSlot.id,
            reason: 'Admin tạo lịch hợp lệ',
            status: 'confirmed',
        });
        const createdAppt = store_1.db.appointments.find((a) => a.id === newApptId);
        strict_1.default.ok(createdAppt.checkin_qr_token?.startsWith('QR-CC-'));
        strict_1.default.ok(createdAppt.branch_id);
    });
    (0, node_test_1.it)('prevents adminNoShow on future or already checked-in appointments', async () => {
        // Future confirmed appointment of u-p1 (today + 2)
        const futureAppt = store_1.db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed');
        await strict_1.default.rejects(() => (0, admin_repository_1.adminNoShow)('u-admin', futureAppt.id), (e) => e instanceof errors_1.AppError && e.code === 'ACTION_NOT_ALLOWED');
        // Already checked-in appointment of d1 today
        const checkedInAppt = store_1.db.appointments.find((a) => a.status === 'confirmed' && !!a.checked_in_at && !a.started_at);
        await strict_1.default.rejects(() => (0, admin_repository_1.adminNoShow)('u-admin', checkedInAppt.id), (e) => e instanceof errors_1.AppError && e.code === 'ACTION_NOT_ALLOWED');
    });
    (0, node_test_1.it)('preserves concurrently enqueued offline mutations during processQueue execution', async () => {
        const storage = new storage_1.MemoryStorage();
        const sync = new sync_engine_1.OfflineSyncManager(storage);
        const r1 = store_1.db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending');
        const r2 = store_1.db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending' && r.id !== r1.id);
        await sync.enqueue({
            userId: 'u-p1',
            idempotencyKey: 'concurrent-1',
            type: 'medication_mark_taken',
            payload: { reminderId: r1.id },
        });
        await sync.processQueue('u-p1', async (item) => {
            // Simulate user enqueuing a second mutation while the first is in-flight
            await sync.enqueue({
                userId: 'u-p1',
                idempotencyKey: 'concurrent-2',
                type: 'medication_mark_taken',
                payload: { reminderId: r2.id },
            });
            await (0, offline_repository_1.executeSyncQueueItem)(item, true);
        });
        const queueAfter = await sync.getQueue('u-p1');
        strict_1.default.equal(queueAfter.length, 2);
        strict_1.default.equal(queueAfter.find((q) => q.idempotency_key === 'concurrent-1')?.status, 'synced');
        strict_1.default.equal(queueAfter.find((q) => q.idempotency_key === 'concurrent-2')?.status, 'pending');
    });
    (0, node_test_1.it)('validates policy numeric bounds, absence ISO dates, deposit requirement lookup, and mock-db payment consistency', async () => {
        await strict_1.default.rejects(() => (0, analytics_repository_1.adminUpdateNoShowPolicy)('u-admin', { deposit_amount_vnd: Number.NaN }), (e) => e instanceof errors_1.AppError && e.code === 'VALIDATION');
        await strict_1.default.rejects(() => (0, analytics_repository_1.adminUpdateNoShowPolicy)('u-admin', { deposit_percent: 150 }), (e) => e instanceof errors_1.AppError && e.code === 'VALIDATION');
        await strict_1.default.rejects(() => (0, absence_repository_1.previewDoctorAbsence)('u-admin', {
            doctorId: 'd1',
            branchId: 'b1',
            absenceDate: '2026-13-99',
            session: 'morning',
        }), (e) => e instanceof errors_1.AppError && e.code === 'VALIDATION');
        // Deposit requirement helper reflects policy + flag
        await (0, analytics_repository_1.adminSetPatientDepositFlag)('u-admin', 'u-p1', true, 'Kiểm tra đặt cọc');
        strict_1.default.equal((await (0, clinic_repository_1.getPatientDepositRequirement)('u-p1')).required, false);
        await (0, analytics_repository_1.adminUpdateNoShowPolicy)('u-admin', { enabled: true, deposit_amount_vnd: 120_000 });
        const req = await (0, clinic_repository_1.getPatientDepositRequirement)('u-p1');
        strict_1.default.equal(req.required, true);
        strict_1.default.equal(req.depositAmountVnd, 120_000);
        // Mock DB integrity: pending payments exist, no orphan refunded status, inactive d7 has no future appointments
        strict_1.default.ok(store_1.db.payments.some((p) => p.status === 'pending'));
        const refundedPaymentApptIds = new Set(store_1.db.payments.filter((p) => p.status === 'refunded').map((p) => p.appointment_id));
        for (const a of store_1.db.appointments) {
            if (a.payment_status === 'refunded') {
                strict_1.default.ok(refundedPaymentApptIds.has(a.id), `Appointment ${a.id} marked refunded without Payment`);
            }
        }
        const today = (0, format_1.clinicDate)();
        const d7Future = store_1.db.appointments.filter((a) => {
            if (a.doctor_id !== 'd7')
                return false;
            const sl = store_1.db.slots.find((s) => s.id === a.slot_id);
            return !!sl && sl.slot_date >= today;
        });
        strict_1.default.equal(d7Future.length, 0);
    });
});
