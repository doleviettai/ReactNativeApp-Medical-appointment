/**
 * Automated Pre-Publish Validation Engine for Hospital Indoor Maps (R5: pure TS).
 *
 * Enforces all safety & routability checks before an Admin draft can be published:
 * 1. Rooms must have non-empty name and code (no duplicates per floor/branch).
 * 2. All objects & nodes must have valid numeric coordinates within floor bounds.
 * 3. No image-only maps without valid routing nodes & edges.
 * 4. No orphan navigation nodes; corridors must form a connected navigable graph.
 * 5. Vertical connectors (elevator/stairs/escalator) must link to another floor.
 * 6. Active rooms must have an entry node and be reachable from an entrance.
 * 7. Navigation edges must NOT cut through walls or restricted areas (2D segment-AABB check).
 */
import { computeRotatedAABB, SOLID_ROOM_OBJECT_TYPES } from './indoor-measurement';
import {
  OBJECT_TYPES_REQUIRING_ROOM_META,
  type IndoorMapBundle,
  type IndoorMapObject,
  type IndoorNavNode,
  type IndoorValidationCode,
  type IndoorValidationIssue,
  type IndoorValidationReport,
  type IndoorValidationSeverity,
} from './indoor-types';

const EPS = 0.001;

/**
 * Tests whether a 2D line segment (x1,y1)-(x2,y2) strictly intersects the interior of an
 * axis-aligned bounding box [rx, rx+rw] x [ry, ry+rh].
 * Uses Liang-Barsky clipping with an inward margin so touching an outer boundary edge
 * (e.g. a doorway node sitting right next to a wall) is allowed, while cutting through
 * the solid interior is rejected.
 */
export function segmentIntersectsRectInterior(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  margin = 0.08,
): boolean {
  const minX = rx + Math.min(margin, rw * 0.25);
  const maxX = rx + rw - Math.min(margin, rw * 0.25);
  const minY = ry + Math.min(margin, rh * 0.25);
  const maxY = ry + rh - Math.min(margin, rh * 0.25);

  if (minX >= maxX || minY >= maxY) return false;

  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    clip(-dx, x1 - minX) &&
    clip(dx, maxX - x1) &&
    clip(-dy, y1 - minY) &&
    clip(dy, maxY - y1)
  ) {
    return t1 - t0 > EPS;
  }
  return false;
}

