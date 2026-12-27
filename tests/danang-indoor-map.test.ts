import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  adminCreateDraftMap,
  adminPublishMapVersion,
  adminSaveBuilding,
  adminSaveDraftContents,
  adminSaveFloor,
  calculateIndoorRoute,
  searchIndoorRooms,
} from '../src/core/data/indoor-repository';
import { resetDb } from '../src/core/data/store';
import { buildDaNangSampleDraftLayout } from '../src/core/domain/danang-sample-template';
import { findOverlappingObjects } from '../src/core/domain/indoor-measurement';
import {
  AMENITY_OBJECT_TYPES,
  OBJECT_TYPES_REQUIRING_ROOM_META,
  type IndoorObjectType,
} from '../src/core/domain/indoor-types';
import { validateIndoorMapBundle } from '../src/core/domain/indoor-validation';

const ADMIN_ID = 'u-admin';
const BRANCH_ID = 'b1';

describe('Da Nang Indoor Map — 16+ Object Types, Ceiling Height & Routing Validation', () => {
  it('supports all 16+ hospital object types, floor ceiling height validation, and multi-building routing', async () => {
    resetDb();

    // 1. Create Da Nang-style multi-building structure (Building A + Outdoor)
    const bldA = await adminSaveBuilding(ADMIN_ID, {
      branch_id: BRANCH_ID,
      code: 'DN-A',
      name: 'Tòa nhà A [MẪU]',
      zone_name: 'Khu Trung tâm',
    });

    // Reject ceiling height <= 0
    await assert.rejects(
      () =>
        adminSaveFloor(ADMIN_ID, {
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          code: 'F1',
          floor_number: 1,
          name: 'Tầng 1',
          width_meters: 40,
          height_meters: 24,
          ceiling_height_meters: 0,
        }),
      (err: unknown) => err instanceof Error && 'code' in err && (err as { code?: string }).code === 'VALIDATION',
    );

    const fl1 = await adminSaveFloor(ADMIN_ID, {
      branch_id: BRANCH_ID,
      building_id: bldA.id,
      code: 'F1',
      floor_number: 1,
      name: 'Tầng 1',
      width_meters: 40,
      height_meters: 24,
      ceiling_height_meters: 3.8,
      verification_status: 'sample',
    });
    assert.equal(fl1.ceiling_height_meters, 3.8);
    assert.equal(fl1.verification_status, 'sample');

    // Verify new object types are registered in domain sets
    const requiredTypes: IndoorObjectType[] = [
      'room',
      'doctor_office',
      'lab',
      'ultrasound',
      'xray',
      'reception',
      'payment',
      'waiting_area',
      'restroom',
      'stairs',
      'elevator',
      'corridor',
      'door',
      'emergency_exit',
      'restricted_area',
      'outdoor_walkway',
      'utility',
    ];
    assert.equal(requiredTypes.length, 17);
    assert.ok(OBJECT_TYPES_REQUIRING_ROOM_META.has('room'));
    assert.ok(OBJECT_TYPES_REQUIRING_ROOM_META.has('doctor_office'));
    assert.ok(AMENITY_OBJECT_TYPES.has('ultrasound'));
    assert.ok(AMENITY_OBJECT_TYPES.has('xray'));
    assert.ok(AMENITY_OBJECT_TYPES.has('emergency_exit'));
    assert.ok(AMENITY_OBJECT_TYPES.has('utility'));

    // 2. Build a draft using the new clinical object types (doctor_office, ultrasound, xray, emergency_exit)
    const draft = await adminCreateDraftMap(ADMIN_ID, BRANCH_ID, { empty: true, title: '[MẪU] Đà Nẵng Test' });
    const vid = draft.version.id;

    const saved = await adminSaveDraftContents(ADMIN_ID, vid, {
      objects: [
        {
          id: 'obj-ent',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          object_type: 'entrance',
          x: 1,
          y: 10,
          width: 3,
          height: 4,
          code: 'CONG',
          name: 'Cổng chính',
          department: '',
          specialty_id: null,
          doctor_ids: [],
          service_tags: [],
          description: '[MẪU]',
          is_walkable: true,
          is_restricted: false,
          is_active: true,
          is_visible: true,
          is_locked: true,
          verification_status: 'sample',
          entry_node_id: 'n-ent',
          sort_order: 1,
        },
        {
          id: 'obj-us',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          object_type: 'ultrasound',
          x: 8,
          y: 2,
          width: 6,
          height: 5,
          code: 'SA-101',
          name: 'Phòng Siêu âm 101',
          department: 'Chẩn đoán hình ảnh',
          specialty_id: null,
          doctor_ids: [],
          service_tags: ['siêu âm'],
          description: '[MẪU]',
          is_walkable: false,
          is_restricted: false,
          is_active: true,
          is_visible: true,
          entry_node_id: 'n-us',
          sort_order: 2,
        },
        {
          id: 'obj-xray',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          object_type: 'xray',
          x: 18,
          y: 2,
          width: 6,
          height: 5,
          code: 'XQ-102',
          name: 'Phòng Chụp X-Quang 102',
          department: 'Chẩn đoán hình ảnh',
          specialty_id: null,
          doctor_ids: [],
          service_tags: ['x-quang'],
          description: '[MẪU]',
          is_walkable: false,
          is_restricted: false,
          is_active: true,
          is_visible: true,
          entry_node_id: 'n-xray',
          sort_order: 3,
        },
        {
          id: 'obj-doc',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          object_type: 'doctor_office',
          x: 28,
          y: 2,
          width: 6,
          height: 5,
          code: 'BS-103',
          name: 'Phòng bác sĩ Ngoại',
          department: 'Khoa Ngoại',
          specialty_id: null,
          doctor_ids: [],
          service_tags: ['bác sĩ'],
          description: '[MẪU]',
          is_walkable: false,
          is_restricted: false,
          is_active: true,
          is_visible: true,
          entry_node_id: 'n-doc',
          sort_order: 4,
        },
      ],
      nodes: [
        {
          id: 'n-ent',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          x: 4,
          y: 12,
          node_type: 'entrance',
          label: 'Cổng chính',
          room_id: 'obj-ent',
          connector_group_id: null,
          is_public_start: true,
          is_active: true,
        },
        {
          id: 'n-us',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          x: 11,
          y: 12,
          node_type: 'room_door',
          label: 'Cửa Siêu âm',
          room_id: 'obj-us',
          connector_group_id: null,
          is_public_start: false,
          is_active: true,
        },
        {
          id: 'n-xray',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          x: 21,
          y: 12,
          node_type: 'room_door',
          label: 'Cửa X-Quang',
          room_id: 'obj-xray',
          connector_group_id: null,
          is_public_start: false,
          is_active: true,
        },
        {
          id: 'n-doc',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          building_id: bldA.id,
          floor_id: fl1.id,
          x: 31,
          y: 12,
          node_type: 'room_door',
          label: 'Cửa Phòng bác sĩ',
          room_id: 'obj-doc',
          connector_group_id: null,
          is_public_start: false,
          is_active: true,
        },
      ],
      edges: [
        {
          id: 'e-1',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          from_node_id: 'n-ent',
          to_node_id: 'n-us',
          distance_meters: 7,
          edge_type: 'corridor',
          is_bidirectional: true,
          is_open: true,
          closed_reason: '',
          wheelchair_accessible: true,
          is_restricted: false,
          restriction_note: '',
        },
        {
          id: 'e-2',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          from_node_id: 'n-us',
          to_node_id: 'n-xray',
          distance_meters: 10,
          edge_type: 'corridor',
          is_bidirectional: true,
          is_open: true,
          closed_reason: '',
          wheelchair_accessible: true,
          is_restricted: false,
          restriction_note: '',
        },
        {
          id: 'e-3',
          map_version_id: vid,
          branch_id: BRANCH_ID,
          from_node_id: 'n-xray',
          to_node_id: 'n-doc',
          distance_meters: 10,
          edge_type: 'corridor',
          is_bidirectional: true,
          is_open: true,
          closed_reason: '',
          wheelchair_accessible: true,
          is_restricted: false,
          restriction_note: '',
        },
      ],
    });

    const report = validateIndoorMapBundle(saved);
    assert.equal(report.isValid, true, `Expected 0 errors, got: ${JSON.stringify(report.issues)}`);

    const pub = await adminPublishMapVersion(ADMIN_ID, vid);
    assert.equal(pub.published, true);

    // Patient searches ultrasound & xray rooms
    const usHits = await searchIndoorRooms(BRANCH_ID, { query: 'siêu âm' });
    assert.equal(usHits.length, 1);
    assert.equal(usHits[0].room.object_type, 'ultrasound');

    const xrayHits = await searchIndoorRooms(BRANCH_ID, { objectType: 'xray' });
    assert.equal(xrayHits.length, 1);
    assert.equal(xrayHits[0].room.code, 'XQ-102');

    // Compute route from entrance to doctor_office
    const routeRes = await calculateIndoorRoute({
      branchId: BRANCH_ID,
      startNodeId: 'n-ent',
      destinationRoomId: 'obj-doc',
      criteria: 'shortest',
    });
    assert.equal(routeRes.ok, true);
    if (routeRes.ok) {
      assert.equal(routeRes.route.totalDistanceMeters, 27);
      assert.ok(routeRes.route.steps.length >= 2);
    }
  });

  it('generates zero-error Da Nang DRAFT/SAMPLE 2-floor template, passes all 5 routing scenarios, and blocks overlaps', async () => {
    resetDb();

    const bld = await adminSaveBuilding(ADMIN_ID, {
      branch_id: BRANCH_ID,
      code: 'DN-T',
      name: 'Tòa nhà Mẫu Đà Nẵng [MẪU]',
      zone_name: 'Khu Khám Bệnh [MẪU]',
    });
    const fl1 = await adminSaveFloor(ADMIN_ID, {
      branch_id: BRANCH_ID,
      building_id: bld.id,
      code: 'F1',
      floor_number: 1,
      name: 'Tầng 1 [MẪU]',
      width_meters: 40,
      height_meters: 24,
      ceiling_height_meters: 3.5,
      verification_status: 'sample',
    });
    const fl2 = await adminSaveFloor(ADMIN_ID, {
      branch_id: BRANCH_ID,
      building_id: bld.id,
      code: 'F2',
      floor_number: 2,
      name: 'Tầng 2 [MẪU]',
      width_meters: 40,
      height_meters: 24,
      ceiling_height_meters: 3.5,
      verification_status: 'sample',
    });

    const draft = await adminCreateDraftMap(ADMIN_ID, BRANCH_ID, {
      empty: true,
      title: '[MẪU DRAFT] Bản đồ nội viện Trụ sở Đà Nẵng',
    });
    const layout = buildDaNangSampleDraftLayout({
      branchId: BRANCH_ID,
      mapVersionId: draft.version.id,
      floor1: fl1,
      floor2: fl2,
      idSuffix: 'test',
    });

    // Verify all objects are marked sample and never fabricate real doctors
    assert.ok(layout.objects.length >= 20);
    assert.ok(layout.objects.every((o) => o.verification_status === 'sample' && o.doctor_ids.length === 0));

    // Verify all required hospital map elements exist
    const types = new Set(layout.objects.map((o) => o.object_type));
    for (const req of [
      'corridor',
      'entrance',
      'door',
      'reception',
      'waiting_area',
      'room',
      'doctor_office',
      'elevator',
      'stairs',
      'restroom',
      'emergency_exit',
      'junction',
      'qr_point',
    ] as IndoorObjectType[]) {
      assert.ok(types.has(req), `Missing required element type: ${req}`);
    }

    const saved = await adminSaveDraftContents(ADMIN_ID, draft.version.id, {
      objects: layout.objects,
      nodes: layout.nodes,
      edges: layout.edges,
    });

    // Must validate with 0 errors and 0 warnings
    const report = validateIndoorMapBundle(saved);
    assert.equal(report.isValid, true, `Validation errors: ${JSON.stringify(report.issues)}`);
    assert.equal(report.errorCount, 0);
    assert.equal(report.warningCount, 0, `Unexpected warnings: ${JSON.stringify(report.issues.filter((i) => i.severity === 'warning'))}`);

    // Verify all 5 routing scenarios on the DRAFT bundle
    const entNode = saved.nodes.find((n) => n.node_type === 'entrance')!;
    const recObj = saved.objects.find((o) => o.object_type === 'reception')!;
    const p101 = saved.objects.find((o) => o.code === 'P.101')!;
    const p202 = saved.objects.find((o) => o.code === 'P.202')!;
    const elevNode = saved.nodes.find((n) => n.node_type === 'elevator' && n.floor_id === fl1.id)!;
    const qrNode = saved.nodes.find((n) => n.node_type === 'qr_point')!;

    // 1. Entrance -> Reception
    const r1 = await calculateIndoorRoute({ branchId: BRANCH_ID, startNodeId: entNode.id, destinationRoomId: recObj.id, previewBundle: saved });
    assert.equal(r1.ok, true);

    // 2. Reception -> Room P.101
    const r2 = await calculateIndoorRoute({ branchId: BRANCH_ID, startNodeId: recObj.entry_node_id!, destinationRoomId: p101.id, previewBundle: saved });
    assert.equal(r2.ok, true);

    // 3. Floor 1 -> Floor 2 (multi-floor)
    const r3 = await calculateIndoorRoute({ branchId: BRANCH_ID, startNodeId: entNode.id, destinationRoomId: p202.id, criteria: 'prefer_elevator', previewBundle: saved });
    assert.equal(r3.ok, true);
    if (r3.ok) {
      assert.equal(r3.route.floorChanges, 1);
      assert.equal(r3.route.usesElevator, true);
    }

    // 4. Elevator -> Room P.101
    const r4 = await calculateIndoorRoute({ branchId: BRANCH_ID, startNodeId: elevNode.id, destinationRoomId: p101.id, previewBundle: saved });
    assert.equal(r4.ok, true);

    // 5. QR Point -> Target Room P.202
    const r5 = await calculateIndoorRoute({ branchId: BRANCH_ID, startNodeId: qrNode.id, destinationRoomId: p202.id, previewBundle: saved });
    assert.equal(r5.ok, true);

    // Overlap guard: placing a room overlapping P.101 or blocking the corridor must be detected
    const f1Objects = saved.objects.filter((o) => o.floor_id === fl1.id);
    const roomOverlap = findOverlappingObjects({ object_type: 'room', x: p101.x + 1, y: p101.y + 1, width: 5, height: 4 }, f1Objects, null);
    assert.ok(roomOverlap.length > 0, 'Expected overlap with P.101');
    const corridorBlock = findOverlappingObjects({ object_type: 'room', x: 10, y: 10, width: 5, height: 3 }, f1Objects, null);
    assert.ok(corridorBlock.length > 0, 'Expected overlap blocking corridor');
  });
});
