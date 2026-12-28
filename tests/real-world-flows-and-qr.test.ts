import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createDoctorAbsence,
  executeBulkReschedule,
  reopenDoctorAbsence,
} from '../src/core/data/absence-repository';
import { adminSetPatientDepositFlag } from '../src/core/data/analytics-repository';
import { adminCheckBranchDependencies, adminSaveBranch, adminSetBranchStatus } from '../src/core/data/branch-repository';
import {
  adminCheckBuildingDependencies,
  adminCheckFloorDependencies,
  adminCheckRoomDependencies,
  adminCreateDraftMap,
  adminPublishMapVersion,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  getPublishedIndoorMap,
} from '../src/core/data/indoor-repository';
import {
  adminCreateLocationQr,
  adminReplaceLocationQr,
  adminRevokeLocationQr,
  doctorCreateRoomQr,
  extractQrToken,
  getDoctorQrWorkspace,
  verifyLocationQr,
} from '../src/core/data/location-qr-repository';
import { db } from '../src/core/data/store';
import { isSlotInAbsenceSession, rankSubstituteDoctors } from '../src/core/domain/absence-rules';
import { validateIndoorMapBundle } from '../src/core/domain/indoor-validation';
import { OfflineSyncManager } from '../src/core/offline/sync-engine';
import { clearUserScopedStorage, MemoryStorage } from '../src/core/storage/storage';
import { qrToDataUri, qrToPng } from '../src/core/utils/png';
import { encodeQr } from '../src/core/utils/qr';

describe('Real-World Verification: ISO/IEC 18004 QR Encoder, PNG & Deep-Link Extraction', () => {
  it('encodes short, medium, and long URL/token payloads (Versions 1-10 Level M) with valid finder/timing patterns and PNG data URI', () => {
    const payloads = [
      'CCQR:v1:abc123def456ghi789jkl012',
      'CC-INDOOR:b1:qr1:abcd',
      'https://cliniccare.app/indoor-nav?token=CCQR:v1:abc123def456ghi789jkl012&branch=b1',
      'https://cliniccare.app/indoor-nav?token=CCQR:v1:0123456789abcdef0123456789abcdef&branch=b1&building=bld-a&floor=fl-1&room=P101&extra=vietnamese-utf8-phòng-khám-nội-tổng-quát',
    ];

    for (const text of payloads) {
      const matrix = encodeQr(text);
      assert.ok(matrix, `Expected non-null QR matrix for payload length ${text.length}`);
      const n = matrix.length;
      assert.equal(n % 4, 1, `QR dimension ${n} must satisfy 17 + 4*version`);
      assert.equal(matrix[0].length, n, 'QR matrix must be square');

      // Verify top-left, top-right, bottom-left 7x7 finder pattern centers & borders
      for (const [r0, c0] of [[3, 3], [3, n - 4], [n - 4, 3]]) {
        assert.equal(matrix[r0][c0], true, 'Finder center must be dark');
        assert.equal(matrix[r0 - 2][c0 - 2], false, 'Finder inner white ring must be light');
        assert.equal(matrix[r0 - 3][c0 - 3], true, 'Finder outer dark ring must be dark');
      }

      // Verify timing patterns on row 6 and col 6
      for (let i = 8; i < n - 8; i++) {
        assert.equal(matrix[6][i], i % 2 === 0, `Horizontal timing bit at ${i}`);
        assert.equal(matrix[i][6], i % 2 === 0, `Vertical timing bit at ${i}`);
      }

      // Verify dark module at (n - 8, 8)
      assert.equal(matrix[n - 8][8], true, 'ISO 18004 dark module must be set');

      // Verify lossless PNG & base64 data URI output
      const png = qrToPng(matrix, 8, 4);
      assert.equal(png[0], 0x89);
      assert.equal(png[1], 0x50); // P
      assert.equal(png[2], 0x4e); // N
      assert.equal(png[3], 0x47); // G
      const dataUri = qrToDataUri(matrix, 8, 4);
      assert.ok(dataUri.startsWith('data:image/png;base64,'));
    }
  });

  it('extracts CCQR:v1 and CC-INDOOR tokens cleanly from raw strings and wrapped deep-link URLs', () => {
    assert.equal(extractQrToken('CCQR:v1:token123'), 'CCQR:v1:token123');
    assert.equal(
      extractQrToken('https://cliniccare.app/qr?token=CCQR%3Av1%3Atoken123&branch=b1'),
      'CCQR:v1:token123',
    );
    assert.equal(
      extractQrToken('cliniccare://indoor?code=CC-INDOOR:b1:qr99:1234'),
      'CC-INDOOR:b1:qr99:1234',
    );
  });
});

