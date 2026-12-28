import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyzeInterFloorConnectivity,
  buildingsForBranch,
  changeFilterBranch,
  changeFilterBuilding,
  changeFilterFloor,
  DEFAULT_PATHWAY_FILTER,
  DEFAULT_QR_FILTER,
  EMPTY_CASCADING_FILTER,
  extractQrVersions,
  filterAndSortRooms,
  filterLocationQrs,
  filterPathways,
  floorsForScope,
  groupLocationQrs,
  paginateList,
} from '../src/core/domain/indoor-admin-filters';
import type { BranchRoom } from '../src/core/domain/indoor-room-catalog';
import type {
  IndoorBuilding,
  IndoorFloor,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
} from '../src/core/domain/indoor-types';
import type { Branch, LocationQrCode, LocationQrType } from '../src/core/domain/types';

const now = '2026-12-28T08:00:00.000Z';

const branches: Branch[] = [
  {
    id: 'br-dn',
    code: 'DN',
    name: 'Chi nhánh Đà Nẵng',
    address: '155 Nguyễn Văn Linh',
    city: 'Đà Nẵng',
    district: 'Hải Châu',
    latitude: 16.06,
    longitude: 108.21,
    phone: '0236111111',
    emergency_phone: '115',
    operating_hours: '07:00-17:00',
    contact_email: 'dn@clinic.vn',
    is_active: true,
    status: 'active',
    location_version: 1,
    updated_by: null,
    created_at: now,
    updated_at: now,
  },
  {
    id: 'br-hcm',
    code: 'HCM',
    name: 'Chi nhánh TP.HCM',
    address: '12 Nguyễn Trãi',
    city: 'TP.HCM',
    district: 'Quận 1',
    latitude: 10.77,
    longitude: 106.69,
    phone: '0281111111',
    emergency_phone: '115',
    operating_hours: '07:00-17:00',
    contact_email: 'hcm@clinic.vn',
    is_active: true,
    status: 'active',
    location_version: 1,
    updated_by: null,
    created_at: now,
    updated_at: now,
  },
];