function isFinitePositive(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function isFiniteNonNeg(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

export function validateIndoorMapBundle(bundle: IndoorMapBundle): IndoorValidationReport {
  const issues: IndoorValidationIssue[] = [];
  let seq = 1;
  const addIssue = (
    severity: IndoorValidationSeverity,
    code: IndoorValidationCode,
    detail: string,
    ctx: { floorId?: string | null; buildingId?: string | null; entityId?: string | null } = {},
  ) => {
    issues.push({
      id: `val-${seq++}`,
      severity,
      code,
      floorId: ctx.floorId ?? null,
      buildingId: ctx.buildingId ?? null,
      entityId: ctx.entityId ?? null,
      detail,
    });
  };

  const activeBuildings = bundle.buildings.filter((b) => (b.status ? b.status === 'active' : b.is_active));
  const buildingById = new Map(activeBuildings.map((b) => [b.id, b]));
  const activeFloors = bundle.floors.filter(
    (f) => (f.status ? f.status === 'active' : f.is_active) && buildingById.has(f.building_id),
  );
  const floorById = new Map(activeFloors.map((f) => [f.id, f]));
  const activeNodes = bundle.nodes.filter((n) => n.is_active);
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const activeObjects = bundle.objects.filter((o) => o.is_active);
  const minCorridorWidth = bundle.version.min_corridor_width_meters ?? 1.5;

  // Check floors have valid buildings & valid measurement scale
  for (const fl of bundle.floors) {
    if (!fl.building_id || !bundle.buildings.some((b) => b.id === fl.building_id && b.branch_id === fl.branch_id)) {
      addIssue(
        'error',
        'FLOOR_MISSING_BUILDING',
        `Tầng "${fl.name}" không thuộc tòa nhà hợp lệ trong chi nhánh.`,
        { floorId: fl.id, buildingId: fl.building_id },
      );
    }
    if (fl.pixels_per_meter !== undefined && (!Number.isFinite(fl.pixels_per_meter) || fl.pixels_per_meter <= 0)) {
      addIssue(
        'error',
        'INVALID_SCALE',
        `Tầng "${fl.name}" có tỷ lệ bản đồ (pixels/m) không hợp lệ.`,
        { floorId: fl.id, buildingId: fl.building_id },
      );
    }
    if (fl.grid_size_meters !== undefined && (!Number.isFinite(fl.grid_size_meters) || fl.grid_size_meters <= 0)) {
      addIssue(
        'error',
        'INVALID_SCALE',
        `Tầng "${fl.name}" có kích thước lưới (grid) không hợp lệ.`,
        { floorId: fl.id, buildingId: fl.building_id },
      );
    }
  }

  // 1. Check image-only / empty routing graph
  if (activeNodes.length < 2 || bundle.edges.length === 0) {
    addIssue(
      'error',
      'IMAGE_ONLY_MAP_NOT_ROUTABLE',
      'Sơ đồ chưa có dữ liệu mạng lưới định tuyến (cần ít nhất 2 điểm định tuyến và 1 đoạn đường nối). Không thể xuất bản bản đồ chỉ có hình ảnh.',
    );
  }

  // 2. Validate objects (rooms, walls, facilities)
  const seenRoomCodes = new Map<string, IndoorMapObject>();
  for (const obj of activeObjects) {
    const floor = floorById.get(obj.floor_id);
    if (!floor) {
      addIssue('error', 'OUT_OF_FLOOR_BOUNDS', `Đối tượng "${obj.name || obj.id}" thuộc tầng không tồn tại hoặc đã ẩn.`, {
        floorId: obj.floor_id,
        buildingId: obj.building_id,
        entityId: obj.id,
      });
      continue;
    }

    if (!isFinitePositive(obj.width) || !isFinitePositive(obj.height)) {
      addIssue('error', 'ZERO_DIMENSION', `Đối tượng "${obj.name || obj.code || obj.id}" có kích thước bằng 0 hoặc âm (${obj.width}m × ${obj.height}m).`, {
        floorId: floor.id,
        buildingId: floor.building_id,
        entityId: obj.id,
      });
    } else if (!isFiniteNonNeg(obj.x) || !isFiniteNonNeg(obj.y)) {
      addIssue('error', 'INVALID_COORDINATES', `Đối tượng "${obj.name || obj.code || obj.id}" có tọa độ không hợp lệ.`, {
        floorId: floor.id,
        buildingId: floor.building_id,
        entityId: obj.id,
      });
    } else {
      const aabb = computeRotatedAABB(obj.x, obj.y, obj.width, obj.height, obj.rotation_deg ?? 0);
      if (
        aabb.minX < -0.05 ||
        aabb.minY < -0.05 ||
        aabb.maxX > floor.width_meters + 0.05 ||
        aabb.maxY > floor.height_meters + 0.05
      ) {
        addIssue(
          'error',
          'OUT_OF_FLOOR_BOUNDS',
          `Đối tượng "${obj.name || obj.code || obj.id}" nằm vượt ra ngoài phạm vi tầng ${floor.name} (${floor.width_meters}m × ${floor.height_meters}m${obj.rotation_deg ? `, góc xoay ${obj.rotation_deg}°` : ''}).`,
          { floorId: floor.id, buildingId: floor.building_id, entityId: obj.id },
        );
      }
    }

    // Corridor minimum operational width warning (never auto-modifies real dimensions)
    if (obj.object_type === 'corridor' && Math.min(obj.width, obj.height) < minCorridorWidth) {
      addIssue(
        'warning',
        'CORRIDOR_TOO_NARROW',
        `Hành lang "${obj.name || obj.id}" có bề rộng ${Math.min(obj.width, obj.height)}m nhỏ hơn mức tối thiểu vận hành (${minCorridorWidth}m).`,
        { floorId: floor.id, buildingId: floor.building_id, entityId: obj.id },
      );
    }

    if (OBJECT_TYPES_REQUIRING_ROOM_META.has(obj.object_type)) {
      if (!obj.name.trim()) {
        addIssue('error', 'ROOM_MISSING_NAME', `Phòng (ID: ${obj.id}) chưa được đặt tên.`, {
          floorId: floor.id,
          buildingId: floor.building_id,
          entityId: obj.id,
        });
      }
      const normalizedCode = obj.code.trim().toUpperCase();
      if (!normalizedCode) {
        addIssue('error', 'ROOM_MISSING_CODE', `Phòng "${obj.name || obj.id}" chưa có mã phòng.`, {
          floorId: floor.id,
          buildingId: floor.building_id,
          entityId: obj.id,
        });
      } else {
        const dupKey = `${obj.building_id}:${normalizedCode}`;
        const prev = seenRoomCodes.get(dupKey);
        if (prev) {
          addIssue(
            'error',
            'DUPLICATE_ROOM_CODE',
            `Mã phòng "${obj.code}" bị trùng lặp trong cùng tòa nhà ("${prev.name}" và "${obj.name}").`,
            { floorId: floor.id, buildingId: floor.building_id, entityId: obj.id },
          );
        } else {
          seenRoomCodes.set(dupKey, obj);
        }
      }

      if (!obj.entry_node_id || !nodeById.has(obj.entry_node_id)) {
        addIssue(
          'error',
          'ROOM_MISSING_ENTRY_NODE',
          `Phòng "${obj.name || obj.code}" chưa được gắn điểm định tuyến trước cửa (entry node).`,
          { floorId: floor.id, buildingId: floor.building_id, entityId: obj.id },
        );
      } else {
        const entryNode = nodeById.get(obj.entry_node_id)!;
        const dx = Math.max(obj.x - entryNode.x, 0, entryNode.x - (obj.x + obj.width));
        const dy = Math.max(obj.y - entryNode.y, 0, entryNode.y - (obj.y + obj.height));
        const distFromRoom = Math.hypot(dx, dy);
        if (distFromRoom > 4) {
          addIssue(
            'warning',
            'DOOR_NOT_ADJACENT',
            `Điểm cửa (entry node) của phòng "${obj.name || obj.code}" cách mép phòng ${Math.round(distFromRoom * 10) / 10}m, nên đặt sát cửa phòng và nối với hành lang.`,
            { floorId: floor.id, buildingId: floor.building_id, entityId: obj.id },
          );
        }
      }
    }
  }

  // 2b. Check abnormal overlap between solid rooms/facilities (and rooms blocking corridors) on the same floor
  const solidsByFloor = new Map<string, IndoorMapObject[]>();
  const corridorsByFloor = new Map<string, IndoorMapObject[]>();
  for (const obj of activeObjects) {
    if (SOLID_ROOM_OBJECT_TYPES.has(obj.object_type)) {
      const list = solidsByFloor.get(obj.floor_id) ?? [];
      list.push(obj);
      solidsByFloor.set(obj.floor_id, list);
    } else if (obj.object_type === 'corridor') {
      const list = corridorsByFloor.get(obj.floor_id) ?? [];
      list.push(obj);
      corridorsByFloor.set(obj.floor_id, list);
    }
  }
  for (const [floorId, floorSolids] of solidsByFloor) {
    for (let i = 0; i < floorSolids.length; i++) {
      for (let j = i + 1; j < floorSolids.length; j++) {
        const a = floorSolids[i];
        const b = floorSolids[j];
        const aabbA = computeRotatedAABB(a.x, a.y, a.width, a.height, a.rotation_deg ?? 0);
        const aabbB = computeRotatedAABB(b.x, b.y, b.width, b.height, b.rotation_deg ?? 0);
        const overlapX = Math.min(aabbA.maxX, aabbB.maxX) - Math.max(aabbA.minX, aabbB.minX);
        const overlapY = Math.min(aabbA.maxY, aabbB.maxY) - Math.max(aabbA.minY, aabbB.minY);
        if (overlapX > 0.25 && overlapY > 0.25) {
          addIssue(
            'warning',
            'ROOM_OVERLAP',
            `Hai đối tượng "${a.name || a.code}" và "${b.name || b.code}" bị chồng lấn nhau (${Math.round(overlapX * 10) / 10}m × ${Math.round(overlapY * 10) / 10}m).`,
            { floorId, buildingId: a.building_id, entityId: b.id },
          );
        }
      }
      const corrList = corridorsByFloor.get(floorId) ?? [];
      const a = floorSolids[i];
      const aabbA = computeRotatedAABB(a.x, a.y, a.width, a.height, a.rotation_deg ?? 0);
      for (const corr of corrList) {
        const aabbC = computeRotatedAABB(corr.x, corr.y, corr.width, corr.height, corr.rotation_deg ?? 0);
        const overlapX = Math.min(aabbA.maxX, aabbC.maxX) - Math.max(aabbA.minX, aabbC.minX);
        const overlapY = Math.min(aabbA.maxY, aabbC.maxY) - Math.max(aabbA.minY, aabbC.minY);
        if (overlapX > 0.25 && overlapY > 0.25) {
          addIssue(
            'warning',
            'ROOM_OVERLAP',
            `Đối tượng "${a.name || a.code}" đang chắn lên hành lang "${corr.name || 'Hành lang'}" (${Math.round(overlapX * 10) / 10}m × ${Math.round(overlapY * 10) / 10}m).`,
            { floorId, buildingId: a.building_id, entityId: a.id },
          );
        }
      }
    }
  }

  // 3. Validate navigation nodes (bounds & duplicate coords)
  const seenNodeCoord = new Map<string, IndoorNavNode>();
  for (const node of activeNodes) {
    const floor = floorById.get(node.floor_id);
    if (!floor) {
      addIssue('error', 'OUT_OF_FLOOR_BOUNDS', `Điểm định tuyến "${node.label || node.id}" thuộc tầng không tồn tại.`, {
        floorId: node.floor_id,
        buildingId: node.building_id,
        entityId: node.id,
      });
      continue;
    }
    if (!isFiniteNonNeg(node.x) || !isFiniteNonNeg(node.y)) {
      addIssue('error', 'INVALID_COORDINATES', `Điểm định tuyến "${node.label || node.id}" có tọa độ không hợp lệ.`, {
        floorId: floor.id,
        buildingId: floor.building_id,
        entityId: node.id,
      });
    } else if (node.x > floor.width_meters + 0.05 || node.y > floor.height_meters + 0.05) {
      addIssue(
        'error',
        'OUT_OF_FLOOR_BOUNDS',
        `Điểm định tuyến "${node.label || node.id}" nằm ngoài phạm vi tầng ${floor.name}.`,
        { floorId: floor.id, buildingId: floor.building_id, entityId: node.id },
      );
    }

    const coordKey = `${node.floor_id}:${Math.round(node.x * 10)}:${Math.round(node.y * 10)}`;
    const existing = seenNodeCoord.get(coordKey);
    if (existing) {
      addIssue(
        'warning',
        'DUPLICATE_NODE_COORDS',
        `Hai điểm định tuyến "${existing.label || existing.id}" và "${node.label || node.id}" có vị trí trùng nhau trên tầng ${floor.name}.`,
        { floorId: floor.id, buildingId: floor.building_id, entityId: node.id },
      );
    } else {
      seenNodeCoord.set(coordKey, node);
    }
  }

  // 4. Build adjacency & check edges against walls / restricted areas
  const adjAll = new Map<string, Set<string>>();
  const adjOpen = new Map<string, Set<string>>();
  for (const n of activeNodes) {
    adjAll.set(n.id, new Set());
    adjOpen.set(n.id, new Set());
  }

  const wallsByFloor = new Map<string, IndoorMapObject[]>();
  const restrictedByFloor = new Map<string, IndoorMapObject[]>();
  for (const obj of activeObjects) {
    if (obj.object_type === 'wall') {
      const list = wallsByFloor.get(obj.floor_id) ?? [];
      list.push(obj);
      wallsByFloor.set(obj.floor_id, list);
    }
    if (obj.object_type === 'restricted_area' || obj.is_restricted) {
      const list = restrictedByFloor.get(obj.floor_id) ?? [];
      list.push(obj);
      restrictedByFloor.set(obj.floor_id, list);
    }
  }

  const verticalTypes = new Set(['elevator', 'stairs', 'escalator']);

  for (const edge of bundle.edges) {
    const a = nodeById.get(edge.from_node_id);
    const b = nodeById.get(edge.to_node_id);
    if (!a || !b) {
      addIssue('error', 'ORPHAN_NODE', `Đoạn đường "${edge.id}" nối tới điểm định tuyến không tồn tại hoặc đã bị vô hiệu hóa.`, {
        entityId: edge.id,
      });
      continue;
    }

    adjAll.get(a.id)?.add(b.id);
    if (edge.is_bidirectional) adjAll.get(b.id)?.add(a.id);

    if (edge.is_open && !edge.is_restricted) {
      adjOpen.get(a.id)?.add(b.id);
      if (edge.is_bidirectional) adjOpen.get(b.id)?.add(a.id);
    }

    // Check cross-floor edge type validity
    if (a.floor_id !== b.floor_id && !verticalTypes.has(edge.edge_type) && edge.edge_type !== 'bridge' && edge.edge_type !== 'outdoor_link') {
      addIssue(
        'error',
        'UNLINKED_VERTICAL_CONNECTOR',
        `Đoạn đường "${edge.id}" nối hai tầng khác nhau nhưng không phải thang máy, cầu thang, thang cuốn hoặc cầu nối.`,
        { floorId: a.floor_id, buildingId: a.building_id, entityId: edge.id },
      );
    }

    // Same-floor geometric collision check against walls & restricted areas (using rotated AABB)
    if (a.floor_id === b.floor_id && edge.is_open && !edge.is_restricted) {
      const floorWalls = wallsByFloor.get(a.floor_id) ?? [];
      for (const wall of floorWalls) {
        const wb = computeRotatedAABB(wall.x, wall.y, wall.width, wall.height, wall.rotation_deg ?? 0);
        if (segmentIntersectsRectInterior(a.x, a.y, b.x, b.y, wb.minX, wb.minY, wb.maxX - wb.minX, wb.maxY - wb.minY)) {
          addIssue(
            'error',
            'EDGE_CROSSES_WALL',
            `Đoạn đường nối "${a.label || a.id}" → "${b.label || b.id}" đi xuyên qua tường "${wall.name || wall.id}".`,
            { floorId: a.floor_id, buildingId: a.building_id, entityId: edge.id },
          );
          break;
        }
      }

      const floorRestricted = restrictedByFloor.get(a.floor_id) ?? [];
      for (const area of floorRestricted) {
        const ab = computeRotatedAABB(area.x, area.y, area.width, area.height, area.rotation_deg ?? 0);
        if (segmentIntersectsRectInterior(a.x, a.y, b.x, b.y, ab.minX, ab.minY, ab.maxX - ab.minX, ab.maxY - ab.minY)) {
          addIssue(
            'error',
            'EDGE_CROSSES_RESTRICTED_AREA',
            `Đoạn đường nối "${a.label || a.id}" → "${b.label || b.id}" đi xuyên qua khu vực cấm "${area.name || area.id}".`,
            { floorId: a.floor_id, buildingId: a.building_id, entityId: edge.id },
          );
          break;
        }
      }
    }
  }

  // 5. Check orphan nodes
  for (const node of activeNodes) {
    const degree = adjAll.get(node.id)?.size ?? 0;
    if (degree === 0) {
      addIssue('error', 'ORPHAN_NODE', `Điểm định tuyến "${node.label || node.id}" không được kết nối với mạng lưới đường đi.`, {
        floorId: node.floor_id,
        buildingId: node.building_id,
        entityId: node.id,
      });
    }
  }

  // 6. Check vertical connectors (elevator / stairs / escalator) actually connect to another floor
  if (activeFloors.length > 1) {
    for (const node of activeNodes) {
      if (node.node_type === 'elevator' || node.node_type === 'stairs' || node.node_type === 'escalator') {
        const neighbors = adjAll.get(node.id) ?? new Set<string>();
        let connectsOtherFloor = false;
        for (const nbId of neighbors) {
          const nb = nodeById.get(nbId);
          if (nb && nb.floor_id !== node.floor_id) {
            connectsOtherFloor = true;
            break;
          }
        }
        if (!connectsOtherFloor) {
          addIssue(
            'error',
            'UNLINKED_VERTICAL_CONNECTOR',
            `Điểm ${node.node_type === 'elevator' ? 'thang máy' : node.node_type === 'stairs' ? 'cầu thang' : 'thang cuốn'} "${node.label || node.id}" chưa được liên kết với tầng khác.`,
            { floorId: node.floor_id, buildingId: node.building_id, entityId: node.id },
          );
        }
      }
    }
  }

  // 7. BFS reachability from entrances
  const entrances = activeNodes.filter((n) => n.node_type === 'entrance');
  if (entrances.length === 0) {
    addIssue('error', 'NO_ENTRANCE_NODE', 'Sơ đồ chưa có điểm lối vào (entrance) để kiểm tra khả năng tiếp cận.');
  } else {
    const visited = new Set<string>();
    const queue: string[] = [];
    for (const ent of entrances) {
      visited.add(ent.id);
      queue.push(ent.id);
    }
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const next of adjOpen.get(curr) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    // Check disconnected corridor nodes
    for (const node of activeNodes) {
      if ((adjAll.get(node.id)?.size ?? 0) > 0 && !visited.has(node.id)) {
        addIssue(
          'error',
          'DISCONNECTED_CORRIDOR',
          `Điểm "${node.label || node.id}" bị ngắt kết nối, không thể đi tới từ lối vào chính.`,
          { floorId: node.floor_id, buildingId: node.building_id, entityId: node.id },
        );
      }
    }

    // Check every active room / doctor office is reachable from an entrance
    for (const obj of activeObjects) {
      if ((obj.object_type === 'room' || obj.object_type === 'doctor_office') && obj.entry_node_id && nodeById.has(obj.entry_node_id)) {
        if (!visited.has(obj.entry_node_id)) {
          addIssue(
            'error',
            'ROOM_UNREACHABLE_FROM_ENTRANCE',
            `Phòng "${obj.name}" (${obj.code}) không thể tiếp cận từ lối vào do hành lang bị đứt đoạn hoặc bị đóng.`,
            { floorId: obj.floor_id, buildingId: obj.building_id, entityId: obj.id },
          );
        }
      }
    }
  }

  const activeRoomCount = activeObjects.filter((o) => o.object_type === 'room').length;
  addIssue(
    'info',
    'MAP_SUMMARY_INFO',
    `Tổng quan kiểm tra: ${activeBuildings.length} tòa nhà, ${activeFloors.length} tầng, ${activeRoomCount} phòng hoạt động, ${activeNodes.length} điểm định tuyến, ${bundle.edges.length} đoạn đường.`,
  );

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;
  return {
    isValid: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    issues,
  };
}

export interface IndoorMapDiffSummary {
  baseVersionNumber: number;
  targetVersionNumber: number;
  addedObjects: { code: string; name: string; objectType: string }[];
  removedObjects: { code: string; name: string; objectType: string }[];
  modifiedObjects: { code: string; name: string; changes: string[] }[];
  nodeDelta: number;
  edgeDelta: number;
}

/** Compares two indoor map bundles (e.g. published vs draft, or two versions) by object code/name & geometry. */
export function compareIndoorMapBundles(
  base: IndoorMapBundle,
  target: IndoorMapBundle,
): IndoorMapDiffSummary {
  const keyOf = (o: IndoorMapObject) =>
    `${o.floor_id}:${o.object_type}:${(o.code || o.name || o.id).trim().toLowerCase()}`;

  const baseMap = new Map<string, IndoorMapObject>();
  for (const o of base.objects) baseMap.set(keyOf(o), o);

  const targetMap = new Map<string, IndoorMapObject>();
  for (const o of target.objects) targetMap.set(keyOf(o), o);

  const addedObjects: IndoorMapDiffSummary['addedObjects'] = [];
  const removedObjects: IndoorMapDiffSummary['removedObjects'] = [];
  const modifiedObjects: IndoorMapDiffSummary['modifiedObjects'] = [];

  for (const [k, obj] of targetMap) {
    const prev = baseMap.get(k);
    if (!prev) {
      addedObjects.push({ code: obj.code, name: obj.name || obj.code, objectType: obj.object_type });
      continue;
    }
    const changes: string[] = [];
    if (Math.abs(prev.x - obj.x) > 0.05 || Math.abs(prev.y - obj.y) > 0.05) {
      changes.push(`vị trí (${prev.x},${prev.y}) → (${obj.x},${obj.y})`);
    }
    if (Math.abs(prev.width - obj.width) > 0.05 || Math.abs(prev.height - obj.height) > 0.05) {
      changes.push(`kích thước ${prev.width}×${prev.height}m → ${obj.width}×${obj.height}m`);
    }
    if ((prev.rotation_deg ?? 0) !== (obj.rotation_deg ?? 0)) {
      changes.push(`xoay ${prev.rotation_deg ?? 0}° → ${obj.rotation_deg ?? 0}°`);
    }
    if (prev.name !== obj.name) changes.push(`tên "${prev.name}" → "${obj.name}"`);
    if (prev.is_active !== obj.is_active) changes.push(obj.is_active ? 'kích hoạt lại' : 'tạm ngừng');
    if (changes.length > 0) {
      modifiedObjects.push({ code: obj.code, name: obj.name || obj.code, changes });
    }
  }

  for (const [k, obj] of baseMap) {
    if (!targetMap.has(k)) {
      removedObjects.push({ code: obj.code, name: obj.name || obj.code, objectType: obj.object_type });
    }
  }

  return {
    baseVersionNumber: base.version.version_number,
    targetVersionNumber: target.version.version_number,
    addedObjects,
    removedObjects,
    modifiedObjects,
    nodeDelta: target.nodes.length - base.nodes.length,
    edgeDelta: target.edges.length - base.edges.length,
  };
}