describe('Real-World Verification: Admin QR Lifecycle, Doctor Workspace & Multi-Table Dependencies', () => {
  it('Flow 3 & 4: Admin creates QR, verifies, revokes, replaces expired QR with fresh expiry, and Doctor sees Admin room QR', async () => {
    const adminId = db.profiles.find((p) => p.role === 'admin')!.id;
    const branchId = db.branches[0].id;
    const doctor = db.doctors.find((d) => d.is_active && d.branch_id === branchId && d.room.trim() !== '')!;

    // Admin creates an already-expired QR for testing replace expiry reset
    const expiredIso = new Date(Date.now() - 86_400_000).toISOString();
    const adminQr = await adminCreateLocationQr(adminId, {
      qr_type: 'room',
      branch_id: branchId,
      room_code: doctor.room,
      label: `QR Phòng ${doctor.room}`,
      expires_at: expiredIso,
    });

    // Scanning expired QR returns QR_EXPIRED
    const expiredRes = await verifyLocationQr(adminQr.token);
    assert.equal(expiredRes.ok, false);
    if (expiredRes.ok === false) assert.equal(expiredRes.errorCode, 'QR_EXPIRED');

    // Admin replaces expired QR -> new QR must NOT inherit past expiry and must verify OK!
    const replaced = await adminReplaceLocationQr(adminId, adminQr.id, 'Cấp lại QR mới');
    assert.equal(replaced.status, 'active');
    assert.equal(replaced.expires_at, null);
    const verifiedNew = await verifyLocationQr(replaced.token);
    assert.equal(verifiedNew.ok, true);

    // Doctor workspace sees Admin's published room QR without overriding it
    const ws = await getDoctorQrWorkspace(doctor.profile_id);
    assert.ok(ws);
    assert.equal(ws.adminRoomQr?.id, replaced.id);

    // Doctor generates personal room QR and verifies it
    const docQr = await doctorCreateRoomQr(doctor.profile_id, { forceNew: true });
    const docVerified = await verifyLocationQr(docQr.token);
    assert.equal(docVerified.ok, true);
    if (docVerified.ok) {
      assert.equal(docVerified.doctor?.id, doctor.id);
    }

    // Admin revokes replaced QR -> scanning old token returns QR_REVOKED
    await adminRevokeLocationQr(adminId, replaced.id, 'Thu hồi kiểm thử');
    const revokedRes = await verifyLocationQr(replaced.token);
    assert.equal(revokedRes.ok, false);
    if (revokedRes.ok === false) assert.equal(revokedRes.errorCode, 'QR_REVOKED');
  });

  it('Flow 1 & 2: Validates rotated wall collision, doctor_office reachability, and room/floor/building/branch dependency checks', async () => {
    const adminId = db.profiles.find((p) => p.role === 'admin')!.id;
    const branch = await adminSaveBranch(adminId, {
      code: 'TST-RW',
      name: 'Chi nhánh Kiểm thử Thực tế',
      address: '100 Nguyễn Văn Linh, Đà Nẵng',
      latitude: 16.061,
      longitude: 108.221,
      phone: '0236111222',
      emergency_phone: '115',
      operating_hours: '07:00 - 17:00',
      contact_email: 'test@cliniccare.vn',
      is_active: true,
      status: 'active',
    });

    const bld = await adminSaveBuilding(adminId, {
      branch_id: branch.id,
      code: 'A',
      name: 'Tòa A',
    });
    const fl = await adminSaveFloor(adminId, {
      branch_id: branch.id,
      building_id: bld.id,
      code: 'F1',
      floor_number: 1,
      name: 'Tầng 1',
      width_meters: 20,
      height_meters: 15,
    });

    const draft = await adminCreateDraftMap(adminId, branch.id, { title: 'Bản nháp kiểm thử', cloneFromVersionId: null });
    const nEntrance = {
      id: 'n-rw-ent',
      map_version_id: draft.version.id,
      branch_id: branch.id,
      building_id: bld.id,
      floor_id: fl.id,
      x: 2,
      y: 7,
      node_type: 'entrance' as const,
      label: 'Cổng chính',
      room_id: null,
      connector_group_id: null,
      is_public_start: true,
      is_active: true,
    };
    const nRoom = {
      id: 'n-rw-room',
      map_version_id: draft.version.id,
      branch_id: branch.id,
      building_id: bld.id,
      floor_id: fl.id,
      x: 14,
      y: 7,
      node_type: 'room_door' as const,
      label: 'Cửa P101',
      room_id: 'obj-rw-doc',
      connector_group_id: null,
      is_public_start: false,
      is_active: true,
    };
    const docOffice = {
      id: 'obj-rw-doc',
      map_version_id: draft.version.id,
      branch_id: branch.id,
      building_id: bld.id,
      floor_id: fl.id,
      object_type: 'doctor_office' as const,
      x: 14,
      y: 5,
      width: 4,
      height: 4,
      code: 'P101',
      name: 'Phòng BS Nội',
      department: 'Nội',
      specialty_id: null,
      doctor_ids: [],
      service_tags: [],
      description: '',
      is_walkable: false,
      is_restricted: false,
      is_active: true,
      is_visible: true,
      entry_node_id: nRoom.id,
      sort_order: 1,
    };
    const rotatedWall = {
      id: 'obj-rw-wall',
      map_version_id: draft.version.id,
      branch_id: branch.id,
      building_id: bld.id,
      floor_id: fl.id,
      object_type: 'wall' as const,
      x: 7,
      y: 6.5,
      width: 4,
      height: 0.6,
      rotation_deg: 90,
      code: '',
      name: 'Tường ngăn xoay 90°',
      department: '',
      specialty_id: null,
      doctor_ids: [],
      service_tags: [],
      description: '',
      is_walkable: false,
      is_restricted: false,
      is_active: true,
      is_visible: true,
      entry_node_id: null,
      sort_order: 2,
    };
    const edgeThroughWall = {
      id: 'e-rw-1',
      map_version_id: draft.version.id,
      branch_id: branch.id,
      from_node_id: nEntrance.id,
      to_node_id: nRoom.id,
      distance_meters: 12,
      edge_type: 'corridor' as const,
      is_bidirectional: true,
      is_open: true,
      closed_reason: '',
      wheelchair_accessible: true,
      is_restricted: false,
      restriction_note: '',
    };

    // Rotated wall collision must be detected!
    const badReport = validateIndoorMapBundle({
      branchId: branch.id,
      version: draft.version,
      buildings: [bld],
      floors: [fl],
      objects: [docOffice, rotatedWall],
      nodes: [nEntrance, nRoom],
      edges: [edgeThroughWall],
      qrLocations: [],
    });
    assert.equal(badReport.isValid, false);
    assert.ok(badReport.issues.some((i) => i.code === 'EDGE_CROSSES_WALL'));

    // Save clean map without blocking wall & publish
    await adminSaveDraftContents(adminId, draft.version.id, {
      objects: [docOffice],
      nodes: [nEntrance, nRoom],
      edges: [edgeThroughWall],
    });
    await adminPublishMapVersion(adminId, draft.version.id);
    const pub = await getPublishedIndoorMap(branch.id);
    assert.ok(pub);
    assert.equal(pub.objects.length, 1);

    // Multi-table dependency checks accurately prevent hard delete
    const branchDeps = await adminCheckBranchDependencies(adminId, branch.id);
    assert.equal(branchDeps.canHardDelete, false);
    const bldDeps = await adminCheckBuildingDependencies(adminId, bld.id);
    assert.equal(bldDeps.canHardDelete, false);
    const flDeps = await adminCheckFloorDependencies(adminId, fl.id);
    assert.equal(flDeps.canHardDelete, false);
    const roomDeps = await adminCheckRoomDependencies(adminId, docOffice.id, 'P101');
    assert.equal(roomDeps.hasDependencies, false);

    // Suspend branch keeps historical data intact
    const susp = await adminSetBranchStatus(adminId, branch.id, 'inactive', { reason: 'Bảo trì' });
    assert.equal(susp.branch.status, 'inactive');
  });
});

