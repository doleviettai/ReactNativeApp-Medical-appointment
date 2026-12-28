import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  adminCreateDraftMap,
  adminDeleteBuilding,
  adminDeleteDoctorLocationAssignment,
  adminDeleteFloor,
  adminPublishMapVersion,
  adminSaveBuilding,
  adminSaveDoctorLocationAssignment,
  adminSaveDraftContents,
  adminSaveFloor,
  getPublishedIndoorMap,
  listDoctorLocationAssignments,
} from '../src/core/data/indoor-repository';
import { fetchDoctorOfflineBundle, fetchPatientOfflineBundle } from '../src/core/data/offline-repository';
import { db } from '../src/core/data/store';
import {
  detectClosedAssignedRooms,
  getAssignableBranches,
  getAssignableBuildings,
  getAssignableFloors,
  getAssignableRooms,
  validateDoctorLocationHierarchy,
} from '../src/core/domain/doctor-assignment-rules';
import {
  computeRotatedAABB,
  previewFloorResize,
  validateNodeWithinFloorBounds,
  validateObjectWithinFloorBounds,
} from '../src/core/domain/indoor-measurement';
import {
  checkActiveRouteValidity,
  computeAlternativeIndoorRoute,
  computeIndoorRoute,
} from '../src/core/domain/indoor-routing';
import { validateIndoorMapBundle } from '../src/core/domain/indoor-validation';

const ADMIN_ID = 'u-admin';
const PATIENT_ID = 'u-p1';
const DOCTOR_USER_ID = 'u-d1';

describe('Master Audit: Map Bounds, Parameter Reset, Floor Resize & Geometry Validation', () => {
  it('validates object dimensions (10m -> 20m) and blocks out-of-bounds with exact max valid values without mutating input', () => {
    const floor = { width_meters: 20, height_meters: 15 };

    // Valid resize from 10x5 to 20x8 at origin (0, 0)
    const resized = { x: 0, y: 0, width: 20, height: 8, rotation_deg: 0 };
    const okRes = validateObjectWithinFloorBounds(resized, floor);
    assert.equal(okRes.valid, true);
    assert.equal(okRes.violations.length, 0);

    // Exceeds floor length (20m) when placed at x=5 with width=18 -> maxX=23 > 20
    const tooWide = { x: 5, y: 2, width: 18, height: 5, rotation_deg: 0 };
    const failRes = validateObjectWithinFloorBounds(tooWide, floor);
    assert.equal(failRes.valid, false);
    assert.equal(failRes.maxValidWidth, 15);
    assert.equal(tooWide.width, 18, 'Validator must never silently mutate input');
    assert.ok(failRes.violations.some((v) => v.message.includes('20m')));

    // Negative / zero dimension rejected
    const zeroRes = validateObjectWithinFloorBounds({ x: 1, y: 1, width: 0, height: 5 }, floor);
    assert.equal(zeroRes.valid, false);
    assert.ok(zeroRes.violations.some((v) => v.field === 'width'));
  });

  it('computes rotated AABB accurately and rejects rotated rooms sticking outside floor bounds', () => {
    const floor = { width_meters: 20, height_meters: 15 };
    // A 10m x 4m room at x=10, y=0 fits unrotated (maxX=20, maxY=4),
    // but rotated 90 degrees around center (15, 2) its height becomes 10 -> minY = -3 < 0!
    const aabb = computeRotatedAABB(10, 0, 10, 4, 90);
    assert.ok(aabb.minY < 0);
    const rotCheck = validateObjectWithinFloorBounds({ x: 10, y: 0, width: 10, height: 4, rotation_deg: 90 }, floor);
    assert.equal(rotCheck.valid, false);
    assert.ok(rotCheck.violations.some((v) => v.field === 'rotation_deg'));
  });

  it('rejects navigation nodes outside floor bounds and previews floor resize without deleting objects', () => {
    const floor = { width_meters: 20, height_meters: 15 };
    assert.equal(validateNodeWithinFloorBounds({ x: 10, y: 10 }, floor).valid, true);
    assert.equal(validateNodeWithinFloorBounds({ x: 21, y: 5 }, floor).valid, false);
    assert.equal(validateNodeWithinFloorBounds({ x: -1, y: 5 }, floor).valid, false);

    const objs = [
      { id: 'r1', code: 'P1', name: 'Phòng 1', x: 2, y: 2, width: 6, height: 5, rotation_deg: 0, is_active: true },
      { id: 'r2', code: 'P2', name: 'Phòng 2', x: 14, y: 10, width: 6, height: 5, rotation_deg: 0, is_active: true },
    ];
    const nodes = [
      { id: 'n1', label: 'Cửa P1', x: 5, y: 7, is_active: true },
      { id: 'n2', label: 'Cửa P2', x: 17, y: 14, is_active: true },
    ];

    const preview = previewFloorResize(12, 10, objs, nodes);
    assert.equal(preview.validDimensions, true);
    assert.equal(preview.outOfBoundsObjects.length, 1);
    assert.equal(preview.outOfBoundsObjects[0].id, 'r2');
    assert.equal(preview.outOfBoundsNodes.length, 1);
    assert.equal(preview.outOfBoundsNodes[0].id, 'n2');
    assert.equal(objs.length, 2, 'Preview must not delete objects');
  });

  it('classifies geometry validation issues into ERROR, WARNING, and INFO', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle, 'Demo branch b1 should have a published indoor map');
    const report = validateIndoorMapBundle(bundle);
    assert.equal(typeof report.errorCount, 'number');
    assert.equal(typeof report.warningCount, 'number');
    assert.ok(report.infoCount >= 1, 'Validation report should include INFO summary');
  });
});

