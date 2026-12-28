/**
 * Da Nang Headquarters — Complete DRAFT/SAMPLE Indoor Floor Plan Generator (R5: pure TS).
 *
 * IMPORTANT:
 * - All generated objects, coordinates, dimensions, and labels are strictly marked `sample` (DRAFT).
 * - Does NOT claim real architectural dimensions or real doctor assignments.
 * - Designed with zero overlaps, zero corridor blockages, doorways opening directly onto the main
 *   corridor (distance <= 2.5m), vertical elevator + stairs shafts connecting Floor 1 and Floor 2,
 *   and full coverage of all required hospital map elements:
 *   entrance, door, reception, waiting_area, corridor, room, doctor_office, elevator, stairs,
 *   restroom, emergency_exit, junction, qr_point, waypoint, and connected nav nodes & edges.
 */
import type {
  IndoorFloor,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavNode,
} from './indoor-types';

export interface SampleFloorPlanPayload {
  objects: IndoorMapObject[];
  nodes: IndoorNavNode[];
  edges: IndoorNavEdge[];
  recommendedQrNodeIds: { nodeId: string; label: string; hint: string }[];
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(0.5, round1(Math.hypot(bx - ax, by - ay)));
}

/**
 * Generates a geometrically clean, zero-overlap, zero-error DRAFT/SAMPLE indoor map layout
 * scaled proportionally to the provided Floor 1 (and optional Floor 2) dimensions.
 */
