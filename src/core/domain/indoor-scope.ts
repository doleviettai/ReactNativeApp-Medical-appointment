import type { IndoorBuilding, IndoorFloor, IndoorMapObject, IndoorNavEdge, IndoorNavNode } from './indoor-types';

export interface IndoorScope { zone: string; buildingId: string; floorId: string }
export const ALL_INDOOR_SCOPE: IndoorScope = { zone: '', buildingId: '', floorId: '' };

export function matchesIndoorScope(location: { building_id: string | null; floor_id: string | null }, scope: IndoorScope, buildings: readonly IndoorBuilding[]): boolean {
  return (!scope.zone || buildings.some((b) => b.id === location.building_id && b.zone_name === scope.zone)) &&
    (!scope.buildingId || location.building_id === scope.buildingId) && (!scope.floorId || location.floor_id === scope.floorId);
}

/** Include bridges/vertical links when either endpoint belongs to the selected area. */
export function scopedIndoorEdges(edges: readonly IndoorNavEdge[], nodes: readonly IndoorNavNode[], buildings: readonly IndoorBuilding[], scope: IndoorScope): IndoorNavEdge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return edges.filter((edge) => [byId.get(edge.from_node_id), byId.get(edge.to_node_id)].some((node) => node && matchesIndoorScope(node, scope, buildings)));
}

export function floorInBuilding(floors: readonly IndoorFloor[], buildingId: string, preferred?: string | null): IndoorFloor | null {
  return floors.find((f) => f.building_id === buildingId && f.id === preferred) ?? floors.find((f) => f.building_id === buildingId) ?? null;
}

/** Suggest an unoccupied rectangle; the operator verifies its real position in the editor. */
export function suggestRoomPlacement(floor: IndoorFloor, objects: readonly IndoorMapObject[], width = 4, height = 4): { x: number; y: number; width: number; height: number } | null {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0) || width > floor.width_meters || height > floor.height_meters) return null;
  const occupied = objects.filter((o) => o.floor_id === floor.id && o.is_active && o.metadata?.catalog_deleted !== true);
  const xs = [...new Set([0, ...occupied.map((o) => o.x + o.width + 0.5)])].sort((a,b) => a-b);
  const ys = [...new Set([0, ...occupied.map((o) => o.y + o.height + 0.5)])].sort((a,b) => a-b);
  for (const y of ys) for (const x of xs) {
    if (x + width > floor.width_meters || y + height > floor.height_meters) continue;
    if (!occupied.some((o) => x < o.x + o.width && x + width > o.x && y < o.y + o.height && y + height > o.y)) return { x, y, width, height };
  }
  return null;
}
