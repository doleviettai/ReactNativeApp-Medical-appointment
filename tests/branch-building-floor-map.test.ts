import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  adminCheckBranchDependencies,
  adminDeleteBranch,
  adminSaveBranch,
  adminSetBranchStatus,
  listBranches,
} from '../src/core/data/branch-repository';
import { bookAppointment } from '../src/core/data/clinic-repository';
import {
  adminCheckBuildingDependencies,
  adminCheckFloorDependencies,
  adminCloneFloor,
  adminCreateDraftMap,
  adminDeleteBuilding,
  adminDeleteFloor,
  adminExportMapJson,
  adminImportMapJson,
  adminPublishMapVersion,
  adminRestoreVersionAsNew,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  adminSetBuildingStatus,
  adminSetFloorStatus,
  getPublishedIndoorMap,
} from '../src/core/data/indoor-repository';
import { adminCreateLocationQr, verifyLocationQr } from '../src/core/data/location-qr-repository';
import { db, resetDb } from '../src/core/data/store';
import {
  calibrateFromTwoPoints,
  computeAreaSqMeters,
  metersToUnit,
  parseAndValidateIndoorMapImport,
  snapToGrid,
  snapToNearbyObjects,
  unitToMeters,
} from '../src/core/domain/indoor-measurement';
import { computeAlternativeIndoorRoute, computeIndoorRoute } from '../src/core/domain/indoor-routing';
import { validateIndoorMapBundle } from '../src/core/domain/indoor-validation';
import { AppError } from '../src/core/errors';

const ADMIN_ID = 'u-admin';
const DOCTOR_ID = 'u-d1';
const PATIENT_ID = 'u-p1';

