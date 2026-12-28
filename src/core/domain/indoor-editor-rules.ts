import type { IndoorMapBundle, IndoorMapObject } from './indoor-types';
import { AppError } from '../errors';

/** Drafts may have incomplete routing; stored IDs, geometry and links must stay coherent. */
export function assertIndoorDraftStructure(bundle: IndoorMapBundle): void {
  const { objects, nodes, edges } = bundle;
  if (objects.length + nodes.length + edges.length > 5000) throw new AppError('VALIDATION');
  for (const rows of [objects, nodes, edges]) {
    if (rows.some((row) => !row.id.trim()) || new Set(rows.map((row) => row.id)).size !== rows.length) throw new AppError('VALIDATION');
  }
  const floors = new Map(bundle.floors.map((f) => [f.id, f]));
  const objectIds = new Set(objects.map((o) => o.id));
  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const item of [...objects, ...nodes]) {
    const floor = floors.get(item.floor_id);
    if (!floor || floor.building_id !== item.building_id || floor.branch_id !== bundle.branchId ||
        !Number.isFinite(item.x) || !Number.isFinite(item.y) || item.x < 0 || item.y < 0 ||
        item.x > floor.width_meters || item.y > floor.height_meters) throw new AppError('VALIDATION');
  }
  for (const obj of objects) {
    const floor = floors.get(obj.floor_id)!;
    if (!Number.isFinite(obj.width) || !Number.isFinite(obj.height) || obj.width <= 0 || obj.height <= 0 ||
        obj.x + obj.width > floor.width_meters + 0.05 || obj.y + obj.height > floor.height_meters + 0.05 ||
        !Number.isFinite(obj.rotation_deg ?? 0) || (obj.entry_node_id && !nodeIds.has(obj.entry_node_id))) throw new AppError('VALIDATION');
  }
  if (nodes.some((n) => n.room_id && !objectIds.has(n.room_id))) throw new AppError('VALIDATION');
  if (edges.some((e) => !nodeIds.has(e.from_node_id) || !nodeIds.has(e.to_node_id) || e.from_node_id === e.to_node_id ||
      !Number.isFinite(e.distance_meters) || e.distance_meters <= 0)) throw new AppError('VALIDATION');
}

/** Move the doorway with its room so the displayed position and routing graph agree. */
export function updateIndoorObjectGeometry(bundle: IndoorMapBundle, objectId: string, patch: Partial<IndoorMapObject>): IndoorMapBundle {
  const before = bundle.objects.find((o) => o.id === objectId);
  if (!before) throw new AppError('NOT_FOUND');
  const after = { ...before, ...patch };
  const dx = after.x - before.x, dy = after.y - before.y;
  const floor = bundle.floors.find((f) => f.id === before.floor_id);
  const nodes = bundle.nodes.map((n) => {
    if ((!dx && !dy) || (n.id !== before.entry_node_id && n.room_id !== objectId)) return n;
    return { ...n, x: Math.max(0, Math.min(floor?.width_meters ?? Infinity, Math.round((n.x + dx) * 100) / 100)),
      y: Math.max(0, Math.min(floor?.height_meters ?? Infinity, Math.round((n.y + dy) * 100) / 100)) };
  });
  const movedIds = new Set(nodes.filter((n, i) => n !== bundle.nodes[i]).map((n) => n.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = bundle.edges.map((e) => {
    if (!movedIds.has(e.from_node_id) && !movedIds.has(e.to_node_id)) return e;
    const a = byId.get(e.from_node_id), b = byId.get(e.to_node_id);
    if (!a || !b || a.floor_id !== b.floor_id) return e;
    return { ...e, distance_meters: Math.max(0.1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100) / 100) };
  });
  return { ...bundle, objects: bundle.objects.map((o) => o.id === objectId ? after : o), nodes, edges };
}

/** Remove an object's own anchors and paths while keeping nodes shared by another object. */
export function removeIndoorObject(bundle: IndoorMapBundle, objectId: string): IndoorMapBundle {
  const target = bundle.objects.find((o) => o.id === objectId);
  if (!target) throw new AppError('NOT_FOUND');
  const objects = bundle.objects.filter((o) => o.id !== objectId);
  const shared = new Set(objects.map((o) => o.entry_node_id).filter(Boolean));
  const removed = new Set(bundle.nodes.filter((n) => !shared.has(n.id) && (n.room_id === objectId || n.id === target.entry_node_id)).map((n) => n.id));
  return { ...bundle, objects,
    nodes: bundle.nodes.filter((n) => !removed.has(n.id)).map((n) => n.room_id === objectId ? { ...n, room_id: null } : n),
    edges: bundle.edges.filter((e) => !removed.has(e.from_node_id) && !removed.has(e.to_node_id)),
    qrLocations: bundle.qrLocations.filter((q) => !removed.has(q.node_id)),
  };
}