describe('Master Audit: Doctor Cascading Location Assignment & Multi-Location Support', () => {
  it('enforces Branch -> Building -> Floor (Published Map) -> Active Routable Room and blocks invalid hierarchy', async () => {
    const branches = getAssignableBranches(db.branches);
    assert.ok(branches.length > 0);
    const branchId = 'b1';
    const bundle = await getPublishedIndoorMap(branchId);
    assert.ok(bundle);

    const blds = getAssignableBuildings(bundle, branchId);
    assert.ok(blds.length > 0);
    const fls = getAssignableFloors(bundle, branchId, blds[0].id);
    assert.ok(fls.length > 0);
    const rooms = getAssignableRooms(bundle, branchId, blds[0].id, fls[0].id);
    assert.ok(rooms.length > 0);

    // Valid selection passes
    const validCheck = validateDoctorLocationHierarchy(
      { branchId, buildingId: blds[0].id, floorId: fls[0].id, roomObjectId: rooms[0].id },
      bundle,
    );
    assert.equal(validCheck.ok, true);

    // Wrong building fails
    const badBld = validateDoctorLocationHierarchy(
      { branchId, buildingId: 'non-existent-bld', floorId: fls[0].id, roomObjectId: rooms[0].id },
      bundle,
    );
    assert.equal(badBld.ok, false);
    if (badBld.ok === false) assert.equal(badBld.errorCode, 'INVALID_BUILDING');

    // Unpublished map fails
    const draftBundle = { ...bundle, version: { ...bundle.version, status: 'draft' as const } };
    const unpub = validateDoctorLocationHierarchy(
      { branchId, buildingId: blds[0].id, floorId: fls[0].id, roomObjectId: rooms[0].id },
      draftBundle,
    );
    assert.equal(unpub.ok, false);
    if (unpub.ok === false) assert.equal(unpub.errorCode, 'NO_PUBLISHED_MAP');
  });

  it('persists multi-location assignments, syncs primary room to doctor, and detects closed-room impact without mutating appointments', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    const bld = bundle.buildings[0];
    const fl = bundle.floors.find((f) => f.building_id === bld.id)!;
    const rooms = getAssignableRooms(bundle, 'b1', bld.id, fl.id);
    assert.ok(rooms.length >= 1);

    const doc = db.doctors[0];
    const primary = await adminSaveDoctorLocationAssignment(ADMIN_ID, {
      doctor_id: doc.id,
      branch_id: 'b1',
      building_id: bld.id,
      floor_id: fl.id,
      room_object_id: rooms[0].id,
      schedule_note: 'Thứ 2-4-6 sáng',
      is_primary: true,
      status: 'active',
    });
    assert.equal(primary.room_code, rooms[0].code);
    assert.equal(doc.room_object_id, rooms[0].id);

    const list = await listDoctorLocationAssignments(doc.id);
    assert.ok(list.some((a) => a.id === primary.id));

    // Simulate room closure in a cloned bundle & verify closed-room detection without mutating appointments
    const apptCountBefore = db.appointments.length;
    const closedBundle = {
      ...bundle,
      objects: bundle.objects.map((o) => (o.id === rooms[0].id ? { ...o, is_active: false } : o)),
    };
    const impacts = detectClosedAssignedRooms(
      [primary],
      new Map([['b1', closedBundle]]),
      db.appointments,
      db.slots,
      '2020-01-01',
    );
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].reason, 'ROOM_CLOSED');
    assert.equal(db.appointments.length, apptCountBefore, 'Appointments must never be auto-deleted or mutated');

    // Clean up test assignment
    const del = await adminDeleteDoctorLocationAssignment(ADMIN_ID, primary.id, 'Cleanup test');
    assert.equal(del.deleted, true);
  });
});

