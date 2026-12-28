import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { adminSetDoctorActive } from '../src/core/data/admin-repository';
import {
  adminListBranchLocationHistory,
  adminRestoreBranchLocation,
  adminSaveBranch,
  adminUpdateGpsSettings,
  getGpsSettings,
} from '../src/core/data/branch-repository';
import { saveProfessional } from '../src/core/data/clinic-repository';
import { adminUploadFloorplanImage } from '../src/core/data/indoor-repository';
import {
  adminCreateLocationQr,
  adminListLocationQrHistory,
  adminListLocationQrs,
  adminReplaceLocationQr,
  adminRevokeLocationQr,
  doctorCreateRoomQr,
  doctorRevokeMyQr,
  getDoctorQrWorkspace,
  verifyLocationQr,
} from '../src/core/data/location-qr-repository';
import { toAppError } from '../src/core/data/remote';
import { db, resetDb } from '../src/core/data/store';
import { formatDistanceWithUnit } from '../src/core/domain/geo-rules';
import { AppError } from '../src/core/errors';

const ADMIN_ID = 'u-admin';
const DOCTOR_ID = 'u-d1';
const PATIENT_ID = 'u-p1';

describe('Dynamic GPS Config, Branch History Restore & Floorplan Storage', () => {
  it('enforces safe bounds and Admin-only RBAC on GPS business settings', async () => {
    resetDb();

    const initial = await getGpsSettings();
    assert.equal(initial.distance_unit, 'km');
    assert.equal(initial.search_radius_km, 25);

    // Non-admin blocked
    await assert.rejects(
      () => adminUpdateGpsSettings(DOCTOR_ID, { distance_unit: 'm' }),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => adminUpdateGpsSettings(PATIENT_ID, { search_radius_km: 15 }),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );

    // Out-of-bounds values rejected
    await assert.rejects(
      () => adminUpdateGpsSettings(ADMIN_ID, { search_radius_km: 500 }),
      (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
    );
    await assert.rejects(
      () => adminUpdateGpsSettings(ADMIN_ID, { accuracy_threshold_meters: 2 }),
      (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
    );
    await assert.rejects(
      () => adminUpdateGpsSettings(ADMIN_ID, { update_interval_seconds: 0 }),
      (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
    );

    // Valid update succeeds and persists
    const updated = await adminUpdateGpsSettings(ADMIN_ID, {
      distance_unit: 'm',
      search_radius_km: 40,
      accuracy_threshold_meters: 80,
      update_interval_seconds: 10,
      visibility_policy: 'always_show',
      routing_profile: 'walking',
    });
    assert.equal(updated.distance_unit, 'm');
    assert.equal(updated.search_radius_km, 40);
    assert.equal(updated.routing_profile, 'walking');
    assert.equal(formatDistanceWithUnit(1.25, 'm'), '1250 m');
    assert.equal(formatDistanceWithUnit(1.25, 'km'), '1.3 km');
  });

  it('saves extended branch metadata and restores previous coordinates from audit history', async () => {
    resetDb();

    const created = await adminSaveBranch(ADMIN_ID, {
      code: 'HN-01',
      name: 'ClinicCare Hà Nội',
      address: '10 Tràng Tiền, Hoàn Kiếm, Hà Nội',
      country: 'Việt Nam',
      city: 'Hà Nội',
      district: 'Quận Hoàn Kiếm',
      description: 'Cơ sở miền Bắc',
      latitude: 21.0245,
      longitude: 105.8552,
      phone: '024 3999 8888',
      emergency_phone: '1900 6868',
      operating_hours: '07:30 - 18:00',
      contact_email: 'hn@cliniccare.vn',
      is_active: true,
      reason: 'Khởi tạo cơ sở Hà Nội',
    });
    assert.equal(created.code, 'HN-01');
    assert.equal(created.location_version, 1);

    // Move from Hà Nội to Đà Nẵng
    const moved = await adminSaveBranch(ADMIN_ID, {
      id: created.id,
      code: 'DN-01',
      name: 'ClinicCare Đà Nẵng',
      address: '155 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      country: 'Việt Nam',
      city: 'Đà Nẵng',
      district: 'Quận Hải Châu',
      description: 'Cơ sở miền Trung',
      latitude: 16.0609,
      longitude: 108.2145,
      phone: '0236 3888 999',
      emergency_phone: '1900 6868',
      operating_hours: '07:30 - 18:00',
      contact_email: 'dn@cliniccare.vn',
      is_active: true,
      reason: 'Chuyển sang Đà Nẵng',
    });
    assert.equal(moved.city, 'Đà Nẵng');
    assert.equal(moved.location_version, 2);

    const history = await adminListBranchLocationHistory(ADMIN_ID, created.id);
    assert.equal(history.length, 2);
    const v1History = history.find((h) => h.new_version === 1)!;

    // Restore v1 (Hà Nội)
    const restored = await adminRestoreBranchLocation(ADMIN_ID, v1History.id, 'Khôi phục tọa độ Hà Nội');
    assert.equal(restored.city, 'Hà Nội');
    assert.equal(restored.latitude, 21.0245);
    assert.equal(restored.location_version, 3);
  });

  it('enforces Admin RBAC on floorplan storage upload and returns a storage URI (not raw base64)', async () => {
    resetDb();
    await assert.rejects(
      () => adminUploadFloorplanImage(DOCTOR_ID, 'b1', 'fl-1', 'AAAA', 'image/jpeg'),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );
    const uri = await adminUploadFloorplanImage(ADMIN_ID, 'b1', 'fl-1', 'AAAA', 'image/jpeg');
    assert.ok(!uri.startsWith('data:'));
    assert.ok(uri.includes('floorplans'));
  });
});

describe('Unified QR Lifecycle (Admin → Supabase → Doctor → Patient)', () => {
  it('supports Admin QR creation, verification, replacement, revocation, expiry & error states', async () => {
    resetDb();

    // Non-admin cannot create Admin QR
    await assert.rejects(
      () => adminCreateLocationQr(PATIENT_ID, { qr_type: 'branch', branch_id: 'b1', label: 'Fake QR' }),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );

    const reception = db.indoor.objects.find((o) => o.branch_id === 'b1' && o.object_type === 'reception' && o.is_active)!;
    const qr = await adminCreateLocationQr(ADMIN_ID, {
      qr_type: 'reception',
      building_id: reception.building_id,
      floor_id: reception.floor_id,
      room_object_id: reception.id,
      room_code: reception.code,
      node_id: reception.entry_node_id,
      map_version_id: reception.map_version_id,
      branch_id: 'b1',
      label: 'Quầy tiếp nhận Tầng 1',
      location_hint: 'Cạnh cửa chính',
    });
    assert.ok(qr.token.startsWith('CCQR:v1:'));
    assert.equal(qr.status, 'active');

    // Patient verifies valid QR
    const okRes = await verifyLocationQr(qr.token, 'b1');
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.location.branchId, 'b1');
      assert.equal(okRes.qr.qrType, 'reception');
      assert.equal(okRes.doctor, null);
    }

    // Wrong branch rejected
    const wrongBranch = await verifyLocationQr(qr.token, 'b2');
    assert.equal(wrongBranch.ok, false);
    assert.equal((wrongBranch as { errorCode?: string }).errorCode, 'WRONG_BRANCH');

    // Replace QR: old becomes QR_REPLACED, new v2 is active
    const replaced = await adminReplaceLocationQr(ADMIN_ID, qr.id, 'In lại tem mới');
    assert.equal(replaced.version, 2);
    assert.ok(replaced.token !== qr.token);

    const oldCheck = await verifyLocationQr(qr.token, 'b1');
    assert.equal(oldCheck.ok, false);
    assert.equal((oldCheck as { errorCode?: string }).errorCode, 'QR_REPLACED');

    const newCheck = await verifyLocationQr(replaced.token, 'b1');
    assert.equal(newCheck.ok, true);

    // Revoke v2: becomes QR_REVOKED
    await adminRevokeLocationQr(ADMIN_ID, replaced.id, 'Đóng quầy tạm thời');
    const revokedCheck = await verifyLocationQr(replaced.token, 'b1');
    assert.equal(revokedCheck.ok, false);
    assert.equal((revokedCheck as { errorCode?: string }).errorCode, 'QR_REVOKED');

    // Expired QR returns QR_EXPIRED
    const expiredQr = await adminCreateLocationQr(ADMIN_ID, {
      qr_type: 'branch',
      branch_id: 'b1',
      label: 'QR tạm thời',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    const expCheck = await verifyLocationQr(expiredQr.token, 'b1');
    assert.equal(expCheck.ok, false);
    assert.equal((expCheck as { errorCode?: string }).errorCode, 'QR_EXPIRED');

    // Invalid format & unknown token
    const badFmt = await verifyLocationQr('RANDOM-STRING-123');
    assert.equal(badFmt.ok, false);
    assert.equal((badFmt as { errorCode?: string }).errorCode, 'INVALID_QR_FORMAT');

    const unknown = await verifyLocationQr('CCQR:v1:doesnotexist000000000000');
    assert.equal(unknown.ok, false);
    assert.equal((unknown as { errorCode?: string }).errorCode, 'QR_NOT_FOUND');

    // Audit history captured
    const allQrs = await adminListLocationQrs(ADMIN_ID, 'b1');
    assert.ok(allQrs.length >= 3);
    const qrHist = await adminListLocationQrHistory(ADMIN_ID, 'b1');
    assert.ok(qrHist.some((h) => h.action === 'replaced'));
    assert.ok(qrHist.some((h) => h.action === 'revoked'));
  });

  it('manages Doctor room QR with strict ownership, privacy protection, and auto-revocation on room/status change', async () => {
    resetDb();

    // Patient cannot call doctorCreateRoomQr
    await assert.rejects(
      () => doctorCreateRoomQr(PATIENT_ID),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );

    const ws = await getDoctorQrWorkspace(DOCTOR_ID);
    assert.ok(ws);
    assert.ok(ws.fullName.length > 0);
    assert.ok(ws.roomCode.length > 0);

    // Doctor creates QR; second call with forceNew=false reuses the same QR without creating duplicates
    const qr1 = await doctorCreateRoomQr(DOCTOR_ID, { forceNew: false });
    const qr1Reused = await doctorCreateRoomQr(DOCTOR_ID, { forceNew: false });
    assert.equal(qr1.id, qr1Reused.id);
    assert.equal(qr1.token, qr1Reused.token);

    // Patient scans Doctor QR -> gets ONLY public doctor info (never private phone/email)
    const verified = await verifyLocationQr(qr1.token);
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.ok(verified.doctor);
      assert.equal(verified.doctor.fullName, ws.fullName);
      assert.equal('phone' in verified.doctor, false);
      assert.equal('email' in verified.doctor, false);
    }

    // Doctor changes room -> previous active QR is auto-revoked!
    await saveProfessional(DOCTOR_ID, {
      bio: 'Updated bio',
      room: 'P.999',
      consultation_fee: 300000,
    });
    const afterRoomChange = await verifyLocationQr(qr1.token);
    assert.equal(afterRoomChange.ok, false);
    assert.equal((afterRoomChange as { errorCode?: string }).errorCode, 'QR_REVOKED');

    // Doctor generates a new QR: Admin's authoritative published map assignment (P.201) takes precedence
    // so a doctor cannot self-assign an arbitrary unverified room code ('P.999').
    const qr2 = await doctorCreateRoomQr(DOCTOR_ID, { forceNew: false });
    assert.equal(qr2.room_code, ws.roomCode);
    await doctorRevokeMyQr(DOCTOR_ID, qr2.id, 'Nghỉ phép');
    const afterManualRevoke = await verifyLocationQr(qr2.token);
    assert.equal(afterManualRevoke.ok, false);
    assert.equal((afterManualRevoke as { errorCode?: string }).errorCode, 'QR_REVOKED');

    // Deactivated doctor cannot generate a QR
    const docRecord = db.doctors.find((d) => d.profile_id === DOCTOR_ID)!;
    await adminSetDoctorActive(ADMIN_ID, docRecord.id, false);
    await assert.rejects(
      () => doctorCreateRoomQr(DOCTOR_ID),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );
  });

  it('rejects duplicate branch codes and maps PostgREST missing-schema errors to SCHEMA_OUTDATED', async () => {
    resetDb();

    await adminSaveBranch(ADMIN_ID, {
      id: 'b1',
      code: 'HQ-01',
      name: 'ClinicCare Q1',
      address: '125 Nguyễn Trãi, Q1, TP.HCM',
      city: 'TP.HCM',
      district: 'Quận 1',
      latitude: 10.7719,
      longitude: 106.6938,
      phone: '',
      emergency_phone: '',
      operating_hours: '',
      contact_email: '',
      is_active: true,
    });

    await assert.rejects(
      () =>
        adminSaveBranch(ADMIN_ID, {
          code: 'hq-01',
          name: 'Duplicate Code Branch',
          address: '155 Nguyễn Văn Linh, Đà Nẵng',
          city: 'Đà Nẵng',
          district: 'Hải Châu',
          latitude: 16.0605,
          longitude: 108.2121,
          phone: '',
          emergency_phone: '',
          operating_hours: '',
          contact_email: '',
          is_active: true,
        }),
      (err: unknown) => err instanceof AppError && err.code === 'NAME_TAKEN',
    );

    assert.equal(toAppError({ code: 'PGRST202', message: 'Could not find the function' }).code, 'SCHEMA_OUTDATED');
    assert.equal(toAppError({ code: 'PGRST205', message: 'Could not find the table' }).code, 'SCHEMA_OUTDATED');
  });
});
