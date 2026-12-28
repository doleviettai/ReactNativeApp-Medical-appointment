/**
 * Pure TypeScript filtering, grouping, sorting, pagination & connectivity helpers
 * for the redesigned Admin Indoor Map, Structure, QR & Pathways Hub (R5: no React/RN/Expo imports).
 */

import type { Branch, LocationQrCode, LocationQrType } from './types';
import type {
  IndoorBuilding,
  IndoorFloor,
  IndoorMapObject,
  IndoorNavEdge,
  IndoorNavEdgeType,
  IndoorNavNode,
  IndoorObjectType,
} from './indoor-types';
import type { BranchRoom } from './indoor-room-catalog';
import { searchText } from '../utils/format';

// ---------------------------------------------------------------------------
// 1. Cascading Filter Model (Branch -> Building -> Floor -> Room)
// ---------------------------------------------------------------------------

export interface CascadingIndoorFilter {
  branchId: string; // '' = all (when allowed)
  buildingId: string; // '' = all
  floorId: string; // '' = all
  roomId: string; // '' = all
}

export const EMPTY_CASCADING_FILTER: CascadingIndoorFilter = {
  branchId: '',
  buildingId: '',
  floorId: '',
  roomId: '',
};

export function changeFilterBranch(
  current: CascadingIndoorFilter,
  branchId: string,
): CascadingIndoorFilter {
  if (current.branchId === branchId) return current;
  return { branchId, buildingId: '', floorId: '', roomId: '' };
}

export function changeFilterBuilding(
  current: CascadingIndoorFilter,
  buildingId: string,
): CascadingIndoorFilter {
  if (current.buildingId === buildingId) return current;
  return { ...current, buildingId, floorId: '', roomId: '' };
}

export function changeFilterFloor(
  current: CascadingIndoorFilter,
  floorId: string,
): CascadingIndoorFilter {
  if (current.floorId === floorId) return current;
  return { ...current, floorId, roomId: '' };
}

export function changeFilterRoom(
  current: CascadingIndoorFilter,
  roomId: string,
): CascadingIndoorFilter {
  return { ...current, roomId };
}

export function buildingsForBranch(
  buildings: readonly IndoorBuilding[],
  branchId: string,
): IndoorBuilding[] {
  return buildings
    .filter((b) => !b.deleted_at && (!branchId || b.branch_id === branchId))
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code, 'vi', { numeric: true }));
}

export function floorsForScope(
  floors: readonly IndoorFloor[],
  buildings: readonly IndoorBuilding[],
  branchId: string,
  buildingId: string,
): IndoorFloor[] {
  const validBuildingIds = new Set(buildingsForBranch(buildings, branchId).map((b) => b.id));
  return floors
    .filter(
      (f) =>
        !f.deleted_at &&
        (!branchId || f.branch_id === branchId) &&
        validBuildingIds.has(f.building_id) &&
        (!buildingId || f.building_id === buildingId),
    )
    .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order);
}

export function roomsForScope(
  objects: readonly IndoorMapObject[],
  branchId: string,
  buildingId: string,
  floorId: string,
): IndoorMapObject[] {
  return objects
    .filter(
      (o) =>
        o.metadata?.catalog_deleted !== true &&
        (!branchId || o.branch_id === branchId) &&
        (!buildingId || o.building_id === buildingId) &&
        (!floorId || o.floor_id === floorId),
    )
    .sort((a, b) => a.code.localeCompare(b.code, 'vi', { numeric: true }));
}

// ---------------------------------------------------------------------------
// 2. QR Filtering, Grouping & Pagination
// ---------------------------------------------------------------------------

export type QrGroupBy = 'none' | 'branch' | 'building' | 'floor' | 'room' | 'type';

export interface QrFilterCriteria extends CascadingIndoorFilter {
  qrType: LocationQrType | 'all';
  status: LocationQrCode['status'] | 'all';
  version: string; // 'all' or numeric string e.g. '1', '2'
  query: string;
}

export const DEFAULT_QR_FILTER: QrFilterCriteria = {
  branchId: '',
  buildingId: '',
  floorId: '',
  roomId: '',
  qrType: 'all',
  status: 'all',
  version: 'all',
  query: '',
};

export interface QrLookupContext {
  branches: readonly Branch[];
  buildings: readonly IndoorBuilding[];
  floors: readonly IndoorFloor[];
  objects: readonly IndoorMapObject[];
  nodes: readonly IndoorNavNode[];
}

