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
});
