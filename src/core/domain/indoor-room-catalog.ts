import type { IndoorMapObject, IndoorMapVersion, IndoorNavNode } from './indoor-types';

export const BRANCH_ROOM_TYPES = ['room', 'doctor_office', 'lab', 'ultrasound', 'xray', 'reception', 'payment', 'pharmacy'] as const;
export const isBranchRoom = (room: IndoorMapObject) => (BRANCH_ROOM_TYPES as readonly string[]).includes(room.object_type);
export const physicalRoomKey = (room: IndoorMapObject): string =>
  typeof room.metadata?.physical_object_key === 'string' ? room.metadata.physical_object_key :
    [room.branch_id, room.floor_id, room.code.trim().toLowerCase()].join(':');

export function samePhysicalRoom(a: IndoorMapObject, b: IndoorMapObject): boolean {
  return a.branch_id === b.branch_id && a.building_id === b.building_id && a.floor_id === b.floor_id &&
    (a.id === b.id || physicalRoomKey(a) === physicalRoomKey(b) || a.code.trim().toLowerCase() === b.code.trim().toLowerCase());
}

export interface BranchRoom extends IndoorMapObject { version_count: number }

/** Prefer the official room's metadata; retain rooms that currently exist only in drafts. */
export function branchRoomCatalog(objects: IndoorMapObject[], versions: IndoorMapVersion[]): BranchRoom[] {
  const ordered = [...objects].filter(isBranchRoom).sort((a, b) => {
    const va = versions.find((v) => v.id === a.map_version_id), vb = versions.find((v) => v.id === b.map_version_id);
    return Number(vb?.status === 'published') - Number(va?.status === 'published') || (vb?.updated_at ?? '').localeCompare(va?.updated_at ?? '');
  });
  const rooms: BranchRoom[] = [];
  for (const object of ordered) {
    const found = rooms.find((room) => samePhysicalRoom(room, object));
    if (found) found.version_count++;
    else rooms.push({ ...object, version_count: 1 });
  }
  return rooms.filter((r) => r.metadata?.catalog_deleted !== true).sort((a, b) => a.code.localeCompare(b.code, 'vi', { numeric: true }));
}

/** Version geometry is independent; a physical doorway can be rebound by its stable anchor. */
export function matchingRoomEntry(source: IndoorMapObject, nodes: IndoorNavNode[], versionId: string): string | null {
  const original = nodes.find((n) => n.id === source.entry_node_id && n.map_version_id === source.map_version_id);
  if (!original) return null;
  const matches = nodes.filter((n) => n.map_version_id === versionId && n.branch_id === source.branch_id &&
    n.building_id === source.building_id && n.floor_id === source.floor_id && n.is_active &&
    (n.id === original.id || (n.anchor_key ?? n.id) === (original.anchor_key ?? original.id)));
  return matches.length === 1 ? matches[0].id : null;
}