export function filterLocationQrs(
  qrs: readonly LocationQrCode[],
  criteria: QrFilterCriteria,
  ctx: QrLookupContext,
): LocationQrCode[] {
  const q = searchText(criteria.query);
  const branchById = new Map(ctx.branches.map((b) => [b.id, b]));
  const buildingById = new Map(ctx.buildings.map((b) => [b.id, b]));
  const floorById = new Map(ctx.floors.map((f) => [f.id, f]));
  const objById = new Map(ctx.objects.map((o) => [o.id, o]));

  return qrs.filter((qr) => {
    if (qr.deleted_at) return false;
    if (criteria.branchId && qr.branch_id !== criteria.branchId) return false;
    if (criteria.buildingId && qr.building_id !== criteria.buildingId) return false;
    if (criteria.floorId && qr.floor_id !== criteria.floorId) return false;
    if (criteria.roomId) {
      const targetObj = objById.get(criteria.roomId);
      const matchesById = qr.room_object_id === criteria.roomId;
      const matchesByCode =
        targetObj && qr.room_code
          ? qr.room_code.trim().toLowerCase() === targetObj.code.trim().toLowerCase()
          : false;
      if (!matchesById && !matchesByCode) return false;
    }
    if (criteria.qrType !== 'all' && qr.qr_type !== criteria.qrType) return false;
    if (criteria.status !== 'all' && qr.status !== criteria.status) return false;
    if (criteria.version !== 'all' && String(qr.version) !== criteria.version) return false;

    if (q) {
      const bName = branchById.get(qr.branch_id)?.name ?? '';
      const bldName = qr.building_id ? buildingById.get(qr.building_id)?.name ?? '' : '';
      const flName = qr.floor_id ? floorById.get(qr.floor_id)?.name ?? '' : '';
      const rmObj = qr.room_object_id ? objById.get(qr.room_object_id) : undefined;
      const haystack = searchText(
        [
          qr.label,
          qr.token,
          qr.room_code,
          qr.location_hint,
          bName,
          bldName,
          flName,
          rmObj?.code ?? '',
          rmObj?.name ?? '',
          `v${qr.version}`,
        ].join(' '),
      );
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export interface QrGroupSection {
  key: string;
  title: string;
  subtitle?: string;
  items: LocationQrCode[];
}

export function groupLocationQrs(
  qrs: readonly LocationQrCode[],
  groupBy: QrGroupBy,
  ctx: QrLookupContext,
  typeLabels: Record<LocationQrType, string>,
): QrGroupSection[] {
  if (groupBy === 'none') {
    return [{ key: 'all', title: 'Tất cả mã QR', items: [...qrs] }];
  }

  const branchById = new Map(ctx.branches.map((b) => [b.id, b]));
  const buildingById = new Map(ctx.buildings.map((b) => [b.id, b]));
  const floorById = new Map(ctx.floors.map((f) => [f.id, f]));
  const objById = new Map(ctx.objects.map((o) => [o.id, o]));

  const map = new Map<string, QrGroupSection>();

  for (const qr of qrs) {
    let key = 'other';
    let title = 'Chưa phân nhóm';
    let subtitle: string | undefined;

    if (groupBy === 'branch') {
      const br = branchById.get(qr.branch_id);
      key = qr.branch_id || 'no-branch';
      title = br ? br.name : 'Chi nhánh khác';
      subtitle = br?.code || undefined;
    } else if (groupBy === 'building') {
      const bld = qr.building_id ? buildingById.get(qr.building_id) : undefined;
      key = qr.building_id || 'branch-wide';
      title = bld ? `${bld.code} · ${bld.name}` : 'Toàn chi nhánh (chưa gắn tòa)';
      subtitle = bld?.zone_name || undefined;
    } else if (groupBy === 'floor') {
      const bld = qr.building_id ? buildingById.get(qr.building_id) : undefined;
      const fl = qr.floor_id ? floorById.get(qr.floor_id) : undefined;
      key = qr.floor_id || (qr.building_id ? `bld-${qr.building_id}-none` : 'no-floor');
      title = fl ? fl.name : bld ? `${bld.name} · Toàn tòa` : 'Toàn chi nhánh';
      subtitle = bld ? `${bld.code} · ${bld.name}` : undefined;
    } else if (groupBy === 'room') {
      const obj = qr.room_object_id ? objById.get(qr.room_object_id) : undefined;
      key = qr.room_object_id || qr.room_code || 'general-area';
      title = obj
        ? `${obj.code ? `${obj.code} · ` : ''}${obj.name}`
        : qr.room_code
          ? `Phòng ${qr.room_code}`
          : 'Khu vực chung / Điểm định vị';
      const fl = qr.floor_id ? floorById.get(qr.floor_id) : undefined;
      subtitle = fl?.name;
    } else if (groupBy === 'type') {
      key = qr.qr_type;
      title = typeLabels[qr.qr_type] ?? qr.qr_type;
    }

    const existing = map.get(key);
    if (existing) {
      existing.items.push(qr);
    } else {
      map.set(key, { key, title, subtitle, items: [qr] });
    }
  }

  return [...map.values()].sort((a, b) => a.title.localeCompare(b.title, 'vi', { numeric: true }));
}

export function extractQrVersions(qrs: readonly LocationQrCode[]): number[] {
  const set = new Set<number>();
  for (const q of qrs) {
    if (!q.deleted_at) set.add(q.version);
  }
  return [...set].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// 3. Pathways & Routes Filtering & Connectivity Diagnostics
// ---------------------------------------------------------------------------

export type PathwayCategory = 'all' | 'walkway' | 'stairs' | 'elevator' | 'wheelchair' | 'connector';

export interface PathwayFilterCriteria {
  buildingId: string;
  floorId: string;
  edgeType: IndoorNavEdgeType | 'all';
  category: PathwayCategory;
  status: 'all' | 'open' | 'closed';
  fromNodeId: string;
  toNodeId: string;
  query: string;
}

export const DEFAULT_PATHWAY_FILTER: PathwayFilterCriteria = {
  buildingId: '',
  floorId: '',
  edgeType: 'all',
  category: 'all',
  status: 'all',
  fromNodeId: '',
  toNodeId: '',
  query: '',
};

export function filterPathways(
  edges: readonly IndoorNavEdge[],
  nodes: readonly IndoorNavNode[],
  buildings: readonly IndoorBuilding[],
  floors: readonly IndoorFloor[],
  criteria: PathwayFilterCriteria,
): IndoorNavEdge[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const bldById = new Map(buildings.map((b) => [b.id, b]));
  const flById = new Map(floors.map((f) => [f.id, f]));
  const q = searchText(criteria.query);

  return edges.filter((edge) => {
    const from = nodeById.get(edge.from_node_id);
    const to = nodeById.get(edge.to_node_id);

    if (criteria.buildingId) {
      const matchBld = from?.building_id === criteria.buildingId || to?.building_id === criteria.buildingId;
      if (!matchBld) return false;
    }
    if (criteria.floorId) {
      const matchFl = from?.floor_id === criteria.floorId || to?.floor_id === criteria.floorId;
      if (!matchFl) return false;
    }
    if (criteria.edgeType !== 'all' && edge.edge_type !== criteria.edgeType) return false;

    if (criteria.category === 'walkway') {
      if (edge.edge_type !== 'corridor' && edge.edge_type !== 'doorway' && edge.edge_type !== 'outdoor_link') return false;
    } else if (criteria.category === 'stairs') {
      if (edge.edge_type !== 'stairs') return false;
    } else if (criteria.category === 'elevator') {
      if (edge.edge_type !== 'elevator' && edge.edge_type !== 'escalator') return false;
    } else if (criteria.category === 'wheelchair') {
      if (!edge.wheelchair_accessible) return false;
    } else if (criteria.category === 'connector') {
      if (from && to && from.floor_id === to.floor_id && edge.edge_type !== 'bridge') return false;
    }

    if (criteria.status === 'open' && !edge.is_open) return false;
    if (criteria.status === 'closed' && edge.is_open) return false;

    if (criteria.fromNodeId && edge.from_node_id !== criteria.fromNodeId && edge.to_node_id !== criteria.fromNodeId) {
      return false;
    }
    if (criteria.toNodeId && edge.to_node_id !== criteria.toNodeId && edge.from_node_id !== criteria.toNodeId) {
      return false;
    }

    if (q) {
      const haystack = searchText(
        [
          from?.label ?? edge.from_node_id,
          to?.label ?? edge.to_node_id,
          from ? bldById.get(from.building_id)?.name ?? '' : '',
          from ? flById.get(from.floor_id)?.name ?? '' : '',
          to ? flById.get(to.floor_id)?.name ?? '' : '',
          edge.edge_type,
          edge.closed_reason,
        ].join(' '),
      );
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export interface InterFloorLinkSummary {
  totalVerticalEdges: number;
  elevatorEdges: number;
  stairsEdges: number;
  wheelchairVerticalEdges: number;
  closedVerticalEdges: number;
  isolatedFloorIds: string[];
}

export function analyzeInterFloorConnectivity(
  floors: readonly IndoorFloor[],
  nodes: readonly IndoorNavNode[],
  edges: readonly IndoorNavEdge[],
): InterFloorLinkSummary {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const activeFloors = floors.filter((f) => !f.deleted_at && f.is_active);
  const connectedFloors = new Set<string>();

  let totalVerticalEdges = 0;
  let elevatorEdges = 0;
  let stairsEdges = 0;
  let wheelchairVerticalEdges = 0;
  let closedVerticalEdges = 0;

  for (const edge of edges) {
    const a = nodeById.get(edge.from_node_id);
    const b = nodeById.get(edge.to_node_id);
    if (!a || !b) continue;
    if (a.floor_id !== b.floor_id) {
      totalVerticalEdges += 1;
      if (edge.edge_type === 'elevator') elevatorEdges += 1;
      if (edge.edge_type === 'stairs') stairsEdges += 1;
      if (edge.wheelchair_accessible) wheelchairVerticalEdges += 1;
      if (!edge.is_open) {
        closedVerticalEdges += 1;
      } else {
        connectedFloors.add(a.floor_id);
        connectedFloors.add(b.floor_id);
      }
    }
  }

  const isolatedFloorIds =
    activeFloors.length <= 1
      ? []
      : activeFloors.filter((f) => !connectedFloors.has(f.id)).map((f) => f.id);

  return {
    totalVerticalEdges,
    elevatorEdges,
    stairsEdges,
    wheelchairVerticalEdges,
    closedVerticalEdges,
    isolatedFloorIds,
  };
}

// ---------------------------------------------------------------------------
// 4. Room Sorting, Filtering & Pagination
// ---------------------------------------------------------------------------

export type RoomSortField = 'code' | 'name' | 'type' | 'floor';
export type SortDirection = 'asc' | 'desc';

export function filterAndSortRooms(
  rooms: readonly BranchRoom[],
  opts: {
    buildingId: string;
    floorId: string;
    objectType: IndoorObjectType | 'all';
    status: 'all' | 'active' | 'inactive';
    query: string;
    sortBy: RoomSortField;
    sortDir: SortDirection;
  },
  floors: readonly IndoorFloor[],
): BranchRoom[] {
  const q = searchText(opts.query);
  const floorOrder = new Map(floors.map((f) => [f.id, f.floor_number]));

  const filtered = rooms.filter((r) => {
    if (opts.buildingId && r.building_id !== opts.buildingId) return false;
    if (opts.floorId && r.floor_id !== opts.floorId) return false;
    if (opts.objectType !== 'all' && r.object_type !== opts.objectType) return false;
    if (opts.status === 'active' && !r.is_active) return false;
    if (opts.status === 'inactive' && r.is_active) return false;
    if (q) {
      const hay = searchText(`${r.code} ${r.name} ${r.department} ${r.object_type}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const mult = opts.sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    if (opts.sortBy === 'code') return mult * a.code.localeCompare(b.code, 'vi', { numeric: true });
    if (opts.sortBy === 'name') return mult * a.name.localeCompare(b.name, 'vi', { numeric: true });
    if (opts.sortBy === 'type') return mult * a.object_type.localeCompare(b.object_type);
    const fa = floorOrder.get(a.floor_id) ?? 0;
    const fb = floorOrder.get(b.floor_id) ?? 0;
    return mult * (fa - fb || a.code.localeCompare(b.code, 'vi', { numeric: true }));
  });
}

// ---------------------------------------------------------------------------
// 5. Generic Pagination Helper
// ---------------------------------------------------------------------------

export interface PaginatedSlice<T> {
  items: T[];
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
}

export function paginateList<T>(items: readonly T[], page: number, pageSize: number): PaginatedSlice<T> {
  const safeSize = Math.max(1, pageSize);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * safeSize;
  const slice = items.slice(start, start + safeSize);
  return {
    items: slice,
    page: safePage,
    totalPages,
    totalItems,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: start + slice.length,
  };
}