const buildings: IndoorBuilding[] = [
  {
    id: 'bld-a',
    branch_id: 'br-dn',
    code: 'A',
    name: 'Tòa nhà A — Khoa Nội',
    zone_name: 'Khu Khám Bệnh',
    description: '',
    sort_order: 1,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
  {
    id: 'bld-b',
    branch_id: 'br-dn',
    code: 'B',
    name: 'Tòa nhà B — Cận Lâm Sàng',
    zone_name: 'Khu Kỹ Thuật',
    description: '',
    sort_order: 2,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
  {
    id: 'bld-hcm-1',
    branch_id: 'br-hcm',
    code: 'C',
    name: 'Tòa nhà C — HCM',
    zone_name: 'Khu Chính',
    description: '',
    sort_order: 1,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
];

const floors: IndoorFloor[] = [
  {
    id: 'fl-a1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    code: 'F1',
    floor_number: 1,
    name: 'Tầng 1',
    width_meters: 40,
    height_meters: 24,
    reference_image_uri: '',
    reference_image_opacity: 0.45,
    reference_scale: 1,
    sort_order: 1,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
  {
    id: 'fl-a2',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    code: 'F2',
    floor_number: 2,
    name: 'Tầng 2',
    width_meters: 40,
    height_meters: 24,
    reference_image_uri: '',
    reference_image_opacity: 0.45,
    reference_scale: 1,
    sort_order: 2,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
  {
    id: 'fl-b1',
    branch_id: 'br-dn',
    building_id: 'bld-b',
    code: 'F1',
    floor_number: 1,
    name: 'Tầng 1 Tòa B',
    width_meters: 40,
    height_meters: 24,
    reference_image_uri: '',
    reference_image_opacity: 0.45,
    reference_scale: 1,
    sort_order: 1,
    status: 'active',
    is_active: true,
    created_at: now,
    updated_at: now,
  },
];

const objects: IndoorMapObject[] = [
  {
    id: 'obj-a201',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a2',
    object_type: 'room',
    x: 4,
    y: 4,
    width: 6,
    height: 5,
    code: 'A201',
    name: 'Phòng khám Nội 201',
    department: 'Khoa Nội',
    specialty_id: null,
    doctor_ids: [],
    service_tags: [],
    description: '',
    is_walkable: false,
    is_restricted: false,
    is_active: true,
    is_visible: true,
    entry_node_id: 'n-a2-1',
    sort_order: 1,
  },
  {
    id: 'obj-rec1',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a1',
    object_type: 'reception',
    x: 2,
    y: 2,
    width: 5,
    height: 3,
    code: 'TD01',
    name: 'Quầy tiếp đón Tầng 1',
    department: 'Tiếp đón',
    specialty_id: null,
    doctor_ids: [],
    service_tags: [],
    description: '',
    is_walkable: false,
    is_restricted: false,
    is_active: true,
    is_visible: true,
    entry_node_id: 'n-a1-1',
    sort_order: 2,
  },
];

const nodes: IndoorNavNode[] = [
  {
    id: 'n-a1-1',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a1',
    x: 4,
    y: 6,
    node_type: 'entrance',
    label: 'Sảnh Tầng 1',
    room_id: 'obj-rec1',
    connector_group_id: null,
    is_public_start: true,
    is_active: true,
  },
  {
    id: 'n-a1-elev',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a1',
    x: 10,
    y: 6,
    node_type: 'elevator',
    label: 'Thang máy T1',
    room_id: null,
    connector_group_id: 'elev-1',
    is_public_start: false,
    is_active: true,
  },
  {
    id: 'n-a2-elev',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a2',
    x: 10,
    y: 6,
    node_type: 'elevator',
    label: 'Thang máy T2',
    room_id: null,
    connector_group_id: 'elev-1',
    is_public_start: false,
    is_active: true,
  },
  {
    id: 'n-a2-1',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a2',
    x: 4,
    y: 6,
    node_type: 'room_door',
    label: 'Cửa A201',
    room_id: 'obj-a201',
    connector_group_id: null,
    is_public_start: false,
    is_active: true,
  },
];

const edges: IndoorNavEdge[] = [
  {
    id: 'e-walk',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    from_node_id: 'n-a1-1',
    to_node_id: 'n-a1-elev',
    edge_type: 'corridor',
    distance_meters: 6,
    is_bidirectional: true,
    wheelchair_accessible: true,
    is_open: true,
    closed_reason: '',
    is_restricted: false,
    restriction_note: '',
  },
  {
    id: 'e-elev',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    from_node_id: 'n-a1-elev',
    to_node_id: 'n-a2-elev',
    edge_type: 'elevator',
    distance_meters: 6,
    is_bidirectional: true,
    wheelchair_accessible: true,
    is_open: true,
    closed_reason: '',
    is_restricted: false,
    restriction_note: '',
  },
  {
    id: 'e-stairs',
    map_version_id: 'ver-1',
    branch_id: 'br-dn',
    from_node_id: 'n-a1-1',
    to_node_id: 'n-a2-1',
    edge_type: 'stairs',
    distance_meters: 9,
    is_bidirectional: true,
    wheelchair_accessible: false,
    is_open: false,
    closed_reason: 'Bảo trì cầu thang',
    is_restricted: false,
    restriction_note: '',
  },
];

const qrs: LocationQrCode[] = [
  {
    id: 'qr-1',
    token: 'CCQR:v1:A201ACTIVE',
    qr_type: 'room',
    version: 1,
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a2',
    room_object_id: 'obj-a201',
    room_code: 'A201',
    doctor_id: null,
    node_id: 'n-a2-1',
    map_version_id: 'ver-1',
    label: 'QR Phòng khám A201',
    location_hint: 'Trước cửa phòng A201',
    status: 'active',
    replaced_by_id: null,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    expires_at: null,
    created_by: 'admin-1',
    created_by_role: 'admin',
    created_at: now,
    updated_at: now,
  },
  {
    id: 'qr-2',
    token: 'CCQR:v1:REC1REVOKED',
    qr_type: 'reception',
    version: 2,
    branch_id: 'br-dn',
    building_id: 'bld-a',
    floor_id: 'fl-a1',
    room_object_id: 'obj-rec1',
    room_code: 'TD01',
    doctor_id: null,
    node_id: 'n-a1-1',
    map_version_id: 'ver-1',
    label: 'QR Quầy tiếp đón Tầng 1',
    location_hint: 'Bàn tiếp đón chính',
    status: 'revoked',
    replaced_by_id: null,
    revoked_at: now,
    revoked_by: 'admin-1',
    revoke_reason: 'In lại tem mới',
    expires_at: null,
    created_by: 'admin-1',
    created_by_role: 'admin',
    created_at: now,
    updated_at: now,
  },
  {
    id: 'qr-3',
    token: 'CCQR:v1:HCMBRANCH',
    qr_type: 'branch',
    version: 1,
    branch_id: 'br-hcm',
    building_id: null,
    floor_id: null,
    room_object_id: null,
    room_code: '',
    doctor_id: null,
    node_id: null,
    map_version_id: null,
    label: 'QR Chi nhánh TP.HCM',
    location_hint: 'Cổng chính HCM',
    status: 'active',
    replaced_by_id: null,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    expires_at: null,
    created_by: 'admin-1',
    created_by_role: 'admin',
    created_at: now,
    updated_at: now,
  },
];

const QR_TYPE_LABELS: Record<LocationQrType, string> = {
  branch: 'Cơ sở khám',
  building: 'Tòa nhà',
  floor: 'Tầng',
  indoor_location: 'Điểm định vị',
  reception: 'Quầy tiếp đón',
  room: 'Phòng khám',
  doctor_room: 'Phòng bác sĩ',
};

describe('Admin Indoor Map & QR Redesign — Domain Filters, Grouping & Connectivity', () => {
  it('enforces strict cascading filter resets: Branch -> Building -> Floor -> Room', () => {
    let f = EMPTY_CASCADING_FILTER;
    f = changeFilterBranch(f, 'br-dn');
    f = changeFilterBuilding(f, 'bld-a');
    f = changeFilterFloor(f, 'fl-a2');
    assert.deepEqual(f, { branchId: 'br-dn', buildingId: 'bld-a', floorId: 'fl-a2', roomId: '' });

    // Switching branch resets building, floor, and room
    const switchedBranch = changeFilterBranch(f, 'br-hcm');
    assert.deepEqual(switchedBranch, { branchId: 'br-hcm', buildingId: '', floorId: '', roomId: '' });

    // Switching building resets floor and room
    const switchedBld = changeFilterBuilding(f, 'bld-b');
    assert.deepEqual(switchedBld, { branchId: 'br-dn', buildingId: 'bld-b', floorId: '', roomId: '' });

    // Buildings & floors never leak across branches/buildings
    assert.deepEqual(
      buildingsForBranch(buildings, 'br-hcm').map((b) => b.id),
      ['bld-hcm-1'],
    );
    assert.deepEqual(
      floorsForScope(floors, buildings, 'br-dn', 'bld-b').map((fl) => fl.id),
      ['fl-b1'],
    );
  });

  it('filters QR codes accurately by branch, building, floor, room, type, status, version and combined filters', () => {
    const ctx = { branches, buildings, floors, objects, nodes };

    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, branchId: 'br-dn' }, ctx).length, 2);
    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, branchId: 'br-hcm' }, ctx).length, 1);
    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, buildingId: 'bld-a', floorId: 'fl-a2' }, ctx).length, 1);
    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, roomId: 'obj-a201' }, ctx).length, 1);
    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, qrType: 'reception', status: 'revoked' }, ctx).length, 1);
    assert.equal(filterLocationQrs(qrs, { ...DEFAULT_QR_FILTER, version: '2' }, ctx).length, 1);
    assert.equal(
      filterLocationQrs(
        qrs,
        { ...DEFAULT_QR_FILTER, branchId: 'br-dn', buildingId: 'bld-a', floorId: 'fl-a2', qrType: 'room', status: 'active' },
        ctx,
      )[0]?.id,
      'qr-1',
    );
    assert.deepEqual(extractQrVersions(qrs), [1, 2]);
  });

  it('groups QR codes cleanly by branch, building, floor, room, and type', () => {
    const ctx = { branches, buildings, floors, objects, nodes };
    const byFloor = groupLocationQrs(qrs, 'floor', ctx, QR_TYPE_LABELS);
    assert.equal(byFloor.length, 3);
    const byBranch = groupLocationQrs(qrs, 'branch', ctx, QR_TYPE_LABELS);
    assert.equal(byBranch.length, 2);
    assert.equal(byBranch.find((g) => g.key === 'br-dn')?.items.length, 2);
  });

  it('filters pathways by category (walkway, stairs, elevator, wheelchair, connector), status and endpoints', () => {
    assert.deepEqual(
      filterPathways(edges, nodes, buildings, floors, { ...DEFAULT_PATHWAY_FILTER, category: 'wheelchair' }).map((e) => e.id),
      ['e-walk', 'e-elev'],
    );
    assert.deepEqual(
      filterPathways(edges, nodes, buildings, floors, { ...DEFAULT_PATHWAY_FILTER, category: 'stairs' }).map((e) => e.id),
      ['e-stairs'],
    );
    assert.deepEqual(
      filterPathways(edges, nodes, buildings, floors, { ...DEFAULT_PATHWAY_FILTER, status: 'closed' }).map((e) => e.id),
      ['e-stairs'],
    );
    assert.deepEqual(
      filterPathways(edges, nodes, buildings, floors, { ...DEFAULT_PATHWAY_FILTER, category: 'elevator', status: 'open' }).map((e) => e.id),
      ['e-elev'],
    );
  });

  it('analyzes inter-floor connectivity and identifies isolated floors', () => {
    const summary = analyzeInterFloorConnectivity(floors, nodes, edges);
    assert.equal(summary.totalVerticalEdges, 2);
    assert.equal(summary.elevatorEdges, 1);
    assert.equal(summary.stairsEdges, 1);
    assert.equal(summary.closedVerticalEdges, 1);
    // fl-b1 has no vertical link connected to it
    assert.deepEqual(summary.isolatedFloorIds, ['fl-b1']);
  });

  it('sorts, filters and paginates rooms accurately', () => {
    const branchRooms: BranchRoom[] = objects.map((o) => ({ ...o, version_count: 1 }));
    const byFloor = filterAndSortRooms(
      branchRooms,
      { buildingId: 'bld-a', floorId: '', objectType: 'all', status: 'all', query: '', sortBy: 'floor', sortDir: 'asc' },
      floors,
    );
    assert.deepEqual(
      byFloor.map((r) => r.code),
      ['TD01', 'A201'],
    );

    const page1 = paginateList([1, 2, 3, 4, 5], 1, 2);
    assert.deepEqual(page1.items, [1, 2]);
    assert.equal(page1.totalPages, 3);
    assert.equal(page1.startIndex, 1);
    assert.equal(page1.endIndex, 2);
  });
});