describe('Master Upgrade: Branch, Building, Floor & Indoor Map Designer (Section XII)', () => {
  beforeEach(() => {
    resetDb(new Date('2026-12-28T08:00:00+07:00'));
  });

  // ============================================================================
  // A. BRANCH LIFECYCLE, DEPENDENCY CHECKS & MULTI-ADMIN CONCURRENCY
  // ============================================================================
  describe('A. Branch Lifecycle & Safe Deletion', () => {
    it('supports DRAFT -> ACTIVE -> INACTIVE -> ARCHIVED -> restore, conflict detection, and safe delete', async () => {
      // 1. Create DRAFT branch (hidden from patients)
      const draft = await adminSaveBranch(ADMIN_ID, {
        code: 'DN-TEST',
        name: 'Chi nhánh Đà Nẵng Test',
        address: '155 Nguyễn Văn Linh, Đà Nẵng',
        city: 'Đà Nẵng',
        district: 'Hải Châu',
        latitude: 16.054407,
        longitude: 108.202167,
        phone: '0236 3888 999',
        emergency_phone: '1900 6868',
        operating_hours: '07:30 - 18:00',
        contact_email: 'dn@cliniccare.vn',
        status: 'draft',
        is_active: false,
      });
      assert.equal(draft.status, 'draft');
      assert.equal(draft.is_active, false);

      const publicBefore = await listBranches();
      assert.ok(!publicBefore.some((b) => b.id === draft.id), 'Draft branch must not appear in active list');

      // 2. Activate branch
      const activated = await adminSetBranchStatus(ADMIN_ID, draft.id, 'active', { reason: 'Khai trương' });
      assert.equal(activated.branch.status, 'active');
      assert.equal(activated.branch.is_active, true);

      // 3. Multi-admin optimistic concurrency conflict check
      await assert.rejects(
        () =>
          adminSaveBranch(ADMIN_ID, {
            id: draft.id,
            code: 'DN-TEST',
            name: 'Chi nhánh Đà Nẵng (Admin B)',
            address: '155 Nguyễn Văn Linh, Đà Nẵng',
            latitude: 16.054407,
            longitude: 108.202167,
            phone: '',
            emergency_phone: '',
            operating_hours: '',
            contact_email: '',
            status: 'active',
            is_active: true,
            expected_location_version: 1, // stale! current is 2
          }),
        (err: unknown) => err instanceof AppError && err.code === 'CONFLICT',
      );

      // 4. Reject invalid coordinates
      await assert.rejects(
        () =>
          adminSaveBranch(ADMIN_ID, {
            name: 'Invalid Coords',
            address: 'Test',
            latitude: 95,
            longitude: 200,
            phone: '',
            emergency_phone: '',
            operating_hours: '',
            contact_email: '',
            is_active: true,
          }),
        (err: unknown) => err instanceof AppError && err.code === 'INVALID_COORDINATES',
      );

      // 5. Archive & Restore
      const archived = await adminSetBranchStatus(ADMIN_ID, draft.id, 'archived', { reason: 'Lưu trữ thử' });
      assert.equal(archived.branch.status, 'archived');
      assert.ok(archived.branch.archived_at);
      const restored = await adminSetBranchStatus(ADMIN_ID, draft.id, 'active', { reason: 'Khôi phục' });
      assert.equal(restored.branch.status, 'active');

      // 6. Hard delete empty branch succeeds
      const emptyDeps = await adminCheckBranchDependencies(ADMIN_ID, draft.id);
      assert.equal(emptyDeps.canHardDelete, true);
      const del = await adminDeleteBranch(ADMIN_ID, draft.id, 'hard', 'Xóa chi nhánh chưa sử dụng');
      assert.equal(del.mode, 'hard');
      assert.ok(!db.branches.some((b) => b.id === draft.id));
    });

    it('blocks hard delete when branch has buildings/appointments, blocks booking & indoor map when suspended, and never auto-cancels appointments', async () => {
      // b1 has buildings, doctors, published map, and appointments
      const deps = await adminCheckBranchDependencies(ADMIN_ID, 'b1');
      assert.ok(deps.buildings > 0);
      assert.equal(deps.canHardDelete, false);

      await assert.rejects(
        () => adminDeleteBranch(ADMIN_ID, 'b1', 'hard', 'Try hard delete'),
        (err: unknown) => err instanceof AppError && err.code === 'IN_USE',
      );

      // Create an active QR at b1
      const qr = await adminCreateLocationQr(ADMIN_ID, {
        qr_type: 'branch',
        branch_id: 'b1',
        label: 'Cổng chính b1',
      });
      const verifiedBefore = await verifyLocationQr(qr.token);
      assert.equal(verifiedBefore.ok, true);

      // Suspend b1 with action='keep' -> existing appointments MUST NOT be auto-cancelled
      const futureBefore = db.appointments.filter((a) => (a.branch_id ?? 'b1') === 'b1' && (a.status === 'pending' || a.status === 'confirmed')).length;
      const suspended = await adminSetBranchStatus(ADMIN_ID, 'b1', 'inactive', {
        reason: 'Bảo trì điện',
        appointmentAction: 'keep',
      });
      assert.equal(suspended.branch.status, 'inactive');
      const futureAfter = db.appointments.filter((a) => (a.branch_id ?? 'b1') === 'b1' && (a.status === 'pending' || a.status === 'confirmed')).length;
      assert.equal(futureAfter, futureBefore, 'Suspend with keep must NOT auto-cancel existing appointments');

      // Suspended branch must NOT serve active indoor map or active QR
      const mapWhileSuspended = await getPublishedIndoorMap('b1');
      assert.equal(mapWhileSuspended, null, 'Suspended branch must not serve active indoor map');
      const verifiedWhileSuspended = await verifyLocationQr(qr.token);
      assert.equal(verifiedWhileSuspended.ok, false);

      // Patient cannot book a new slot at suspended branch b1
      const freeB1Slot = db.slots.find((s) => !s.is_booked && !s.is_locked && (s.branch_id ?? 'b1') === 'b1');
      if (freeB1Slot) {
        await assert.rejects(
          () => bookAppointment(PATIENT_ID, freeB1Slot.id, 'Khám thử'),
          (err: unknown) => err instanceof AppError && err.code === 'ACTION_NOT_ALLOWED',
        );
      }

      // Suspend with 'transfer' moves future appointments to target active branch b2
      await adminSetBranchStatus(ADMIN_ID, 'b1', 'active', { reason: 'Mở lại' });
      const transferRes = await adminSetBranchStatus(ADMIN_ID, 'b1', 'inactive', {
        reason: 'Chuyển lịch sang Q3',
        appointmentAction: 'transfer',
        targetBranchId: 'b2',
      });
      assert.equal(transferRes.branch.status, 'inactive');
    });
  });

  // ============================================================================
  // B. BUILDING LIFECYCLE & DEPENDENCY GUARDS
  // ============================================================================
  describe('B. Building Lifecycle & Dependency Guards', () => {
    it('enforces valid branch, blocks cascade hard delete when floors exist, supports suspend/archive/restore/delete', async () => {
      // Reject missing branch
      await assert.rejects(
        () => adminSaveBuilding(ADMIN_ID, { branch_id: '', code: 'X', name: 'No Branch' }),
        (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
      );

      // Create valid building in b1
      const bld = await adminSaveBuilding(ADMIN_ID, {
        branch_id: 'b1',
        code: 'C',
        name: 'Tòa nhà C',
        expected_floors: 4,
        display_info: 'Khu mới',
      });
      assert.equal(bld.status, 'active');

      // Suspend -> Archive -> Restore
      const closed = await adminSetBuildingStatus(ADMIN_ID, bld.id, 'inactive', 'Sửa chữa');
      assert.equal(closed.status, 'inactive');
      assert.equal(closed.is_active, false);

      const arch = await adminSetBuildingStatus(ADMIN_ID, bld.id, 'archived', 'Lưu trữ');
      assert.equal(arch.status, 'archived');
      const rest = await adminSetBuildingStatus(ADMIN_ID, bld.id, 'active', 'Mở lại');
      assert.equal(rest.status, 'active');

      // Add a floor to bld -> hard delete must now be blocked
      const fl = await adminSaveFloor(ADMIN_ID, {
        branch_id: 'b1',
        building_id: bld.id,
        code: 'F1',
        floor_number: 1,
        name: 'Tầng 1 Tòa C',
        width_meters: 30,
        height_meters: 20,
      });
      const bldDeps = await adminCheckBuildingDependencies(ADMIN_ID, bld.id);
      assert.equal(bldDeps.floors, 1);
      assert.equal(bldDeps.canHardDelete, false);

      await assert.rejects(
        () => adminDeleteBuilding(ADMIN_ID, bld.id, 'hard'),
        (err: unknown) => err instanceof AppError && err.code === 'IN_USE',
      );

      // Soft delete archives child floor consistently (no orphan active floors)
      await adminDeleteBuilding(ADMIN_ID, bld.id, 'soft', 'Xóa mềm tòa C');
      const childAfter = db.indoor.floors.find((f) => f.id === fl.id);
      assert.equal(childAfter?.status, 'archived');
      assert.equal(childAfter?.is_active, false);
    });
  });

  // ============================================================================
  // C. FLOOR STRICT BUILDING BINDING, NAMING, CLONE & LIFECYCLE
  // ============================================================================
  describe('C. Floor Strict Building Binding, Basement/Ground/Upper & Cloning', () => {
    it('blocks floor without building or with cross-branch building, enforces per-building unique code, supports B1/G/F1 and cloning', async () => {
      // 1. Missing building_id -> rejected
      await assert.rejects(
        () =>
          adminSaveFloor(ADMIN_ID, {
            branch_id: 'b1',
            building_id: '',
            code: 'F9',
            floor_number: 9,
            name: 'Tầng mồ côi',
            width_meters: 30,
            height_meters: 20,
          }),
        (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
      );

      // 2. Building from another branch (bld-b2-a belongs to b2, NOT b1) -> rejected!
      await assert.rejects(
        () =>
          adminSaveFloor(ADMIN_ID, {
            branch_id: 'b1',
            building_id: 'bld-b2-a',
            code: 'F9',
            floor_number: 9,
            name: 'Tầng sai chi nhánh',
            width_meters: 30,
            height_meters: 20,
          }),
        (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
      );

      // 3. Support basement B1 (-1), ground G (0), technical KT
      const b1 = await adminSaveFloor(ADMIN_ID, {
        branch_id: 'b1',
        building_id: 'bld-b1-a',
        code: 'B1',
        floor_number: -1,
        name: 'Tầng hầm B1',
        width_meters: 40,
        height_meters: 24,
      });
      const ground = await adminSaveFloor(ADMIN_ID, {
        branch_id: 'b1',
        building_id: 'bld-b1-a',
        code: 'G',
        floor_number: 0,
        name: 'Tầng trệt',
        width_meters: 40,
        height_meters: 24,
      });
      assert.equal(b1.code, 'B1');
      assert.equal(b1.floor_number, -1);
      assert.equal(ground.code, 'G');
      assert.equal(ground.floor_number, 0);

      // 4. Duplicate code in SAME building -> rejected (NAME_TAKEN)
      await assert.rejects(
        () =>
          adminSaveFloor(ADMIN_ID, {
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            code: 'B1',
            floor_number: -2,
            name: 'Trùng mã B1',
            width_meters: 40,
            height_meters: 24,
          }),
        (err: unknown) => err instanceof AppError && err.code === 'NAME_TAKEN',
      );

      // 5. Same code 'B1' in DIFFERENT building (bld-b1-b) -> ALLOWED!
      const b1InB = await adminSaveFloor(ADMIN_ID, {
        branch_id: 'b1',
        building_id: 'bld-b1-b',
        code: 'B1',
        floor_number: -1,
        name: 'Tầng hầm B1 Tòa B',
        width_meters: 30,
        height_meters: 20,
      });
      assert.equal(b1InB.code, 'B1');

      // 6. Clone floor into target building (copies objects without doctor_ids/QR/IDs)
      const draft = await adminCreateDraftMap(ADMIN_ID, 'b1');
      const cloned = await adminCloneFloor(ADMIN_ID, {
        sourceFloorId: 'fl-b1-a1',
        targetBuildingId: 'bld-b1-b',
        newCode: 'F2-CLONE',
        newName: 'Tầng 2 Nhân bản',
        newFloorNumber: 2,
        draftVersionId: draft.version.id,
      });
      assert.equal(cloned.floor.building_id, 'bld-b1-b');
      assert.ok(cloned.clonedObjects > 0);
      const clonedObjs = db.indoor.objects.filter(
        (o) => o.map_version_id === draft.version.id && o.floor_id === cloned.floor.id,
      );
      assert.ok(clonedObjs.every((o) => o.doctor_ids.length === 0), 'Cloned floor must not copy doctor assignments');

      // 7. Empty floor can be hard-deleted; floor with rooms cannot
      const emptyDeps = await adminCheckFloorDependencies(ADMIN_ID, b1.id);
      assert.equal(emptyDeps.canHardDelete, true);
      await adminDeleteFloor(ADMIN_ID, b1.id, 'hard');
      assert.ok(!db.indoor.floors.some((f) => f.id === b1.id));

      const usedDeps = await adminCheckFloorDependencies(ADMIN_ID, 'fl-b1-a1');
      assert.equal(usedDeps.canHardDelete, false);
      await assert.rejects(
        () => adminDeleteFloor(ADMIN_ID, 'fl-b1-a1', 'hard'),
        (err: unknown) => err instanceof AppError && err.code === 'IN_USE',
      );

      // 8. Suspend & Reactivate floor
      const susp = await adminSetFloorStatus(ADMIN_ID, ground.id, 'inactive');
      assert.equal(susp.status, 'inactive');
      const react = await adminSetFloorStatus(ADMIN_ID, ground.id, 'active');
      assert.equal(react.status, 'active');
    });
  });

  // ============================================================================
  // D. MAP DRAFT -> SAVED -> PUBLISHED -> VERSION RESTORE -> JSON IMPORT/EXPORT
  // ============================================================================
  describe('D. Map Draft / Saved / Published Lifecycle, Conflict & JSON Backup', () => {
    it('distinguishes DRAFT, SAVED (not public), and PUBLISHED, enforces conflict check, version restore & JSON import/export', async () => {
      const liveBefore = await getPublishedIndoorMap('b1');
      assert.ok(liveBefore);
      const liveVerId = liveBefore.version.id;

      // 1. Create Draft
      const draft = await adminCreateDraftMap(ADMIN_ID, 'b1', { title: 'Bản nâng cấp v2' });
      assert.equal(draft.version.status, 'draft');

      // 2. Save Draft -> transitions to 'saved' (persisted, NOT published!)
      const saved = await adminSaveDraftContents(ADMIN_ID, draft.version.id, {
        objects: draft.objects,
        nodes: draft.nodes,
        edges: draft.edges,
        expectedUpdatedAt: draft.version.updated_at,
        markSaved: true,
      });
      assert.equal(saved.version.status, 'saved');
      assert.ok(saved.version.saved_at);

      // Patient still sees v1 (NOT the saved v2!)
      const liveDuringEdit = await getPublishedIndoorMap('b1');
      assert.equal(liveDuringEdit?.version.id, liveVerId);

      // 3. Multi-admin conflict check on stale updated_at
      await assert.rejects(
        () =>
          adminSaveDraftContents(ADMIN_ID, draft.version.id, {
            objects: saved.objects,
            nodes: saved.nodes,
            edges: saved.edges,
            expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
          }),
        (err: unknown) => err instanceof AppError && err.code === 'CONFLICT',
      );

      // 4. Publish from SAVED -> succeeds, archives v1
      const pub = await adminPublishMapVersion(ADMIN_ID, saved.version.id);
      assert.equal(pub.published, true);
      assert.equal(pub.version.status, 'published');
      const liveAfter = await getPublishedIndoorMap('b1');
      assert.equal(liveAfter?.version.id, saved.version.id);

      // 5. Restore archived v1 by creating a NEW version (v3)
      const restored = await adminRestoreVersionAsNew(ADMIN_ID, liveVerId, { publishImmediately: true });
      assert.equal(restored.published, true);
      assert.equal(restored.bundle.version.version_number, 3);
      assert.equal(restored.bundle.version.status, 'published');

      // 6. JSON export & strict import validation
      const exported = await adminExportMapJson(ADMIN_ID, restored.bundle.version.id);
      const validParse = parseAndValidateIndoorMapImport(exported);
      assert.equal(validParse.ok, true);

      const newDraft = await adminCreateDraftMap(ADMIN_ID, 'b1', { empty: true });
      const imported = await adminImportMapJson(ADMIN_ID, newDraft.version.id, exported);
      assert.equal(imported.version.status, 'saved');
      assert.equal(imported.objects.length, restored.bundle.objects.length);

      // Reject malformed JSON without corrupting current draft
      await assert.rejects(
        () => adminImportMapJson(ADMIN_ID, newDraft.version.id, '{broken json'),
        (err: unknown) => err instanceof AppError && err.code === 'VALIDATION',
      );

      // 7. RBAC: Doctor and Patient cannot save or publish
      await assert.rejects(
        () => adminPublishMapVersion(DOCTOR_ID, newDraft.version.id),
        (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
      );
      await assert.rejects(
        () => adminCreateDraftMap(PATIENT_ID, 'b1'),
        (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
      );
    });
  });

  // ============================================================================
  // E. MEASUREMENT, CALIBRATION, SNAP & VALIDATION
  // ============================================================================
  describe('E. Real-World Measurement, 2-Point Calibration & Validation', () => {
    it('converts m/cm/mm accurately, calibrates pixels/meter, computes area, snaps, and detects zero-dim, overlap & narrow corridors', async () => {
      assert.equal(metersToUnit(2.5, 'cm'), 250);
      assert.equal(metersToUnit(1.2, 'mm'), 1200);
      assert.equal(unitToMeters(400, 'cm'), 4);
      assert.equal(computeAreaSqMeters(6, 5), 30);

      // 400px hallway = 20m real -> 20 px/m
      const cal = calibrateFromTwoPoints({ xPx: 0, yPx: 0 }, { xPx: 400, yPx: 0 }, 20, 'm');
      assert.equal(cal.ok, true);
      if (cal.ok) {
        assert.equal(cal.pixelsPerMeter, 20);
        assert.equal(cal.realDistanceMeters, 20);
      }

      // Snap to grid & snap to objects
      assert.equal(snapToGrid(3.3, 0.5, true), 3.5);
      const snappedObj = snapToNearbyObjects(9.8, 2, 4, 3, [{ id: 'a', x: 4, y: 2, width: 6, height: 3 }], null);
      assert.equal(snappedObj.x, 10);

      // Validation catches zero dimension, room overlap, and narrow corridor
      const bundle = await getPublishedIndoorMap('b1');
      assert.ok(bundle);
      const mutated = {
        ...bundle,
        objects: [
          ...bundle.objects,
          { ...bundle.objects[0], id: 'zero-room', code: 'Z0', name: 'Phòng 0', width: 0, height: 4 },
          { ...bundle.objects.find((o) => o.object_type === 'room')!, id: 'overlap-room', code: 'OV1', name: 'Phòng chồng lấn' },
          {
            ...bundle.objects[0],
            id: 'narrow-cor',
            object_type: 'corridor' as const,
            code: '',
            name: 'Hành lang hẹp',
            width: 10,
            height: 0.8,
          },
        ],
      };
      const report = validateIndoorMapBundle(mutated);
      assert.equal(report.isValid, false);
      assert.ok(report.issues.some((i) => i.code === 'ZERO_DIMENSION'));
      assert.ok(report.issues.some((i) => i.code === 'ROOM_OVERLAP'));
      assert.ok(report.issues.some((i) => i.code === 'CORRIDOR_TOO_NARROW'));
    });
  });

  // ============================================================================
  // F. ROUTING WITH SUSPENDED FLOOR / BUILDING & ALTERNATIVE ROUTES
  // ============================================================================
  describe('F. Routing Respects Suspended Floors/Buildings & Alternative Paths', () => {
    it('blocks routing to a suspended floor or suspended building', async () => {
      const bundle = await getPublishedIndoorMap('b1');
      assert.ok(bundle);
      const start = bundle.nodes.find((n) => n.node_type === 'entrance');
      const f2Room = bundle.objects.find((o) => o.object_type === 'room' && o.floor_id === 'fl-b1-a2');
      assert.ok(start && f2Room);

      // Works normally when active
      const okRoute = computeIndoorRoute(bundle, { startNodeId: start.id, destinationRoomId: f2Room.id });
      assert.equal(okRoute.ok, true);

      // Alternative route computation runs cleanly
      if (okRoute.ok) {
        const alt = computeAlternativeIndoorRoute(bundle, okRoute.route);
        if (alt) assert.ok(alt.totalDistanceMeters > 0);
      }

      // Suspend Floor 2 -> routing to F2 room is blocked
      const bundleSuspendedFloor = {
        ...bundle,
        floors: bundle.floors.map((f) => (f.id === 'fl-b1-a2' ? { ...f, status: 'inactive' as const, is_active: false } : f)),
      };
      const blockedFloor = computeIndoorRoute(bundleSuspendedFloor, { startNodeId: start.id, destinationRoomId: f2Room.id });
      assert.equal(blockedFloor.ok, false);
      assert.equal(blockedFloor.ok === false ? blockedFloor.errorCode : null, 'ROOM_INACTIVE');

      // Suspend Building A -> routing is blocked
      const bundleSuspendedBld = {
        ...bundle,
        buildings: bundle.buildings.map((b) => (b.id === 'bld-b1-a' ? { ...b, status: 'inactive' as const, is_active: false } : b)),
      };
      const blockedBld = computeIndoorRoute(bundleSuspendedBld, { startNodeId: start.id, destinationRoomId: f2Room.id });
      assert.equal(blockedBld.ok, false);
    });
  });
});