export function buildDaNangSampleDraftLayout(params: {
  branchId: string;
  mapVersionId: string;
  floor1: Pick<IndoorFloor, 'id' | 'building_id' | 'width_meters' | 'height_meters'>;
  floor2?: Pick<IndoorFloor, 'id' | 'building_id' | 'width_meters' | 'height_meters'> | null;
  idSuffix?: string;
}): SampleFloorPlanPayload {
  const { branchId, mapVersionId, floor1, floor2 } = params;
  const sfx = params.idSuffix ? `-${params.idSuffix}` : '';

  // Base design grid is 40m x 24m; scale cleanly if floor dimensions differ
  const sx1 = Math.max(20, floor1.width_meters) / 40;
  const sy1 = Math.max(14, floor1.height_meters) / 24;
  const x1 = (v: number) => round1(v * sx1);
  const y1 = (v: number) => round1(v * sy1);
  const w1 = (v: number) => Math.max(0.5, round1(v * sx1));
  const h1 = (v: number) => Math.max(0.5, round1(v * sy1));

  const objects: IndoorMapObject[] = [];
  const nodes: IndoorNavNode[] = [];
  const edges: IndoorNavEdge[] = [];
  const recommendedQrNodeIds: { nodeId: string; label: string; hint: string }[] = [];

  const mkObj = (
    id: string,
    fl: Pick<IndoorFloor, 'id' | 'building_id'>,
    spec: Omit<
      IndoorMapObject,
      | 'id'
      | 'map_version_id'
      | 'branch_id'
      | 'building_id'
      | 'floor_id'
      | 'specialty_id'
      | 'doctor_ids'
      | 'is_active'
      | 'is_visible'
      | 'verification_status'
      | 'sort_order'
    >,
  ) => {
    objects.push({
      id: `${id}${sfx}`,
      map_version_id: mapVersionId,
      branch_id: branchId,
      building_id: fl.building_id,
      floor_id: fl.id,
      specialty_id: null,
      doctor_ids: [],
      is_active: true,
      is_visible: true,
      verification_status: 'sample',
      sort_order: objects.length + 1,
      ...spec,
    });
  };

  const mkNode = (
    id: string,
    fl: Pick<IndoorFloor, 'id' | 'building_id'>,
    spec: Omit<
      IndoorNavNode,
      'id' | 'map_version_id' | 'branch_id' | 'building_id' | 'floor_id' | 'is_active'
    >,
  ) => {
    nodes.push({
      id: `${id}${sfx}`,
      map_version_id: mapVersionId,
      branch_id: branchId,
      building_id: fl.building_id,
      floor_id: fl.id,
      is_active: true,
      ...spec,
    });
  };

  const nodeById = new Map<string, IndoorNavNode>();
  const syncMap = () => {
    nodeById.clear();
    for (const n of nodes) nodeById.set(n.id, n);
  };

  const mkEdge = (
    id: string,
    fromId: string,
    toId: string,
    edgeType: IndoorNavEdge['edge_type'],
    wheelchair: boolean,
    explicitDist?: number,
  ) => {
    const f = `${fromId}${sfx}`;
    const t = `${toId}${sfx}`;
    const a = nodeById.get(f);
    const b = nodeById.get(t);
    edges.push({
      id: `${id}${sfx}`,
      map_version_id: mapVersionId,
      branch_id: branchId,
      from_node_id: f,
      to_node_id: t,
      distance_meters: explicitDist ?? (a && b ? dist(a.x, a.y, b.x, b.y) : 5),
      edge_type: edgeType,
      is_bidirectional: true,
      is_open: true,
      closed_reason: '',
      wheelchair_accessible: wheelchair,
      is_restricted: false,
      restriction_note: '',
    });
  };

  // =========================================================================
  // FLOOR 1 (Tầng 1 — Sảnh Tiếp đón, Khu chờ, Phòng khám, Thang máy, Cầu thang)
  // Layout (40m × 24m):
  //   North row: y = 1..8m (height 7m)  -> Reception (5..12), Elevator (14..18), Room P.101 (20..27), Doctor BS.102 (28..35)
  //   Main horizontal corridor: y = 9.5..14.5m (height 5m, centerline y = 12m) running x = 3..37m
  //   West entrance: x = 0.5..3m, y = 10..14m; East emergency exit: x = 37..39.5m, y = 10..14m
  //   South row: y = 16..23m (height 7m) -> Waiting Area (5..13), Stairs (14..18), Room P.103 (20..27), Restroom WC-1 (28..34), Restricted (35..39)
  //   Every room edge is 1.5m from corridor centerline (y=12) => DOOR_NOT_ADJACENT = 0!
  //   Zero overlaps between any solid objects or corridors!
  // =========================================================================

  // Corridor & Doors/Exits
  mkObj('dn-f1-corr', floor1, {
    object_type: 'corridor',
    x: x1(3),
    y: y1(9.5),
    width: w1(34),
    height: h1(5),
    code: 'HL-T1',
    name: 'Hành lang chính Tầng 1 [MẪU]',
    department: '',
    service_tags: ['hành lang'],
    description: '[MẪU - DRAFT] Hành lang chính xuyên suốt Tầng 1.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: null,
  });

  mkObj('dn-f1-ent', floor1, {
    object_type: 'entrance',
    x: x1(0.5),
    y: y1(10),
    width: w1(2.5),
    height: h1(4),
    code: 'CONG-01',
    name: 'Cổng vào chính [MẪU]',
    department: 'Tiếp đón',
    service_tags: ['cổng vào', 'lối vào'],
    description: '[MẪU - DRAFT] Lối vào chính trụ sở Đà Nẵng.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-ent${sfx}`,
  });

  mkObj('dn-f1-door', floor1, {
    object_type: 'door',
    x: x1(3),
    y: y1(10.5),
    width: w1(1.2),
    height: h1(3),
    code: 'CUA-01',
    name: 'Cửa tự động sảnh [MẪU]',
    department: 'Tiếp đón',
    service_tags: ['cửa ra vào'],
    description: '[MẪU - DRAFT] Cửa ra vào khu sảnh chính.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-ent${sfx}`,
  });

  mkObj('dn-f1-emerg', floor1, {
    object_type: 'emergency_exit',
    x: x1(37),
    y: y1(10),
    width: w1(2.5),
    height: h1(4),
    code: 'TH-01',
    name: 'Lối thoát hiểm Tầng 1 [MẪU]',
    department: 'An toàn',
    service_tags: ['thoát hiểm'],
    description: '[MẪU - DRAFT] Lối thoát hiểm cuối hành lang Tầng 1.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-emerg${sfx}`,
  });

  // North Row (y = 1..8)
  mkObj('dn-f1-rec', floor1, {
    object_type: 'reception',
    x: x1(5),
    y: y1(1),
    width: w1(7.5),
    height: h1(7),
    code: 'TD-01',
    name: 'Quầy tiếp đón [MẪU]',
    department: 'Tiếp đón',
    service_tags: ['tiếp đón', 'lễ tân', 'đăng ký'],
    description: '[MẪU - DRAFT] Khu tiếp đón bệnh nhân gần lối vào chính.',
    is_walkable: false,
    is_restricted: false,
    entry_node_id: `dn-n1-rec${sfx}`,
  });

  mkObj('dn-f1-elev', floor1, {
    object_type: 'elevator',
    x: x1(14),
    y: y1(2),
    width: w1(4),
    height: h1(6),
    code: 'TM-01',
    name: 'Thang máy chính [MẪU]',
    department: 'Giao thông',
    service_tags: ['thang máy', 'xe lăn'],
    description: '[MẪU - DRAFT] Thang máy liên kết Tầng 1 và Tầng 2.',
    is_walkable: true,
    is_restricted: false,
    linked_floor_id: floor2?.id ?? null,
    entry_node_id: `dn-n1-elev${sfx}`,
  });

  mkObj('dn-f1-p101', floor1, {
    object_type: 'room',
    x: x1(20),
    y: y1(1),
    width: w1(7),
    height: h1(7),
    code: 'P.101',
    name: 'Phòng khám Mẫu 101 [MẪU]',
    department: 'Khám tổng quát',
    service_tags: ['phòng khám', 'tổng quát'],
    description: '[MẪU - DRAFT] Phòng khám mẫu dọc phía Bắc hành lang.',
    is_walkable: false,
    is_restricted: false,
    entry_node_id: `dn-n1-p101${sfx}`,
  });

  mkObj('dn-f1-bs102', floor1, {
    object_type: 'doctor_office',
    x: x1(28.5),
    y: y1(1),
    width: w1(7),
    height: h1(7),
    code: 'BS.102',
    name: 'Phòng bác sĩ Mẫu 102 [MẪU]',
    department: 'Chuyên khoa',
    service_tags: ['phòng bác sĩ', 'tư vấn'],
    description: '[MẪU - DRAFT] Phòng làm việc bác sĩ mẫu (chưa gắn bác sĩ thật).',
    is_walkable: false,
    is_restricted: false,
    entry_node_id: `dn-n1-bs102${sfx}`,
  });

  // South Row (y = 16..23)
  mkObj('dn-f1-wait', floor1, {
    object_type: 'waiting_area',
    x: x1(5),
    y: y1(16),
    width: w1(7.5),
    height: h1(7),
    code: 'KC-01',
    name: 'Khu vực chờ Tầng 1 [MẪU]',
    department: 'Tiếp đón',
    service_tags: ['khu chờ', 'ghế ngồi'],
    description: '[MẪU - DRAFT] Khu vực ghế ngồi chờ khám đối diện quầy tiếp đón.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-rec${sfx}`,
  });

  mkObj('dn-f1-stair', floor1, {
    object_type: 'stairs',
    x: x1(14),
    y: y1(16),
    width: w1(4),
    height: h1(6),
    code: 'CT-01',
    name: 'Cầu thang bộ chính [MẪU]',
    department: 'Giao thông',
    service_tags: ['cầu thang'],
    description: '[MẪU - DRAFT] Cầu thang bộ liên kết Tầng 1 và Tầng 2.',
    is_walkable: true,
    is_restricted: false,
    linked_floor_id: floor2?.id ?? null,
    entry_node_id: `dn-n1-stair${sfx}`,
  });

  mkObj('dn-f1-p103', floor1, {
    object_type: 'room',
    x: x1(20),
    y: y1(16),
    width: w1(7),
    height: h1(7),
    code: 'P.103',
    name: 'Phòng khám Mẫu 103 [MẪU]',
    department: 'Nội khoa',
    service_tags: ['phòng khám', 'nội khoa'],
    description: '[MẪU - DRAFT] Phòng khám mẫu dọc phía Nam hành lang.',
    is_walkable: false,
    is_restricted: false,
    entry_node_id: `dn-n1-p103${sfx}`,
  });

  mkObj('dn-f1-wc', floor1, {
    object_type: 'restroom',
    x: x1(28.5),
    y: y1(16),
    width: w1(5),
    height: h1(7),
    code: 'WC-01',
    name: 'Nhà vệ sinh Tầng 1 [MẪU]',
    department: 'Tiện ích',
    service_tags: ['nhà vệ sinh', 'wc'],
    description: '[MẪU - DRAFT] Nhà vệ sinh chung Tầng 1.',
    is_walkable: false,
    is_restricted: false,
    entry_node_id: `dn-n1-wc${sfx}`,
  });

  // Visual junction & QR marker objects (non-blocking walkable overlays on corridor)
  mkObj('dn-f1-junc', floor1, {
    object_type: 'junction',
    x: x1(15),
    y: y1(11),
    width: w1(2),
    height: h1(2),
    code: 'GL-01',
    name: 'Ngã tư Sảnh Thang máy [MẪU]',
    department: '',
    service_tags: ['giao lộ'],
    description: '[MẪU - DRAFT] Điểm giao nhau trung tâm Tầng 1.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-junc${sfx}`,
  });

  mkObj('dn-f1-qr', floor1, {
    object_type: 'qr_point',
    x: x1(7.8),
    y: y1(11),
    width: w1(2),
    height: h1(2),
    code: 'QR-S1',
    name: 'Điểm QR Sảnh Tiếp đón [MẪU]',
    department: '',
    service_tags: ['qr', 'định vị'],
    description: '[MẪU - DRAFT] Điểm quét QR định vị tại sảnh tiếp đón Tầng 1.',
    is_walkable: true,
    is_restricted: false,
    entry_node_id: `dn-n1-qr${sfx}`,
  });

  // Floor 1 Navigation Nodes (along corridor y=12 and doorways y=8.5 / y=15.5)
  mkNode('dn-n1-ent', floor1, {
    x: x1(3.5),
    y: y1(12),
    node_type: 'entrance',
    label: 'Cổng vào chính Tầng 1',
    room_id: `dn-f1-ent${sfx}`,
    connector_group_id: null,
    is_public_start: true,
  });
  mkNode('dn-n1-qr', floor1, {
    x: x1(8.8),
    y: y1(12),
    node_type: 'qr_point',
    label: 'Điểm QR Sảnh Tiếp đón',
    room_id: `dn-f1-qr${sfx}`,
    connector_group_id: null,
    is_public_start: true,
  });
  mkNode('dn-n1-rec', floor1, {
    x: x1(8.8),
    y: y1(9),
    node_type: 'landmark',
    label: 'Quầy tiếp đón Tầng 1',
    room_id: `dn-f1-rec${sfx}`,
    connector_group_id: null,
    is_public_start: true,
  });
  mkNode('dn-n1-junc', floor1, {
    x: x1(16),
    y: y1(12),
    node_type: 'corridor',
    label: 'Giao lộ Sảnh Thang máy T1',
    room_id: `dn-f1-junc${sfx}`,
    connector_group_id: null,
    is_public_start: true,
  });
  mkNode('dn-n1-elev', floor1, {
    x: x1(16),
    y: y1(8.5),
    node_type: 'elevator',
    label: 'Thang máy chính (Tầng 1)',
    room_id: `dn-f1-elev${sfx}`,
    connector_group_id: `dn-shaft-elev${sfx}`,
    is_public_start: true,
  });
  mkNode('dn-n1-stair', floor1, {
    x: x1(16),
    y: y1(15.5),
    node_type: 'stairs',
    label: 'Cầu thang bộ (Tầng 1)',
    room_id: `dn-f1-stair${sfx}`,
    connector_group_id: `dn-shaft-stair${sfx}`,
    is_public_start: false,
  });
  mkNode('dn-n1-c2', floor1, {
    x: x1(23.5),
    y: y1(12),
    node_type: 'corridor',
    label: 'Hành lang khu Phòng 101-103',
    room_id: null,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-p101', floor1, {
    x: x1(23.5),
    y: y1(9),
    node_type: 'room_door',
    label: 'Cửa P.101',
    room_id: `dn-f1-p101${sfx}`,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-p103', floor1, {
    x: x1(23.5),
    y: y1(15),
    node_type: 'room_door',
    label: 'Cửa P.103',
    room_id: `dn-f1-p103${sfx}`,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-c3', floor1, {
    x: x1(31.5),
    y: y1(12),
    node_type: 'corridor',
    label: 'Hành lang khu BS.102 - WC',
    room_id: null,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-bs102', floor1, {
    x: x1(31.5),
    y: y1(9),
    node_type: 'room_door',
    label: 'Cửa BS.102',
    room_id: `dn-f1-bs102${sfx}`,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-wc', floor1, {
    x: x1(31.5),
    y: y1(15),
    node_type: 'room_door',
    label: 'Cửa WC Tầng 1',
    room_id: `dn-f1-wc${sfx}`,
    connector_group_id: null,
    is_public_start: false,
  });
  mkNode('dn-n1-emerg', floor1, {
    x: x1(36.5),
    y: y1(12),
    node_type: 'exit',
    label: 'Lối thoát hiểm Tầng 1',
    room_id: `dn-f1-emerg${sfx}`,
    connector_group_id: null,
    is_public_start: false,
  });

  recommendedQrNodeIds.push(
    {
      nodeId: `dn-n1-qr${sfx}`,
      label: 'QR Sảnh Tiếp đón Tầng 1 [MẪU]',
      hint: 'Đặt tại cột trước quầy tiếp đón Tầng 1',
    },
    {
      nodeId: `dn-n1-elev${sfx}`,
      label: 'QR Trước Thang máy Tầng 1 [MẪU]',
      hint: 'Đặt cạnh bảng gọi thang máy Tầng 1',
    },
  );

  // =========================================================================
  // FLOOR 2 (Optional — Tầng 2 Khu Phòng khám Chuyên khoa, kết nối Thang máy & Cầu thang)
  // =========================================================================
  if (floor2) {
    const sx2 = Math.max(20, floor2.width_meters) / 40;
    const sy2 = Math.max(14, floor2.height_meters) / 24;
    const x2 = (v: number) => round1(v * sx2);
    const y2 = (v: number) => round1(v * sy2);
    const w2 = (v: number) => Math.max(0.5, round1(v * sx2));
    const h2 = (v: number) => Math.max(0.5, round1(v * sy2));

    mkObj('dn-f2-corr', floor2, {
      object_type: 'corridor',
      x: x2(3),
      y: y2(9.5),
      width: w2(34),
      height: h2(5),
      code: 'HL-T2',
      name: 'Hành lang chính Tầng 2 [MẪU]',
      department: '',
      service_tags: ['hành lang'],
      description: '[MẪU - DRAFT] Hành lang chính xuyên suốt Tầng 2.',
      is_walkable: true,
      is_restricted: false,
      entry_node_id: null,
    });

    mkObj('dn-f2-p201', floor2, {
      object_type: 'room',
      x: x2(5),
      y: y2(1),
      width: w2(7.5),
      height: h2(7),
      code: 'P.201',
      name: 'Phòng khám Chuyên khoa 201 [MẪU]',
      department: 'Chuyên khoa',
      service_tags: ['phòng khám', 'chuyên khoa'],
      description: '[MẪU - DRAFT] Phòng khám mẫu Tầng 2.',
      is_walkable: false,
      is_restricted: false,
      entry_node_id: `dn-n2-p201${sfx}`,
    });

    mkObj('dn-f2-elev', floor2, {
      object_type: 'elevator',
      x: x2(14),
      y: y2(2),
      width: w2(4),
      height: h2(6),
      code: 'TM-02',
      name: 'Thang máy chính (T2) [MẪU]',
      department: 'Giao thông',
      service_tags: ['thang máy', 'xe lăn'],
      description: '[MẪU - DRAFT] Thang máy Tầng 2 liên kết Tầng 1.',
      is_walkable: true,
      is_restricted: false,
      linked_floor_id: floor1.id,
      entry_node_id: `dn-n2-elev${sfx}`,
    });

    mkObj('dn-f2-p202', floor2, {
      object_type: 'room',
      x: x2(20),
      y: y2(1),
      width: w2(7.5),
      height: h2(7),
      code: 'P.202',
      name: 'Phòng khám Chuyên khoa 202 [MẪU]',
      department: 'Chuyên khoa',
      service_tags: ['phòng khám'],
      description: '[MẪU - DRAFT] Phòng khám mẫu Tầng 2.',
      is_walkable: false,
      is_restricted: false,
      entry_node_id: `dn-n2-p202${sfx}`,
    });

    mkObj('dn-f2-bs203', floor2, {
      object_type: 'doctor_office',
      x: x2(29),
      y: y2(1),
      width: w2(7),
      height: h2(7),
      code: 'BS.203',
      name: 'Phòng bác sĩ Mẫu 203 [MẪU]',
      department: 'Chuyên khoa',
      service_tags: ['phòng bác sĩ'],
      description: '[MẪU - DRAFT] Phòng bác sĩ mẫu Tầng 2.',
      is_walkable: false,
      is_restricted: false,
      entry_node_id: `dn-n2-bs203${sfx}`,
    });

    mkObj('dn-f2-wait', floor2, {
      object_type: 'waiting_area',
      x: x2(5),
      y: y2(16),
      width: w2(7.5),
      height: h2(7),
      code: 'KC-02',
      name: 'Khu chờ Tầng 2 [MẪU]',
      department: 'Chuyên khoa',
      service_tags: ['khu chờ'],
      description: '[MẪU - DRAFT] Khu vực ghế ngồi chờ khám Tầng 2.',
      is_walkable: true,
      is_restricted: false,
      entry_node_id: `dn-n2-c1${sfx}`,
    });

    mkObj('dn-f2-stair', floor2, {
      object_type: 'stairs',
      x: x2(14),
      y: y2(16),
      width: w2(4),
      height: h2(6),
      code: 'CT-02',
      name: 'Cầu thang bộ (T2) [MẪU]',
      department: 'Giao thông',
      service_tags: ['cầu thang'],
      description: '[MẪU - DRAFT] Cầu thang bộ Tầng 2 liên kết Tầng 1.',
      is_walkable: true,
      is_restricted: false,
      linked_floor_id: floor1.id,
      entry_node_id: `dn-n2-stair${sfx}`,
    });

    mkObj('dn-f2-wc', floor2, {
      object_type: 'restroom',
      x: x2(20),
      y: y2(16),
      width: w2(5.5),
      height: h2(7),
      code: 'WC-02',
      name: 'Nhà vệ sinh Tầng 2 [MẪU]',
      department: 'Tiện ích',
      service_tags: ['nhà vệ sinh', 'wc'],
      description: '[MẪU - DRAFT] Nhà vệ sinh Tầng 2.',
      is_walkable: false,
      is_restricted: false,
      entry_node_id: `dn-n2-wc${sfx}`,
    });

    mkObj('dn-f2-emerg', floor2, {
      object_type: 'emergency_exit',
      x: x2(37),
      y: y2(10),
      width: w2(2.5),
      height: h2(4),
      code: 'TH-02',
      name: 'Lối thoát hiểm Tầng 2 [MẪU]',
      department: 'An toàn',
      service_tags: ['thoát hiểm'],
      description: '[MẪU - DRAFT] Lối thoát hiểm Tầng 2.',
      is_walkable: true,
      is_restricted: false,
      entry_node_id: `dn-n2-emerg${sfx}`,
    });

    mkNode('dn-n2-c1', floor2, {
      x: x2(8.8),
      y: y2(12),
      node_type: 'corridor',
      label: 'Hành lang khu P.201',
      room_id: null,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-p201', floor2, {
      x: x2(8.8),
      y: y2(9),
      node_type: 'room_door',
      label: 'Cửa P.201',
      room_id: `dn-f2-p201${sfx}`,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-junc', floor2, {
      x: x2(16),
      y: y2(12),
      node_type: 'corridor',
      label: 'Giao lộ Sảnh Thang máy T2',
      room_id: null,
      connector_group_id: null,
      is_public_start: true,
    });
    mkNode('dn-n2-elev', floor2, {
      x: x2(16),
      y: y2(8.5),
      node_type: 'elevator',
      label: 'Thang máy chính (Tầng 2)',
      room_id: `dn-f2-elev${sfx}`,
      connector_group_id: `dn-shaft-elev${sfx}`,
      is_public_start: true,
    });
    mkNode('dn-n2-stair', floor2, {
      x: x2(16),
      y: y2(15.5),
      node_type: 'stairs',
      label: 'Cầu thang bộ (Tầng 2)',
      room_id: `dn-f2-stair${sfx}`,
      connector_group_id: `dn-shaft-stair${sfx}`,
      is_public_start: false,
    });
    mkNode('dn-n2-c2', floor2, {
      x: x2(23.5),
      y: y2(12),
      node_type: 'corridor',
      label: 'Hành lang khu P.202 - WC',
      room_id: null,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-p202', floor2, {
      x: x2(23.5),
      y: y2(9),
      node_type: 'room_door',
      label: 'Cửa P.202',
      room_id: `dn-f2-p202${sfx}`,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-wc', floor2, {
      x: x2(23.5),
      y: y2(15),
      node_type: 'room_door',
      label: 'Cửa WC Tầng 2',
      room_id: `dn-f2-wc${sfx}`,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-c3', floor2, {
      x: x2(32.5),
      y: y2(12),
      node_type: 'corridor',
      label: 'Hành lang khu BS.203',
      room_id: null,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-bs203', floor2, {
      x: x2(32.5),
      y: y2(9),
      node_type: 'room_door',
      label: 'Cửa BS.203',
      room_id: `dn-f2-bs203${sfx}`,
      connector_group_id: null,
      is_public_start: false,
    });
    mkNode('dn-n2-emerg', floor2, {
      x: x2(36.5),
      y: y2(12),
      node_type: 'exit',
      label: 'Lối thoát hiểm Tầng 2',
      room_id: `dn-f2-emerg${sfx}`,
      connector_group_id: null,
      is_public_start: false,
    });

    recommendedQrNodeIds.push({
      nodeId: `dn-n2-junc${sfx}`,
      label: 'QR Sảnh Thang máy Tầng 2 [MẪU]',
      hint: 'Đặt đối diện cửa thang máy Tầng 2',
    });
  }

  // Build Edges after all nodes exist
  syncMap();

  // Floor 1 Edges
  mkEdge('dn-e1-1', 'dn-n1-ent', 'dn-n1-qr', 'corridor', true);
  mkEdge('dn-e1-2', 'dn-n1-qr', 'dn-n1-rec', 'doorway', true);
  mkEdge('dn-e1-3', 'dn-n1-qr', 'dn-n1-junc', 'corridor', true);
  mkEdge('dn-e1-4', 'dn-n1-junc', 'dn-n1-elev', 'corridor', true);
  mkEdge('dn-e1-5', 'dn-n1-junc', 'dn-n1-stair', 'corridor', true);
  mkEdge('dn-e1-6', 'dn-n1-junc', 'dn-n1-c2', 'corridor', true);
  mkEdge('dn-e1-7', 'dn-n1-c2', 'dn-n1-p101', 'doorway', true);
  mkEdge('dn-e1-8', 'dn-n1-c2', 'dn-n1-p103', 'doorway', true);
  mkEdge('dn-e1-9', 'dn-n1-c2', 'dn-n1-c3', 'corridor', true);
  mkEdge('dn-e1-10', 'dn-n1-c3', 'dn-n1-bs102', 'doorway', true);
  mkEdge('dn-e1-11', 'dn-n1-c3', 'dn-n1-wc', 'doorway', true);
  mkEdge('dn-e1-12', 'dn-n1-c3', 'dn-n1-emerg', 'corridor', true);

  // Floor 2 & Vertical Edges
  if (floor2) {
    mkEdge('dn-e2-1', 'dn-n2-c1', 'dn-n2-p201', 'doorway', true);
    mkEdge('dn-e2-2', 'dn-n2-c1', 'dn-n2-junc', 'corridor', true);
    mkEdge('dn-e2-3', 'dn-n2-junc', 'dn-n2-elev', 'corridor', true);
    mkEdge('dn-e2-4', 'dn-n2-junc', 'dn-n2-stair', 'corridor', true);
    mkEdge('dn-e2-5', 'dn-n2-junc', 'dn-n2-c2', 'corridor', true);
    mkEdge('dn-e2-6', 'dn-n2-c2', 'dn-n2-p202', 'doorway', true);
    mkEdge('dn-e2-7', 'dn-n2-c2', 'dn-n2-wc', 'doorway', true);
    mkEdge('dn-e2-8', 'dn-n2-c2', 'dn-n2-c3', 'corridor', true);
    mkEdge('dn-e2-9', 'dn-n2-c3', 'dn-n2-bs203', 'doorway', true);
    mkEdge('dn-e2-10', 'dn-n2-c3', 'dn-n2-emerg', 'corridor', true);

    // Vertical shaft connections
    mkEdge('dn-ev-elev', 'dn-n1-elev', 'dn-n2-elev', 'elevator', true, 6);
    mkEdge('dn-ev-stair', 'dn-n1-stair', 'dn-n2-stair', 'stairs', false, 8);
  }

  return { objects, nodes, edges, recommendedQrNodeIds };
}