describe('Master Audit: Indoor Navigation Diagnostics, Alternate Routes & Hard Delete Guards', () => {
  it('returns clear cause and suggested starts when route fails, and invalidates active route on floor suspension', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    const entrance = bundle.nodes.find((n) => n.node_type === 'entrance' && n.is_active)!;
    const room = bundle.objects.find((o) => o.object_type === 'room' && o.is_active && o.entry_node_id)!;

    // Invalid start node returns suggestedStarts
    const badStart = computeIndoorRoute(bundle, {
      startNodeId: 'node-does-not-exist',
      destinationRoomId: room.id,
    });
    assert.equal(badStart.ok, false);
    if (badStart.ok === false) {
      assert.equal(badStart.errorCode, 'START_NODE_NOT_FOUND');
      assert.ok((badStart.suggestedStarts?.length ?? 0) > 0);
    }

    // Valid route + validity check when visited floor is suspended
    const good = computeIndoorRoute(bundle, {
      startNodeId: entrance.id,
      destinationRoomId: room.id,
    });
    assert.equal(good.ok, true);
    if (good.ok) {
      const suspendedFloorBundle = {
        ...bundle,
        floors: bundle.floors.map((f) =>
          f.id === good.route.floorIdsVisited[0] ? { ...f, status: 'inactive' as const, is_active: false } : f,
        ),
      };
      const check = checkActiveRouteValidity(good.route, suspendedFloorBundle);
      assert.equal(check.valid, false);
      assert.equal(check.reason, 'edge_closed');

      // Alternative route helper runs cleanly (returns distinct route or null when graph is a tree)
      const alt = computeAlternativeIndoorRoute(bundle, good.route);
      if (alt) {
        assert.ok(alt.edgeIds.join(',') !== good.route.edgeIds.join(','));
      }
    }
  });

  it('allows hard delete of empty building & empty floor, and blocks hard delete when floor has objects', async () => {
    const bld = await adminSaveBuilding(ADMIN_ID, {
      branch_id: 'b1',
      code: 'TMP-DEL',
      name: 'Tòa nhà tạm kiểm thử',
    });
    const fl = await adminSaveFloor(ADMIN_ID, {
      branch_id: 'b1',
      building_id: bld.id,
      code: 'F99',
      floor_number: 99,
      name: 'Tầng 99 trống',
      width_meters: 20,
      height_meters: 15,
    });

    // Building has 1 floor -> hard delete MUST fail with IN_USE
    await assert.rejects(
      () => adminDeleteBuilding(ADMIN_ID, bld.id, 'hard', 'test'),
      (err: unknown) => (err as { code?: string })?.code === 'IN_USE',
    );

    // Empty floor -> hard delete MUST succeed and disappear from db
    const delFl = await adminDeleteFloor(ADMIN_ID, fl.id, 'hard', 'test');
    assert.equal(delFl.mode, 'hard');
    assert.equal(db.indoor.floors.some((f) => f.id === fl.id), false);

    // Now building is empty -> hard delete MUST succeed and disappear from db
    const delBld = await adminDeleteBuilding(ADMIN_ID, bld.id, 'hard', 'test');
    assert.equal(delBld.mode, 'hard');
    assert.equal(db.indoor.buildings.some((b) => b.id === bld.id), false);
  });

  it('pre-warms offline bundles for patient and doctor without errors', async () => {
    const pBundle = await fetchPatientOfflineBundle(PATIENT_ID);
    assert.equal(pBundle.userId, PATIENT_ID);
    assert.ok(pBundle.branches.length > 0);

    const dBundle = await fetchDoctorOfflineBundle(DOCTOR_USER_ID);
    assert.equal(dBundle.userId, DOCTOR_USER_ID);
  });

  it('rejects publishing a draft with rotated out-of-bounds room', async () => {
    const draft = await adminCreateDraftMap(ADMIN_ID, 'b1', { title: 'Test Rotated Bounds', empty: false });
    const fl = draft.floors[0];
    const rotatedOut = {
      ...draft.objects[0],
      id: 'obj-rot-out',
      floor_id: fl.id,
      building_id: fl.building_id,
      x: fl.width_meters - 2,
      y: 0,
      width: 2,
      height: 10,
      rotation_deg: 90,
      is_active: true,
    };
    await adminSaveDraftContents(ADMIN_ID, draft.version.id, {
      expectedUpdatedAt: draft.version.updated_at,
      objects: [...draft.objects, rotatedOut],
      nodes: draft.nodes,
      edges: draft.edges,
    });
    const pub = await adminPublishMapVersion(ADMIN_ID, draft.version.id);
    assert.equal(pub.published, false);
    assert.ok(pub.report.issues.some((i) => i.code === 'OUT_OF_FLOOR_BOUNDS'));
  });
});
