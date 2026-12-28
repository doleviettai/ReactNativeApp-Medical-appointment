/**
 * Comprehensive Unit & Integration Test Suite for all 5 Advanced Features + Regression.
 * Run with: node --test tests/advanced-features.test.ts
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  adminConfirm,
  adminCreateAppointment,
  adminDeleteSpecialty,
  adminNoShow,
  adminReschedule,
} from '../src/core/data/admin-repository';
import {
  createDoctorAbsence,
  executeBulkReschedule,
  previewDoctorAbsence,
  reopenDoctorAbsence,
} from '../src/core/data/absence-repository';
import {
  adminSetPatientDepositFlag,
  adminUpdateNoShowPolicy,
  getNoShowAnalyticsReport,
  getNoShowRiskDashboard,
} from '../src/core/data/analytics-repository';
import {
  adminSaveBranch,
  fetchNavigationRoute,
  fetchRouteEstimate,
  listBranches,
  scheduleTravelReminder,
} from '../src/core/data/branch-repository';
import { bookAppointment, cancelByPatient, doctorAct, doctorAddSlots, getPatientDepositRequirement } from '../src/core/data/clinic-repository';
import {
  doctorCreateFollowUp,
  doctorCreatePrescription,
  doctorUpdateOrCancelPrescription,
  listPatientMedicationsAndFollowUps,
  patientBookFollowUp,
  patientUpdateReminderStatus,
} from '../src/core/data/medication-repository';
import {
  assertOnlineForCheckIn,
  bookAppointmentIdempotent,
  executeSyncQueueItem,
  fetchDoctorOfflineBundle,
  fetchPatientOfflineBundle,
} from '../src/core/data/offline-repository';
import { db, resetDb } from '../src/core/data/store';
import { isSlotBookable } from '../src/core/domain/appointment-rules';
import { validateProfile } from '../src/core/domain/profile-rules';
import { planSlots, slotLock } from '../src/core/domain/slot-rules';
import {
  buildMapDeepLinks,
  buildTravelReminderPlan,
  haversineDistanceKm,
  isValidCoordinates,
} from '../src/core/domain/geo-rules';
import {
  applyTimezoneChange,
  batchRemindersForOsSchedule,
  computeFollowUpReminderDate,
} from '../src/core/domain/medication-rules';
import {
  computeFitViewport,
  computeVisibleTiles,
  createInitialNavState,
  distanceToPolylineMeters,
  evaluateGpsQuality,
  evaluateNavigationProgress,
  formatVietnameseManeuver,
  parseOsrmRoute,
  projectPolylineSegments,
  type OsrmResponseRaw,
} from '../src/core/domain/navigation-rules';
import { computeNoShowAnalytics, exportNoShowReportCsv } from '../src/core/domain/no-show-analytics';
import { AppError } from '../src/core/errors';
import {
  computeBackoffMs,
  evaluateCheckinQr,
  OfflineSyncManager,
} from '../src/core/offline/sync-engine';
import { MemoryStorage } from '../src/core/storage/storage';
import { addDays, clinicDate } from '../src/core/utils/format';

beforeEach(() => {
  resetDb();
});

// ============================================================================
// FEATURE 1: OFFLINE-FIRST & BACKGROUND SYNC
// ============================================================================
describe('Feature 1: Offline-First & Background Sync', () => {
  it('fetches patient & doctor offline bundles and isolates cache across accounts on logout', async () => {
    const storage = new MemoryStorage();
    const sync = new OfflineSyncManager(storage);

    const pBundle = await fetchPatientOfflineBundle('u-p1');
    assert.ok(pBundle.upcomingAppointments.length > 0);
    assert.ok(pBundle.branches.length >= 3);
    assert.ok(pBundle.latestPrescriptions.length > 0);
    assert.ok(pBundle.emergencyContacts.length >= 3);

    await sync.savePatientBundle(pBundle);
    assert.ok(await sync.getPatientBundle('u-p1'));
    // Different account cannot read u-p1 cache
    assert.equal(await sync.getPatientBundle('u-p2'), null);

    // Logout clears u-p1 cache completely
    await sync.clearUserData('u-p1');
    assert.equal(await sync.getPatientBundle('u-p1'), null);

    // Doctor offline bundle contains only today's schedule (not arbitrary unrelated records)
    const dBundle = await fetchDoctorOfflineBundle('u-d1');
    assert.equal(dBundle.doctorId, 'd1');
    assert.equal(dBundle.todayDate, clinicDate());
    assert.ok(dBundle.todaySlots.every((s) => s.slot_date === dBundle.todayDate));
  });

  it('validates server-issued QR codes, rejects expired/cancelled QR, and blocks offline self-check-in', () => {
    assert.throws(() => assertOnlineForCheckIn(false), (e: unknown) => e instanceof AppError && e.code === 'OFFLINE_NOT_ALLOWED');
    assert.doesNotThrow(() => assertOnlineForCheckIn(true));

    const activeAppt = db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed')!;
    const activeSlot = db.slots.find((s) => s.id === activeAppt.slot_id)!;
    assert.equal(evaluateCheckinQr(activeAppt, activeSlot).valid, true);

    // Expired QR is rejected
    const expiredAppt = { ...activeAppt, checkin_qr_expires_at: '2020-01-01T00:00:00.000Z' };
    const expiredRes = evaluateCheckinQr(expiredAppt, activeSlot);
    assert.equal(expiredRes.valid, false);

    // Cancelled appointment QR is marked invalid
    const cancelledAppt = { ...activeAppt, status: 'cancelled' as const };
    const cancelledRes = evaluateCheckinQr(cancelledAppt, activeSlot);
    assert.equal(cancelledRes.valid, false);
  });

  it('prevents duplicate appointments on retry via idempotency key and applies exponential backoff', async () => {
    const freeSlot = db.slots.find((s) => s.doctor_id === 'd2' && isSlotBookable(s))!;
    const beforeCount = db.appointments.length;

    const first = await bookAppointmentIdempotent('u-p1', freeSlot.id, 'Khám tổng quát', 'idem-book-1');
    const retry = await bookAppointmentIdempotent('u-p1', freeSlot.id, 'Khám tổng quát', 'idem-book-1');
    assert.equal(first.appointment.id, retry.appointment.id);
    assert.equal(db.appointments.length, beforeCount + 1);

    // Exponential backoff & network vs business error classification
    assert.equal(computeBackoffMs(1), 2000);
    assert.equal(computeBackoffMs(2), 4000);
    assert.equal(computeBackoffMs(3), 8000);

    const sync = new OfflineSyncManager(new MemoryStorage());
    await sync.enqueue({
      userId: 'u-p1',
      idempotencyKey: 'q-net-1',
      type: 'medication_mark_taken',
      payload: { reminderId: db.medicationReminders[0].id },
      maxAttempts: 3,
    });

    // Offline attempt → stays pending with next_retry_at
    const netSummary = await sync.processQueue('u-p1', (item) => executeSyncQueueItem(item, false));
    assert.equal(netSummary.deferred, 1);
    assert.equal(netSummary.failed, 0);

    // Back online → succeeds
    const onlineSummary = await sync.processQueue(
      'u-p1',
      (item) => executeSyncQueueItem(item, true),
      { now: new Date(Date.now() + 60_000) },
    );
    assert.equal(onlineSummary.synced, 1);
  });
});

// ============================================================================
// FEATURE 2: DOCTOR ABSENCE & BULK RESCHEDULE
// ============================================================================
describe('Feature 2: Doctor Absence & Bulk Reschedule', () => {
  it('previews affected categories, locks full/half day slots, protects ongoing/checked-in, and bulk reschedules cleanly', async () => {
    const today = clinicDate();
    const preview = await previewDoctorAbsence('u-admin', {
      doctorId: 'd1',
      branchId: 'b1',
      absenceDate: today,
      session: 'morning',
    });

    // Today d1 has completed (08:00), ongoing (08:30), checked_in (09:00), confirmed (09:30)
    assert.ok(preview.affected.byCategory.ongoing >= 1);
    assert.ok(preview.affected.byCategory.checked_in >= 1);
    assert.ok(preview.affected.protectedCount >= 3);
    assert.ok(preview.affected.reassignableCount >= 1);

    // Lock morning schedule
    const lockRes = await createDoctorAbsence('u-admin', {
      doctorId: 'd1',
      branchId: 'b1',
      absenceDate: today,
      session: 'morning',
      reason: 'Hội chẩn khẩn cấp',
    });
    assert.ok(lockRes.lockedSlotsCount > 0);

    // Locked slot cannot be booked
    const lockedSlot = db.slots.find((s) => s.absence_id === lockRes.absence.id)!;
    assert.equal(isSlotBookable(lockedSlot), false);
    await assert.rejects(
      () => bookAppointment('u-p1', lockedSlot.id, 'Đặt vào giờ nghỉ'),
      (e: unknown) => e instanceof AppError && e.code === 'SLOT_LOCKED',
    );

    // Bulk reschedule: reassign confirmed appointment, attempt ongoing (must fail without breaking batch)
    const ongoingAppt = preview.affected.items.find((i) => i.category === 'ongoing')!.view.appointment;
    const confirmedAppt = preview.affected.items.find((i) => i.reassignable)!.view.appointment;
    const sub = preview.substitutes[0];
    assert.ok(sub, 'Expected at least one ranked substitute doctor');

    const batch = await executeBulkReschedule(
      'u-admin',
      {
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
      { notifyFailureHook: () => { throw new Error('Push gateway timeout'); } },
    );

    assert.equal(batch.total_count, 2);
    assert.equal(batch.succeeded_count, 1);
    assert.equal(batch.failed_count, 1);
    assert.equal(db.appointments.find((a) => a.id === confirmedAppt.id)?.doctor_id, sub.doctor.doctor.id);
    assert.equal(db.appointments.find((a) => a.id === ongoingAppt.id)?.doctor_id, 'd1');

    // Reopen absence unlocks slots
    const reopened = await reopenDoctorAbsence('u-admin', lockRes.absence.id, 'Bác sĩ quay lại');
    assert.equal(reopened.status, 'reopened');
    assert.equal(db.slots.find((s) => s.id === lockedSlot.id)?.is_locked, false);
  });
});

// ============================================================================
// FEATURE 3: BRANCH MAP, GPS & ROUTING
// ============================================================================
describe('Feature 3: Branch Map, GPS & Routing', () => {
  it('validates coordinates, calculates distance, handles routing fallback, deep links, and deduplicated travel reminders', async () => {
    assert.equal(isValidCoordinates(10.7719, 106.6938), true);
    assert.equal(isValidCoordinates(95, 106.6938), false);
    assert.equal(isValidCoordinates(null, 106.6938), false);

    // Admin cannot save invalid coordinates
    await assert.rejects(
      () =>
        adminSaveBranch('u-admin', {
          name: 'Bad Branch',
          address: '123 Test',
          latitude: 120,
          longitude: 106,
          phone: '0281234',
          emergency_phone: '1900',
          operating_hours: '08:00-17:00',
          contact_email: 'a@b.c',
          is_active: true,
        }),
      (e: unknown) => e instanceof AppError && e.code === 'INVALID_COORDINATES',
    );

    const branches = await listBranches({ specialtyId: 's1' });
    assert.ok(branches.length >= 1);

    const dist = haversineDistanceKm(
      { latitude: 10.7725, longitude: 106.698 },
      { latitude: 10.7719, longitude: 106.6938 },
    );
    assert.ok(dist > 0 && dist < 2);

    // Fallback when provider URL fails
    const fallback = await fetchRouteEstimate(
      { latitude: 10.7725, longitude: 106.698 },
      { latitude: 10.8505, longitude: 106.7623 },
      {
        providerUrl: 'https://fake-router.invalid',
        fetchImpl: async () => {
          throw new Error('Provider down');
        },
      },
    );
    assert.equal(fallback.source, 'haversine_estimate');
    assert.equal(fallback.isLiveTraffic, false);
    assert.equal(fallback.providerError, 'PROVIDER_UNAVAILABLE');

    // Deep links
    const links = buildMapDeepLinks(branches[0]);
    assert.ok(links?.googleMapsUrl.includes('google.com/maps'));
    assert.ok(links?.appleMapsUrl.includes('maps.apple.com'));
    assert.ok(links?.defaultGeoUrl.startsWith('geo:'));

    // Travel reminder plan & deduplication
    const upcomingP1 = db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed')!;
    const slotP1 = db.slots.find((s) => s.id === upcomingP1.slot_id)!;
    const plan = buildTravelReminderPlan(upcomingP1, slotP1, 20);
    assert.ok(plan);
    assert.equal(plan.minutesBeforeAppointment, 45);
    assert.ok(plan.body.includes('45 phút') && plan.body.includes('20 phút'));

    const firstNotif = await scheduleTravelReminder('u-p1', upcomingP1.id, 20);
    const dupNotif = await scheduleTravelReminder('u-p1', upcomingP1.id, 20);
    assert.ok(firstNotif);
    assert.equal(dupNotif, null);
  });
});

// ============================================================================
// FEATURE 4: MEDICATION REMINDER & FOLLOW-UP
// ============================================================================
describe('Feature 4: Medication Reminder & Follow-up', () => {
  it('generates multi-day reminders, rejects unspecified schedule, cancels on revision, and books follow-up', async () => {
    const apptD1 = db.appointments.find((a) => a.doctor_id === 'd1')!;

    // Rejects prescription when doctor did not specify intake_times
    await assert.rejects(
      () =>
        doctorCreatePrescription('u-d1', {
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
        }),
      (e: unknown) => e instanceof AppError && e.code === 'PRESCRIPTION_SCHEDULE_INCOMPLETE',
    );

    // Valid 3x/day for 5 days = 15 reminders
    const created = await doctorCreatePrescription('u-d1', {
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
    assert.equal(created.reminders.length, 15);

    // Patient ownership check: u-p1 cannot mark another patient's reminder
    if (apptD1.patient_id !== 'u-p1') {
      await assert.rejects(
        () => patientUpdateReminderStatus('u-p1', created.reminders[0].id, 'taken'),
        (e: unknown) => e instanceof AppError && e.code === 'NOT_FOUND',
      );
    }

    // Revising/cancelling prescription cancels pending reminders
    const cancelled = await doctorUpdateOrCancelPrescription('u-d1', created.prescription.id, 'cancel', undefined, 'Đổi phác đồ');
    assert.equal(cancelled.cancelledReminders, 15);

    // OS notification batching & timezone change
    const batch = batchRemindersForOsSchedule(created.reminders, new Date('2020-01-01T00:00:00Z'), 10);
    assert.equal(batch.batch.length, 10);
    assert.equal(batch.remainingCount, 5);
    assert.equal(batch.hasMoreBatches, true);

    const tzUpdated = applyTimezoneChange(created.reminders, 'Asia/Tokyo', new Date().toISOString());
    assert.ok(tzUpdated.every((r) => r.timezone === 'Asia/Tokyo'));

    // Follow-up creation (3-day reminder) & explicit patient booking cancels invite reminder
    const targetDate = addDays(clinicDate(), 4);
    assert.equal(computeFollowUpReminderDate(targetDate), addDays(targetDate, -3));

    const fu = await doctorCreateFollowUp('u-d1', {
      appointmentId: db.appointments.find((a) => a.patient_id === 'u-p1' && a.doctor_id === 'd1')!.id,
      recommendedDate: targetDate,
      reason: 'Tái khám tim mạch',
    });
    assert.equal(fu.reminder_date, addDays(targetDate, -3));

    const freeSlot = db.slots.find((s) => s.doctor_id === 'd1' && s.slot_date === targetDate && isSlotBookable(s))!;
    const booked = await patientBookFollowUp('u-p1', fu.id, freeSlot.id);
    assert.equal(booked.followUp.status, 'booked');
    assert.equal(booked.followUp.booked_appointment_id, booked.appointment.appointment.id);
    assert.equal(db.notifications.some((n) => n.dedupe_key === `follow-up-${fu.id}`), false);

    // Patient can list their own meds
    const pMeds = await listPatientMedicationsAndFollowUps('u-p1');
    assert.ok(pMeds.prescriptions.length > 0);
  });
});

// ============================================================================
// FEATURE 5: NO-SHOW ANALYTICS & RISK MANAGEMENT + REGRESSION
// ============================================================================
describe('Feature 5: No-Show Analytics, Risk Policy & Regression', () => {
  it('excludes future appointments from denominator, separates pending/failed payments from actual revenue, and enforces deposit policy only when enabled', async () => {
    // Non-admin is forbidden from viewing analytics
    await assert.rejects(
      () => getNoShowAnalyticsReport('u-p1', { preset: 'last30' }),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    const report = await getNoShowAnalyticsReport('u-admin', { preset: 'last30' });
    const a = report.analytics;
    assert.ok(a.eligibleAppointments > 0);
    assert.equal(a.noShowRate, a.noShowCount / a.eligibleAppointments);
    assert.equal(a.cancelledRate, a.cancelledCount / a.eligibleAppointments);
    assert.equal(a.attendanceRate, a.completedCount / a.eligibleAppointments);

    // Verify actualRevenue matches ONLY `paid` payments in range
    const filteredIds = new Set(
      db.appointments
        .filter((ap) => {
          const sl = db.slots.find((s) => s.id === ap.slot_id);
          return sl && sl.slot_date >= a.from && sl.slot_date <= a.to;
        })
        .map((ap) => ap.id),
    );
    const expectedPaidSum = db.payments
      .filter((p) => filteredIds.has(p.appointment_id) && p.status === 'paid')
      .reduce((s, p) => s + p.amount, 0);
    assert.equal(a.revenue.actualRevenue, expectedPaidSum);

    // CSV Export
    const csv = exportNoShowReportCsv(a);
    assert.ok(csv.includes('Bao cao No-Show'));

    // Risk policy: flagging u-p1 does NOT block booking while policy.enabled === false
    await adminSetPatientDepositFlag('u-admin', 'u-p1', true, 'Vắng mặt nhiều lần');
    const slot1 = db.slots.find((s) => s.doctor_id === 'd2' && isSlotBookable(s))!;
    const bookedWhileDisabled = await bookAppointment('u-p1', slot1.id, 'Khám khi chưa bật chính sách');
    assert.ok(bookedWhileDisabled.appointment.id);

    // Enable policy → booking without deposit now throws DEPOSIT_REQUIRED; with deposit succeeds
    await adminUpdateNoShowPolicy('u-admin', { enabled: true, deposit_amount_vnd: 100_000 });
    const slot2 = db.slots.find((s) => s.doctor_id === 'd3' && s.slot_date !== slot1.slot_date && isSlotBookable(s))!;
    await assert.rejects(
      () => bookAppointment('u-p1', slot2.id, 'Chưa đặt cọc'),
      (e: unknown) => e instanceof AppError && e.code === 'DEPOSIT_REQUIRED',
    );
    const bookedWithDeposit = await bookAppointment('u-p1', slot2.id, 'Đã đặt cọc', { depositPaid: true });
    assert.equal(bookedWithDeposit.appointment.payment_status, 'deposit_paid');

    // Unflagging records history & notifies patient
    await adminSetPatientDepositFlag('u-admin', 'u-p1', false, 'Đã cải thiện');
    const riskDash = await getNoShowRiskDashboard('u-admin');
    assert.equal(riskDash.history.length, 2);

    // Regression: cancelByPatient & doctorAct still work cleanly
    await cancelByPatient('u-p1', bookedWithDeposit.appointment.id, 'Hủy thử hồi quy');
    // The first pending seed is at 16:00 today and cannot be confirmed in evening test runs.
    const pendingD1 = db.appointments.find((ap) => ap.doctor_id === 'd1' && ap.status === 'pending' &&
      db.slots.some((slot) => slot.id === ap.slot_id && slot.slot_date > clinicDate()))!;
    assert.ok(pendingD1);
    await doctorAct('u-d1', pendingD1.id, 'confirm');
    assert.equal(db.appointments.find((ap) => ap.id === pendingD1.id)?.status, 'confirmed');
  });

  it('accurately computes netRevenue with full & partial refunds and deduplicates by idempotency_key', () => {
    const today = clinicDate();
    const ap1 = db.appointments.find((a) => a.status === 'completed')!;
    const ap2 = db.appointments.find((a) => a.id !== ap1.id && a.status === 'cancelled')!;
    const slot1 = db.slots.find((s) => s.id === ap1.slot_id)!;
    const slot2 = db.slots.find((s) => s.id === ap2.slot_id)!;
    const view1 = {
      appointment: ap1,
      slot: { ...slot1, slot_date: today },
      doctor: { doctor: db.doctors[0], profile: db.profiles[0], specialty: db.specialties[0] },
      patient: db.profiles[0],
    };
    const view2 = {
      appointment: ap2,
      slot: { ...slot2, slot_date: today },
      doctor: { doctor: db.doctors[0], profile: db.profiles[0], specialty: db.specialties[0] },
      patient: db.profiles[0],
    };

    const res = computeNoShowAnalytics({
      appointments: [view1, view2],
      branches: db.branches,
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

    assert.equal(res.revenue.actualRevenue, 300_000);
    assert.equal(res.revenue.refundedAmount, 300_000);
    assert.equal(res.revenue.netRevenue, 300_000);
  });
});

// ============================================================================
// AUDIT REGRESSION: FEATURE 1, 2, 3 (IN-APP GPS NAVIGATION), 4
// ============================================================================
describe('Audit Regression: In-App GPS Navigation & Edge Cases', () => {
  it('parses OSRM GeoJSON route & Vietnamese turn-by-turn steps, handles offline/quota errors without faking', async () => {
    const origin = { latitude: 10.7725, longitude: 106.698 };
    const dest = { latitude: 10.7719, longitude: 106.6938 };

    const sampleOsrm: OsrmResponseRaw = {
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

    const parsed = parseOsrmRoute(sampleOsrm, origin, dest);
    assert.ok(parsed);
    assert.equal(parsed.isLiveTraffic, false);
    assert.equal(parsed.geometry.length, 3);
    assert.equal(parsed.steps.length, 3);
    assert.ok(parsed.steps[0].instruction.includes('Lê Lợi'));
    assert.ok(parsed.steps[1].instruction.includes('Rẽ phải'));
    assert.ok(parsed.steps[2].instruction.includes('bên phải'));

    assert.ok(
      formatVietnameseManeuver({
        name: 'Vòng xoay Dân Chủ',
        maneuver: { type: 'roundabout', exit: 2 },
      }).includes('lối thứ 2'),
    );

    // Offline returns explicit OFFLINE error (never fabricates steps)
    const offlineRes = await fetchNavigationRoute(origin, dest, { isOnline: false });
    assert.equal(offlineRes.ok, false);
    assert.equal('errorCode' in offlineRes ? offlineRes.errorCode : null, 'OFFLINE');

    // HTTP 429 returns QUOTA_EXCEEDED
    const quotaRes = await fetchNavigationRoute(origin, dest, {
      isOnline: true,
      fetchImpl: async () => new Response('Too Many Requests', { status: 429 }),
    });
    assert.equal(quotaRes.ok, false);
    assert.equal('errorCode' in quotaRes ? quotaRes.errorCode : null, 'QUOTA_EXCEEDED');

    // Web Mercator tiles, fit viewport & polyline projection
    const vp = computeFitViewport(parsed.geometry, 360, 340);
    assert.ok(vp.zoom >= 11 && vp.zoom <= 18);
    const tiles = computeVisibleTiles(vp.center, vp.zoom, 360, 340, 'osm');
    assert.ok(tiles.length > 0 && tiles[0].url.includes('tile.openstreetmap.org'));
    const segs = projectPolylineSegments(parsed.geometry, vp.center, vp.zoom, 360, 340);
    assert.ok(segs.length >= 2);
  });

  it('detects off-route only with accurate GPS & 3 confirmations, enforces cooldown, and detects arrival without auto check-in', () => {
    const origin = { latitude: 10.7725, longitude: 106.698 };
    const dest = { latitude: 10.7725, longitude: 106.692 };
    const route = parseOsrmRoute(
      {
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
      },
      origin,
      dest,
    )!;

    // On-route point has ~0m distance
    assert.ok(distanceToPolylineMeters({ latitude: 10.7725, longitude: 106.696 }, route.geometry).distanceMeters <= 5);

    // GPS quality evaluation
    assert.equal(evaluateGpsQuality(15, 1000, 2000), 'good');
    assert.equal(evaluateGpsQuality(60, 1000, 2000), 'weak');
    assert.equal(evaluateGpsQuality(120, 1000, 2000), 'poor');
    assert.equal(evaluateGpsQuality(10, 1000, 20_000), 'lost');

    // Noisy GPS (>50m accuracy) off-route must NOT trigger reroute
    let state = createInitialNavState();
    const offPoint = { latitude: 10.7735, longitude: 106.695 }; // ~111m north of route
    for (let i = 0; i < 4; i++) {
      const upd = evaluateNavigationProgress(
        route,
        state,
        { coords: offPoint, accuracyMeters: 95, heading: null, speedMps: 5, timestampMs: 1000 + i * 2000 },
      );
      state = upd.nextState;
      assert.equal(upd.shouldReroute, false);
    }

    // Accurate GPS (12m) off-route triggers reroute ONLY on 3rd consecutive fix
    const u1 = evaluateNavigationProgress(route, state, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 10_000 });
    assert.equal(u1.shouldReroute, false);
    const u2 = evaluateNavigationProgress(route, u1.nextState, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 12_000 });
    assert.equal(u2.shouldReroute, false);
    const u3 = evaluateNavigationProgress(route, u2.nextState, { coords: offPoint, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: 14_000 });
    assert.equal(u3.shouldReroute, true);

    // Arrival within 60m with accurate GPS marks arrived=true
    const arrivedUpd = evaluateNavigationProgress(route, createInitialNavState(), {
      coords: { latitude: 10.7725, longitude: 106.6921 },
      accuracyMeters: 10,
      heading: null,
      speedMps: 1,
      timestampMs: 30_000,
    });
    assert.equal(arrivedUpd.arrived, true);
  });

  it('protects ongoing/checked_in appointments across all bulk reschedule strategies & guards prescription revision atomicity', async () => {
    const today = clinicDate();
    const preview = await previewDoctorAbsence('u-admin', {
      doctorId: 'd1',
      branchId: 'b1',
      absenceDate: today,
      session: 'morning',
    });
    const lockRes = await createDoctorAbsence('u-admin', {
      doctorId: 'd1',
      branchId: 'b1',
      absenceDate: today,
      session: 'morning',
      reason: 'Kiểm tra bảo vệ ongoing',
    });

    const ongoingAppt = preview.affected.items.find((i) => i.category === 'ongoing')!.view.appointment;
    const batch = await executeBulkReschedule('u-admin', {
      absenceId: lockRes.absence.id,
      reason: 'Thử notify_patient_reselect lên ongoing',
      instructions: [{ appointmentId: ongoingAppt.id, strategy: 'notify_patient_reselect' }],
    });
    assert.equal(batch.failed_count, 1);
    assert.equal(batch.items[0].error_code, 'ACTION_NOT_ALLOWED');
    assert.equal(db.appointments.find((a) => a.id === ongoingAppt.id)?.patient_reselect_required, false);

    // Prescription revision with invalid empty intake_times must NOT cancel existing reminders
    const apptD1 = db.appointments.find((a) => a.doctor_id === 'd1')!;
    const rx = await doctorCreatePrescription('u-d1', {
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
    await assert.rejects(
      () =>
        doctorUpdateOrCancelPrescription('u-d1', rx.prescription.id, 'revise', [
          {
            medication_name: 'Thuốc lỗi',
            strength: '100mg',
            dosage: '1 viên',
            intake_times: [],
            duration_days: 3,
            instructions: '',
          },
        ]),
      (e: unknown) => e instanceof AppError && e.code === 'PRESCRIPTION_SCHEDULE_INCOMPLETE',
    );
    const stillPending = db.medicationReminders.filter(
      (r) => r.prescription_id === rx.prescription.id && r.status === 'pending',
    );
    assert.equal(stillPending.length, 3);
  });

  it('prevents stale offline medication_mark_missed from overwriting already-taken server state', async () => {
    const reminder = db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending')!;
    await patientUpdateReminderStatus('u-p1', reminder.id, 'taken');

    await assert.rejects(
      () =>
        executeSyncQueueItem(
          {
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
          },
          true,
        ),
      (e: unknown) => e instanceof AppError && e.code === 'STATE_CHANGED',
    );
    assert.equal(db.medicationReminders.find((r) => r.id === reminder.id)?.status, 'taken');
  });
});

// ============================================================================
// FINAL AUDIT REGRESSION: CROSS-LAYER INTEGRITY, CONCURRENCY & VALIDATION
// ============================================================================
describe('Final Audit Regression: Cross-Layer Integrity & Concurrency', () => {
  it('blocks rescheduling & admin booking into locked absence slots and populates QR/branch on admin booking', async () => {
    const tomorrow = addDays(clinicDate(), 1);
    const lockRes = await createDoctorAbsence('u-admin', {
      doctorId: 'd1',
      branchId: 'b1',
      absenceDate: tomorrow,
      session: 'morning',
      reason: 'Hội nghị chuyên khoa',
    });
    const lockedSlot = db.slots.find((s) => s.absence_id === lockRes.absence.id && !s.is_booked)!;
    assert.ok(lockedSlot);
    assert.equal(slotLock(lockedSlot, db.appointments), 'ABSENCE_LOCKED');

    // Admin cannot create an appointment in a locked slot
    await assert.rejects(
      () =>
        adminCreateAppointment('u-admin', {
          patientId: 'u-p1',
          slotId: lockedSlot.id,
          reason: 'Khám thử slot bị khóa',
          status: 'confirmed',
        }),
      (e: unknown) => e instanceof AppError && e.code === 'SLOT_LOCKED',
    );

    // Admin/doctor reschedule cannot move an appointment into a locked slot
    const activeD1Appt = db.appointments.find(
      (a) => a.doctor_id === 'd1' && (a.status === 'pending' || a.status === 'confirmed') && !a.checked_in_at && !a.started_at,
    )!;
    await assert.rejects(
      () => adminReschedule('u-admin', activeD1Appt.id, lockedSlot.id),
      (e: unknown) => e instanceof AppError && e.code === 'SLOT_LOCKED',
    );

    // Newly added slots during an active absence are automatically locked
    const added = await doctorAddSlots('u-d1', [
      { slot_date: tomorrow, start_time: '07:30:00', end_time: '08:00:00' },
    ]);
    assert.equal(added.created, 1);
    const newSlot = db.slots.find((s) => s.doctor_id === 'd1' && s.slot_date === tomorrow && s.start_time === '07:30:00')!;
    assert.equal(newSlot.is_locked, true);
    assert.equal(newSlot.absence_id, lockRes.absence.id);

    // Admin booking into a free unlocked slot populates checkin_qr_token & branch_id
    const freeSlot = db.slots.find((s) => s.doctor_id === 'd2' && isSlotBookable(s))!;
    const newApptId = await adminCreateAppointment('u-admin', {
      patientId: 'u-p1',
      slotId: freeSlot.id,
      reason: 'Admin tạo lịch hợp lệ',
      status: 'confirmed',
    });
    const createdAppt = db.appointments.find((a) => a.id === newApptId)!;
    assert.ok(createdAppt.checkin_qr_token?.startsWith('QR-CC-'));
    assert.ok(createdAppt.branch_id);
  });

  it('prevents adminNoShow on future or already checked-in appointments', async () => {
    // Future confirmed appointment of u-p1 (today + 2)
    const futureAppt = db.appointments.find((a) => a.patient_id === 'u-p1' && a.status === 'confirmed')!;
    await assert.rejects(
      () => adminNoShow('u-admin', futureAppt.id),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );

    // Already checked-in appointment of d1 today
    const checkedInAppt = db.appointments.find((a) => a.status === 'confirmed' && !!a.checked_in_at && !a.started_at)!;
    await assert.rejects(
      () => adminNoShow('u-admin', checkedInAppt.id),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );
  });

  it('preserves concurrently enqueued offline mutations during processQueue execution', async () => {
    const storage = new MemoryStorage();
    const sync = new OfflineSyncManager(storage);
    const r1 = db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending')!;
    const r2 = db.medicationReminders.find((r) => r.patient_id === 'u-p1' && r.status === 'pending' && r.id !== r1.id)!;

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
      await executeSyncQueueItem(item, true);
    });

    const queueAfter = await sync.getQueue('u-p1');
    assert.equal(queueAfter.length, 2);
    assert.equal(queueAfter.find((q) => q.idempotency_key === 'concurrent-1')?.status, 'synced');
    assert.equal(queueAfter.find((q) => q.idempotency_key === 'concurrent-2')?.status, 'pending');
  });

  it('validates policy numeric bounds, absence ISO dates, deposit requirement lookup, and mock-db payment consistency', async () => {
    await assert.rejects(
      () => adminUpdateNoShowPolicy('u-admin', { deposit_amount_vnd: Number.NaN }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );
    await assert.rejects(
      () => adminUpdateNoShowPolicy('u-admin', { deposit_percent: 150 }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );
    await assert.rejects(
      () =>
        previewDoctorAbsence('u-admin', {
          doctorId: 'd1',
          branchId: 'b1',
          absenceDate: '2026-13-99',
          session: 'morning',
        }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );

    // Deposit requirement helper reflects policy + flag
    await adminSetPatientDepositFlag('u-admin', 'u-p1', true, 'Kiểm tra đặt cọc');
    assert.equal((await getPatientDepositRequirement('u-p1')).required, false);
    await adminUpdateNoShowPolicy('u-admin', { enabled: true, deposit_amount_vnd: 120_000 });
    const req = await getPatientDepositRequirement('u-p1');
    assert.equal(req.required, true);
    assert.equal(req.depositAmountVnd, 120_000);

    // Mock DB integrity: pending payments exist, no orphan refunded status, inactive d7 has no future appointments
    assert.ok(db.payments.some((p) => p.status === 'pending'));
    const refundedPaymentApptIds = new Set(db.payments.filter((p) => p.status === 'refunded').map((p) => p.appointment_id));
    for (const a of db.appointments) {
      if (a.payment_status === 'refunded') {
        assert.ok(refundedPaymentApptIds.has(a.id), `Appointment ${a.id} marked refunded without Payment`);
      }
    }
    const today = clinicDate();
    const d7Future = db.appointments.filter((a) => {
      if (a.doctor_id !== 'd7') return false;
      const sl = db.slots.find((s) => s.id === a.slot_id);
      return !!sl && sl.slot_date >= today;
    });
    assert.equal(d7Future.length, 0);
  });

  it('enforces patient RBAC on booking, deposit-hold protection on confirm, prescription/follow-up state & date validation, and follow-up reset on cancel', async () => {
    const freeSlot = db.slots.find((s) => s.doctor_id === 'd1' && isSlotBookable(s))!;

    // 1. Non-patient cannot call bookAppointment
    await assert.rejects(
      () => bookAppointment('u-d1', freeSlot.id, 'Doctor trying to book'),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // 2. Manual confirm by admin or doctor cannot bypass deposit hold
    const heldAppt = await bookAppointment('u-p1', freeSlot.id, 'Held booking');
    const rawHeld = db.appointments.find((a) => a.id === heldAppt.appointment.id)!;
    rawHeld.hold_expires_at = new Date(Date.now() + 15 * 60_000).toISOString();
    await assert.rejects(
      () => adminConfirm('u-admin', [rawHeld.id]),
      (e: unknown) => e instanceof AppError && e.code === 'STATE_CHANGED',
    );
    await assert.rejects(
      () => doctorAct('u-d1', rawHeld.id, 'confirm'),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );

    // 3. Prescription & follow-up reject pending/cancelled appointments and impossible calendar dates
    await assert.rejects(
      () =>
        doctorCreatePrescription('u-d1', {
          appointmentId: rawHeld.id,
          diagnosis: 'Pending appt',
          instructions: '',
          items: [{ medication_name: 'Med', strength: '', dosage: '1v', intake_times: ['08:00'], duration_days: 3, instructions: '' }],
        }),
      (e: unknown) => e instanceof AppError && e.code === 'ACTION_NOT_ALLOWED',
    );
    const confirmedD1 = db.appointments.find((a) => a.doctor_id === 'd1' && (a.status === 'confirmed' || a.status === 'completed'))!;
    await assert.rejects(
      () => doctorCreateFollowUp('u-d1', { appointmentId: confirmedD1.id, recommendedDate: '2026-02-31', reason: 'Impossible date' }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );
    await assert.rejects(
      () =>
        doctorCreatePrescription('u-d1', {
          appointmentId: confirmedD1.id,
          diagnosis: 'Over limit',
          instructions: '',
          items: [{ medication_name: 'Med', strength: '', dosage: '1v', intake_times: ['08:00'], duration_days: 999, instructions: '' }],
        }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );

    // Cancelled prescription cannot be revised back to active
    const rx = await doctorCreatePrescription('u-d1', {
      appointmentId: confirmedD1.id,
      diagnosis: 'Valid rx',
      instructions: '',
      items: [{ medication_name: 'Paracetamol', strength: '500mg', dosage: '1v', intake_times: ['08:00'], duration_days: 2, instructions: '' }],
    });
    await doctorUpdateOrCancelPrescription('u-d1', rx.prescription.id, 'cancel', undefined, 'Ngừng thuốc');
    await assert.rejects(
      () =>
        doctorUpdateOrCancelPrescription('u-d1', rx.prescription.id, 'revise', [
          { medication_name: 'Paracetamol', strength: '500mg', dosage: '1v', intake_times: ['08:00'], duration_days: 2, instructions: '' },
        ]),
      (e: unknown) => e instanceof AppError && e.code === 'STATE_CHANGED',
    );

    // 4. Cancelling a follow-up booking resets FollowUp back to pending
    const fu = await doctorCreateFollowUp('u-d1', {
      appointmentId: confirmedD1.id,
      recommendedDate: addDays(clinicDate(), 7),
      reason: 'Tái khám kiểm tra',
    });
    const fuSlot = db.slots.find((s) => s.doctor_id === 'd1' && isSlotBookable(s))!;
    const bookedFu = await patientBookFollowUp(confirmedD1.patient_id, fu.id, fuSlot.id);
    assert.equal(db.followUps.find((f) => f.id === fu.id)?.status, 'booked');
    await cancelByPatient(confirmedD1.patient_id, bookedFu.appointment.appointment.id, 'Bận đột xuất');
    assert.equal(db.followUps.find((f) => f.id === fu.id)?.status, 'pending');
    assert.equal(db.followUps.find((f) => f.id === fu.id)?.booked_appointment_id, null);

    // 5. Profile calendar DOB validation, planSlots duration guard, adminDeleteSpecialty NOT_FOUND
    const dobErr = validateProfile({
      full_name: 'Nguyễn Văn A',
      phone: '0901234567',
      date_of_birth: '2000-02-31',
      gender: 'male',
      address: '',
    });
    assert.equal(dobErr.date_of_birth, 'DOB_INVALID');
    const badPlan = planSlots(
      { from: addDays(clinicDate(), 1), to: addDays(clinicDate(), 1), weekdays: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '10:00', duration: 0 },
      [],
    );
    assert.equal(badPlan.error, 'TIME_INVALID');
    await assert.rejects(
      () => adminDeleteSpecialty('u-admin', 'non-existent-specialty'),
      (e: unknown) => e instanceof AppError && e.code === 'NOT_FOUND',
    );

    // 6. OfflineSyncManager does not resurrect cleared queue after logout during processQueue
    const storage = new MemoryStorage();
    const mgr = new OfflineSyncManager(storage);
    await mgr.enqueue({
      userId: 'u-logout',
      type: 'cancel_appointment',
      idempotencyKey: 'k-logout',
      payload: { appointmentId: '999' },
    });
    await mgr.processQueue('u-logout', async () => {
      await mgr.clearUserData('u-logout');
    });
    assert.equal((await mgr.getQueue('u-logout')).length, 0);
  });
});