describe('Real-World Verification: Offline Isolation, Bulk Reschedule & Deposit Flag Guard', () => {
  it('Flow 7: Offline forceRetryFailed resets retry budget and clearUserScopedStorage purges med reminders too', async () => {
    const storage = new MemoryStorage();
    const mgr = new OfflineSyncManager(storage);
    await storage.setItem('cc_med_reminders:u-test', JSON.stringify({ enabled: true }));

    await mgr.enqueue({
      userId: 'u-test',
      type: 'medication_mark_taken',
      payload: { reminderId: 'rem-1' },
      idempotencyKey: 'idem-retry-1',
      maxAttempts: 2,
    });

    // Fail twice with network error -> becomes 'failed'
    const netErr = () => Promise.reject(new Error('Network request failed'));
    await mgr.processQueue('u-test', netErr, { now: new Date('2026-12-28T10:00:00Z') });
    await mgr.processQueue('u-test', netErr, { now: new Date('2026-12-28T10:05:00Z') });
    let q = await mgr.getQueue('u-test');
    assert.equal(q[0].status, 'failed');

    // User clicks Retry -> resets attempts budget; if 1 transient network error happens, stays 'pending' (not immediately 'failed')
    await mgr.processQueue('u-test', netErr, { forceRetryFailed: true, now: new Date('2026-12-28T10:10:00Z') });
    q = await mgr.getQueue('u-test');
    assert.equal(q[0].status, 'pending');
    assert.equal(q[0].attempts, 1);

    // Logout purges BOTH cc_offline_v1:u-test:* and cc_med_reminders:u-test
    await clearUserScopedStorage(storage, 'u-test');
    assert.equal(await storage.getItem('cc_med_reminders:u-test'), null);
    assert.equal((await mgr.getQueue('u-test')).length, 0);
  });

  it('Flow 8: Bulk Reschedule covers 11:30-12:30 afternoon overlap, enforces same specialty, and avoids double-booking on reopen', async () => {
    // Boundary check: 11:30-12:30 spans noon -> matches afternoon
    assert.equal(
      isSlotInAbsenceSession({ slot_date: '2026-12-29', start_time: '11:30', end_time: '12:30' }, '2026-12-29', 'afternoon'),
      true,
    );

    // Same-specialty filter in rankSubstituteDoctors
    const docA = db.doctors[0];
    const diffSpecDoc = db.doctors.find((d) => d.specialty_id !== docA.specialty_id && d.is_active);
    if (diffSpecDoc) {
      const cardA = {
        doctor: docA,
        profile: db.profiles.find((p) => p.id === docA.profile_id)!,
        specialty: db.specialties.find((s) => s.id === docA.specialty_id)!,
      };
      const cardOther = {
        doctor: diffSpecDoc,
        profile: db.profiles.find((p) => p.id === diffSpecDoc.profile_id)!,
        specialty: db.specialties.find((s) => s.id === diffSpecDoc.specialty_id)!,
      };
      const suggestions = rankSubstituteDoctors({
        absentDoctor: cardA,
        branchId: docA.branch_id ?? 'b1',
        absenceDate: '2026-12-29',
        session: 'full_day',
        candidates: [cardOther],
        allSlots: [
          {
            id: 'sl-diff-spec',
            doctor_id: diffSpecDoc.id,
            slot_date: '2026-12-30',
            start_time: '09:00',
            end_time: '09:30',
            is_booked: false,
            is_locked: false,
          },
        ],
        activeAbsences: [],
        requireSameSpecialty: true,
        now: new Date('2026-12-28T08:00:00Z'),
      });
      assert.equal(suggestions.length, 0, 'Different-specialty doctor must be excluded when requireSameSpecialty is enabled');
    }

    // Reopening absence after notify_patient_reselect must NOT free oldSlot.is_booked
    const adminId = db.profiles.find((p) => p.role === 'admin')!.id;
    const patientId = db.profiles.find((p) => p.role === 'patient')!.id;
    const slotId = 'sl-rw-reselect';
    db.slots.push({
      id: slotId,
      doctor_id: docA.id,
      slot_date: '2027-01-15',
      start_time: '08:00',
      end_time: '08:30',
      is_booked: true,
      is_locked: false,
    });
    const apptId = 'ap-rw-reselect';
    db.appointments.push({
      id: apptId,
      patient_id: patientId,
      doctor_id: docA.id,
      slot_id: slotId,
      branch_id: docA.branch_id ?? 'b1',
      status: 'confirmed',
      reason: 'Khám kiểm thử',
      cancel_reason: '',
      doctor_note: '',
      checked_in_at: null,
      started_at: null,
      completed_at: null,
      payment_status: 'unpaid',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const abs = await createDoctorAbsence(adminId, {
      doctorId: docA.id,
      branchId: docA.branch_id ?? 'b1',
      absenceDate: '2027-01-15',
      session: 'morning',
      reason: 'Nghỉ đột xuất kiểm thử',
    });
    await executeBulkReschedule(adminId, {
      absenceId: abs.absence.id,
      reason: 'Điều phối kiểm thử',
      instructions: [{ appointmentId: apptId, strategy: 'notify_patient_reselect' }],
    });
    await reopenDoctorAbsence(adminId, abs.absence.id);
    const slotAfter = db.slots.find((s) => s.id === slotId)!;
    assert.equal(slotAfter.is_booked, true, 'oldSlot must remain booked so reopening cannot double-book it');
  });

  it('Flow 10: adminSetPatientDepositFlag requires non-empty reason and avoids duplicate redundant flags', async () => {
    const adminId = db.profiles.find((p) => p.role === 'admin')!.id;
    const patientId = db.profiles.find((p) => p.role === 'patient')!.id;

    await assert.rejects(
      () => adminSetPatientDepositFlag(adminId, patientId, true, '   '),
      (err: unknown) => err instanceof Error && err.message.includes('REASON_REQUIRED'),
    );

    const beforeHistoryLen = db.patientRiskFlagHistory.length;
    await adminSetPatientDepositFlag(adminId, patientId, true, 'Tỷ lệ no-show vượt ngưỡng');
    const afterFirstLen = db.patientRiskFlagHistory.length;
    assert.equal(afterFirstLen, beforeHistoryLen + 1);

    // Calling again with same state is a safe no-op (no duplicate audit/notification spam)
    await adminSetPatientDepositFlag(adminId, patientId, true, 'Gọi lại trùng trạng thái');
    assert.equal(db.patientRiskFlagHistory.length, afterFirstLen);
  });
});
