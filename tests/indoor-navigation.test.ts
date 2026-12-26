import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { adminSaveBranch } from '../src/core/data/branch-repository';
import {
  adminCreateDraftMap,
  adminCreateQrLocation,
  adminGetMapVersionBundle,
  adminPublishMapVersion,
  adminRollbackMapVersion,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  adminToggleEdgeOpenStatus,
  adminValidateMapVersion,
  applySyncedIndoorSnapshot,
  calculateIndoorRoute,
  getAppointmentIndoorTarget,
  getDoctorIndoorWorkspace,
  getIndoorSyncSnapshot,
  getPublishedIndoorMap,
  INDOOR_HARDWARE_ADAPTERS,
  resolveIndoorQrCode,
  searchIndoorRooms,
} from '../src/core/data/indoor-repository';
import { db, resetDb } from '../src/core/data/store';
import { checkActiveRouteValidity } from '../src/core/domain/indoor-routing';
import { segmentIntersectsRectInterior, validateIndoorMapBundle } from '../src/core/domain/indoor-validation';
import { AppError } from '../src/core/errors';

const ADMIN_ID = 'u-admin';
const DOCTOR_ID = 'u-d1';
const PATIENT_ID = 'u-p1';

describe('Hospital Indoor Navigation (2D/3D) — Mandatory Business Tests 1–9', () => {
  beforeEach(() => {
    resetDb(new Date('2026-12-26T08:00:00+07:00'));
  });

  it('Test 1: Admin creates branch, building, 2 floors, rooms, corridors, elevator & stairs, nav graph, validates & publishes', async () => {
    // 1. Admin creates a brand new branch (proves nothing is hardcoded!)
    const branch = await adminSaveBranch(ADMIN_ID, {
      name: 'Bệnh viện Đà Nẵng',
      address: '124 Hải Phòng, Hải Châu, Đà Nẵng',
      city: 'Đà Nẵng',
      district: 'Hải Châu',
      latitude: 16.0715,
      longitude: 108.2156,
      phone: '0236 3821 118',
      emergency_phone: '115',
      operating_hours: '07:00 - 17:30',
      contact_email: 'dn@cliniccare.vn',
      is_active: true,
    });

    // 2. Create Building A and Floors 1 & 2
    const bldA = await adminSaveBuilding(ADMIN_ID, {
      branch_id: branch.id,
      code: 'A',
      name: 'Tòa nhà A',
      zone_name: 'Khu Khám Bệnh',
    });
    const fl1 = await adminSaveFloor(ADMIN_ID, {
      branch_id: branch.id,
      building_id: bldA.id,
      floor_number: 1,
      name: 'Tầng 1',
      width_meters: 30,
      height_meters: 20,
    });
    const fl2 = await adminSaveFloor(ADMIN_ID, {
      branch_id: branch.id,
      building_id: bldA.id,
      floor_number: 2,
      name: 'Tầng 2',
      width_meters: 30,
      height_meters: 20,
    });

    // 3. Create empty draft — patients must NOT see unpublished draft!
    const draft = await adminCreateDraftMap(ADMIN_ID, branch.id, { empty: true, title: 'Sơ đồ Đà Nẵng v1' });
    assert.equal(await getPublishedIndoorMap(branch.id), null, 'Patients must never see unpublished draft');

    // 4. Attempting to publish an empty / image-only draft MUST be blocked!
    const blockedEmpty = await adminPublishMapVersion(ADMIN_ID, draft.version.id);
    assert.equal(blockedEmpty.published, false);
    assert.ok(blockedEmpty.report.issues.some((i) => i.code === 'IMAGE_ONLY_MAP_NOT_ROUTABLE'));

    // 5. Populate rooms, corridors, wall, elevator, stairs, and routing graph
    const verId = draft.version.id;
    await adminSaveDraftContents(ADMIN_ID, verId, {
      nodes: [
        { id: 'dn-ent', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 2, y: 10, node_type: 'entrance', label: 'Sảnh chính', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'dn-j1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 10, node_type: 'corridor', label: 'Ngã tư Tầng 1', room_id: null, connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'dn-p101', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 24, y: 10, node_type: 'room_door', label: 'Cửa Phòng 101', room_id: 'dn-obj-101', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'dn-el1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 5, node_type: 'elevator', label: 'Thang máy T1', room_id: null, connector_group_id: 'el-a', is_public_start: true, is_active: true },
        { id: 'dn-st1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 15, node_type: 'stairs', label: 'Cầu thang T1', room_id: null, connector_group_id: 'st-a', is_public_start: false, is_active: true },
        { id: 'dn-el2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 5, node_type: 'elevator', label: 'Thang máy T2', room_id: null, connector_group_id: 'el-a', is_public_start: true, is_active: true },
        { id: 'dn-st2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 15, node_type: 'stairs', label: 'Cầu thang T2', room_id: null, connector_group_id: 'st-a', is_public_start: false, is_active: true },
        { id: 'dn-j2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 10, node_type: 'corridor', label: 'Sảnh Tầng 2', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'dn-p201', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 24, y: 10, node_type: 'room_door', label: 'Cửa Phòng 201', room_id: 'dn-obj-201', connector_group_id: null, is_public_start: false, is_active: true },
      ],
      edges: [
        { id: 'dn-e1', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-ent', to_node_id: 'dn-j1', distance_meters: 12, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e2', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-p101', distance_meters: 10, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e3', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-el1', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e4', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-st1', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e5', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-el1', to_node_id: 'dn-el2', distance_meters: 6, edge_type: 'elevator', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e6', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-st1', to_node_id: 'dn-st2', distance_meters: 8, edge_type: 'stairs', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: false, is_restricted: false, restriction_note: '' },
        { id: 'dn-e7', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-el2', to_node_id: 'dn-j2', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e8', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-st2', to_node_id: 'dn-j2', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
        { id: 'dn-e9', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j2', to_node_id: 'dn-p201', distance_meters: 10, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
      ],
      objects: [
        { id: 'dn-obj-101', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, object_type: 'room', x: 20, y: 2, width: 8, height: 6, code: 'P.101', name: 'Phòng khám Nội 101', department: 'Khoa Nội', specialty_id: 's2', doctor_ids: [], service_tags: ['nội khoa'], description: '', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'dn-p101', sort_order: 1 },
        { id: 'dn-obj-201', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, object_type: 'room', x: 20, y: 2, width: 8, height: 6, code: 'P.201', name: 'Phòng khám Ngoại 201', department: 'Khoa Ngoại', specialty_id: null, doctor_ids: [], service_tags: ['ngoại khoa'], description: '', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'dn-p201', sort_order: 2 },
      ],
    });

    const pub = await adminPublishMapVersion(ADMIN_ID, verId);
    assert.equal(pub.published, true, `Expected valid map to publish, got errors: ${JSON.stringify(pub.report.issues)}`);
    assert.equal(pub.report.errorCount, 0);

    const live = await getPublishedIndoorMap(branch.id);
    assert.ok(live);
    assert.equal(live.version.status, 'published');
    assert.equal(live.floors.length, 2);
  });

  it('Test 2: Patient searches rooms by department, doctor name, room code & amenity — returns accurate building & floor', async () => {
    const byDept = await searchIndoorRooms('b1', { query: 'Tim mạch' });
    assert.ok(byDept.length >= 2);
    assert.ok(byDept.some((r) => r.room.code === 'P.201' && r.floor.floor_number === 2 && r.building.code === 'A'));

    const byDoctor = await searchIndoorRooms('b1', { query: 'Nguyễn Văn Hùng' });
    assert.equal(byDoctor.length, 1);
    assert.equal(byDoctor[0].room.code, 'P.105');
    assert.equal(byDoctor[0].floor.floor_number, 1);

    const byAmenity = await searchIndoorRooms('b1', { objectType: 'pharmacy' });
    assert.equal(byAmenity.length, 1);
    assert.equal(byAmenity[0].room.code, 'NT-01');
  });

  it('Test 3: Same-floor routing (Lobby Floor 1 → Room P.105) produces real steps & never crosses walls', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    // Verify published seed map passes all wall/restricted-area collision checks!
    const report = validateIndoorMapBundle(bundle);
    assert.equal(report.isValid, true, `Seed map must pass validation: ${JSON.stringify(report.issues)}`);

    const res = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a1-ent',
      destinationRoomId: 'obj-b1-a1-p105',
      criteria: 'shortest',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.route.floorChanges, 0);
      assert.ok(res.route.totalDistanceMeters > 0);
      assert.ok(res.route.steps.length >= 3);
      assert.equal(res.route.steps[0].action, 'start');
      assert.equal(res.route.steps[res.route.steps.length - 1].action, 'arrive');
      assert.ok(res.route.steps[res.route.steps.length - 1].instructionVi.includes('P.105'));
    }
  });

  it('Test 4: Multi-floor routing (Floor 1 → Room P.203 on Floor 2) transitions via elevator/stairs & continues to P.203', async () => {
    const res = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a1-ent',
      destinationRoomId: 'obj-b1-a2-p203',
      criteria: 'prefer_elevator',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.route.floorChanges, 1);
      assert.equal(res.route.usesElevator, true);
      assert.equal(res.route.usesStairs, false);
      assert.equal(res.route.floorIdsVisited.join(','), 'fl-b1-a1,fl-b1-a2');
      const verticalStep = res.route.steps.find((s) => s.action === 'take_elevator');
      assert.ok(verticalStep, 'Must include an explicit elevator floor-change step');
      assert.equal(verticalStep.floorNumber, 1);
      assert.equal(verticalStep.toFloorNumber, 2);
      assert.ok(verticalStep.instructionVi.includes('Tầng 2'));
    }
  });

  it('Test 5: QR Code verification resolves exact branch, building, floor & node, then routes from QR position', async () => {
    const bundle = await getPublishedIndoorMap('b1');
    assert.ok(bundle);
    const lobbyQr = bundle.qrLocations.find((q) => q.id === 'qr-b1-lobby');
    assert.ok(lobbyQr);

    const qrRes = await resolveIndoorQrCode(lobbyQr.qr_code, 'b1');
    assert.equal(qrRes.ok, true);
    if (qrRes.ok) {
      assert.equal(qrRes.position.source, 'qr_verified');
      assert.equal(qrRes.position.branchId, 'b1');
      assert.equal(qrRes.position.buildingId, 'bld-b1-a');
      assert.equal(qrRes.position.floorId, 'fl-b1-a1');

      const routeRes = await calculateIndoorRoute({
        branchId: qrRes.position.branchId,
        startNodeId: qrRes.position.nodeId,
        destinationRoomId: 'obj-b1-a3-p302',
        criteria: 'prefer_elevator',
      });
      assert.equal(routeRes.ok, true);
      if (routeRes.ok) {
        assert.ok(routeRes.route.floorIdsVisited.includes('fl-b1-a3'));
      }
    }
  });

  it('Test 6: Closed corridor is avoided & rerouted via bypass; blocking all paths returns clear error', async () => {
    // Close main Floor 2 corridor segment j1 -> p203 (`e-b1-a2-4`)
    await adminToggleEdgeOpenStatus(ADMIN_ID, 'e-b1-a2-4', false, 'Đang sửa trần hành lang');

    // Should automatically route via southern bypass (`n-b1-a2-stair` -> `n-b1-a2-bypass` -> `n-b1-a2-p203`)!
    const rerouted = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a2-j1',
      destinationRoomId: 'obj-b1-a2-p203',
      criteria: 'shortest',
    });
    assert.equal(rerouted.ok, true);
    if (rerouted.ok) {
      assert.ok(!rerouted.route.edgeIds.includes('e-b1-a2-4'), 'Must never use closed edge');
      assert.ok(rerouted.route.nodeIds.includes('n-b1-a2-bypass'), 'Should use open bypass corridor');
    }

    // Now also close the bypass edge (`e-b1-a2-9`) -> no path exists!
    await adminToggleEdgeOpenStatus(ADMIN_ID, 'e-b1-a2-9', false, 'Đóng toàn bộ nhánh Đông');
    const blocked = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a2-j1',
      destinationRoomId: 'obj-b1-a2-p203',
      criteria: 'shortest',
    });
    assert.equal(blocked.ok, false);
    if (blocked.ok === false) {
      assert.equal(blocked.errorCode, 'ALL_PATHS_BLOCKED');
    }
  });

  it('Test 7: Admin relocates room in new draft, publishes v2 -> patients & appointments receive v2 & rollback works', async () => {
    const v1 = await getPublishedIndoorMap('b1');
    assert.ok(v1);
    const oldRoute = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a1-ent',
      destinationRoomId: 'obj-b1-a2-p201',
    });
    assert.equal(oldRoute.ok, true);

    // Clone published v1 into Draft v2
    const draft = await adminCreateDraftMap(ADMIN_ID, 'b1', { title: 'Sơ đồ v2 - Chuyển phòng Tim mạch' });
    // Rename & relocate doctor d1's room code from P.201 -> P.201B in draft
    const updatedObjects = draft.objects.map((o) =>
      o.code === 'P.201' ? { ...o, code: 'P.201B', name: 'Phòng khám Tim mạch 201B (Mới)' } : o,
    );
    await adminSaveDraftContents(ADMIN_ID, draft.version.id, {
      objects: updatedObjects,
      nodes: draft.nodes,
      edges: draft.edges,
    });

    // Before publishing, patients STILL see v1!
    const stillV1 = await getPublishedIndoorMap('b1');
    assert.equal(stillV1?.version.version_number, 1);

    // Publish v2
    const pub = await adminPublishMapVersion(ADMIN_ID, draft.version.id);
    assert.equal(pub.published, true);

    const liveV2 = await getPublishedIndoorMap('b1');
    assert.equal(liveV2?.version.version_number, 2);
    assert.ok(liveV2?.objects.some((o) => o.code === 'P.201B'));

    // Active route staleness detector catches map version update!
    if (oldRoute.ok && liveV2) {
      const validity = checkActiveRouteValidity(oldRoute.route, liveV2);
      assert.equal(validity.valid, false);
      assert.equal(validity.reason, 'map_updated');
    }

    // Appointment lookup for doctor d1 automatically picks up P.201B & emits roomChangedNotice!
    const apptOfD1 = db.appointments.find((a) => a.doctor_id === 'd1');
    assert.ok(apptOfD1);
    const target = await getAppointmentIndoorTarget(apptOfD1.id);
    assert.equal(target?.room?.code, 'P.201B');
    assert.ok(target?.roomChangedNotice);

    // Doctor workspace also sees the room change notice
    const docWs = await getDoctorIndoorWorkspace('u-d1');
    assert.equal(docWs?.assignedRoom?.code, 'P.201B');
    assert.ok(docWs?.roomChangedNotice);

    // Admin can rollback to v1 cleanly
    const rolled = await adminRollbackMapVersion(ADMIN_ID, v1.version.id);
    assert.equal(rolled.status, 'published');
    assert.equal((await getPublishedIndoorMap('b1'))?.version.version_number, 1);
  });

  it('Test 8: Wheelchair accessibility mode prefers elevator, forbids stairs, and warns when elevator is closed', async () => {
    // With elevator open -> wheelchair route succeeds using elevator and NOT stairs
    const okRes = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a1-ent',
      destinationRoomId: 'obj-b1-a2-p201',
      criteria: 'wheelchair',
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.route.wheelchairAccessible, true);
      assert.equal(okRes.route.usesElevator, true);
      assert.equal(okRes.route.usesStairs, false);
    }

    // Close elevator 1->2 (`e-b1-elev-12`) -> stairs still exist, so standard route works,
    // but wheelchair mode MUST fail with NO_WHEELCHAIR_ROUTE and NEVER suggest stairs!
    await adminToggleEdgeOpenStatus(ADMIN_ID, 'e-b1-elev-12', false, 'Bảo trì thang máy A');

    const wcBlocked = await calculateIndoorRoute({
      branchId: 'b1',
      startNodeId: 'n-b1-a1-ent',
      destinationRoomId: 'obj-b1-a2-p201',
      criteria: 'wheelchair',
    });
    assert.equal(wcBlocked.ok, false);
    if (wcBlocked.ok === false) {
      assert.equal(wcBlocked.errorCode, 'NO_WHEELCHAIR_ROUTE');
      assert.equal(wcBlocked.fallbackAvailable, true);
    }
  });

  it('Test 9: Error handling, wall-crossing validator, RBAC enforcement & honest hardware adapters', async () => {
    // 1. Invalid QR format & forged QR rejected
    const badQr = await resolveIndoorQrCode('FAKE-QR-9999', 'b1');
    assert.equal(badQr.ok, false);
    if (badQr.ok === false) assert.equal(badQr.errorCode, 'INVALID_QR_FORMAT');

    // 2. QR belonging to another branch rejected
    const b2Bundle = await getPublishedIndoorMap('b2');
    assert.ok(b2Bundle);
    const wrongBranchQr = await resolveIndoorQrCode(b2Bundle.qrLocations[0].qr_code, 'b1');
    assert.equal(wrongBranchQr.ok, false);
    if (wrongBranchQr.ok === false) assert.equal(wrongBranchQr.errorCode, 'WRONG_BRANCH');

    // 3. Branch with no published map
    const noMapRoute = await calculateIndoorRoute({
      branchId: 'b3',
      startNodeId: 'any',
      destinationRoomId: 'any',
    });
    assert.equal(noMapRoute.ok, false);
    if (noMapRoute.ok === false) assert.equal(noMapRoute.errorCode, 'NO_PUBLISHED_MAP');

    // 4. Wall-crossing geometry check catches edges cutting through walls
    assert.equal(segmentIntersectsRectInterior(5, 5, 5, 15, 2, 9, 10, 1), true);
    assert.equal(segmentIntersectsRectInterior(5, 12, 20, 12, 2, 9, 10, 0.6), false);

    // 5. Validation catches wall-crossing edge, orphan node, unnamed room, unlinked vertical connector
    const draft = await adminCreateDraftMap(ADMIN_ID, 'b1');
    const badObj = {
      ...draft.objects.find((o) => o.object_type === 'room')!,
      id: 'bad-room',
      name: '',
      code: '',
      entry_node_id: null,
    };
    const orphanNode = {
      ...draft.nodes[0],
      id: 'orphan-node',
      x: 1,
      y: 1,
      node_type: 'elevator' as const,
      label: 'Thang máy cô lập',
    };
    const wall = draft.objects.find((o) => o.object_type === 'wall')!;
    const crossA = { ...draft.nodes[0], id: 'ca', x: wall.x + 2, y: wall.y - 2, floor_id: wall.floor_id };
    const crossB = { ...draft.nodes[0], id: 'cb', x: wall.x + 2, y: wall.y + wall.height + 2, floor_id: wall.floor_id };
    const crossEdge = {
      id: 'bad-cross-edge',
      map_version_id: draft.version.id,
      branch_id: 'b1',
      from_node_id: 'ca',
      to_node_id: 'cb',
      distance_meters: 5,
      edge_type: 'corridor' as const,
      is_bidirectional: true,
      is_open: true,
      closed_reason: '',
      wheelchair_accessible: true,
      is_restricted: false,
      restriction_note: '',
    };
    await adminSaveDraftContents(ADMIN_ID, draft.version.id, {
      objects: [...draft.objects, badObj],
      nodes: [...draft.nodes, orphanNode, crossA, crossB],
      edges: [...draft.edges, crossEdge],
    });
    const report = await adminValidateMapVersion(ADMIN_ID, draft.version.id);
    assert.equal(report.isValid, false);
    const codes = new Set(report.issues.map((i) => i.code));
    assert.ok(codes.has('ROOM_MISSING_NAME'));
    assert.ok(codes.has('ROOM_MISSING_CODE'));
    assert.ok(codes.has('ORPHAN_NODE'));
    assert.ok(codes.has('UNLINKED_VERTICAL_CONNECTOR'));
    assert.ok(codes.has('EDGE_CROSSES_WALL'));

    // 6. RBAC: Patient and Doctor MUST be forbidden from admin mutations
    await assert.rejects(
      () => adminCreateDraftMap(PATIENT_ID, 'b1'),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => adminToggleEdgeOpenStatus(DOCTOR_ID, 'e-b1-a1-1', false, 'hack'),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => adminCreateQrLocation(PATIENT_ID, { map_version_id: 'mv-b1-v1', node_id: 'n-b1-a1-ent', label: 'Fake' }),
      (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
    );

    // 7. Snapshot hydration works for offline cache & cross-tab sync
    const snap = getIndoorSyncSnapshot();
    assert.equal(applySyncedIndoorSnapshot(snap), true);

    // 8. Hardware positioning adapters honestly report infrastructure unavailable
    for (const adapter of INDOOR_HARDWARE_ADAPTERS) {
      assert.equal(adapter.isInfrastructureAvailable(), false);
      const liveB1 = await getPublishedIndoorMap('b1');
      assert.equal(await adapter.locate(liveB1!), null);
    }

    // 9. Admin can fetch version bundle cleanly
    const fetched = await adminGetMapVersionBundle(ADMIN_ID, draft.version.id);
    assert.equal(fetched?.version.id, draft.version.id);
  });
});
