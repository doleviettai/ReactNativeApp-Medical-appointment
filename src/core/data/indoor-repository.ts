/**
 * Hospital Indoor Navigation Repository (R5: pure TS, no React/RN/Expo imports).
 *
 * Enforces strict RBAC (`requireAdmin` on all mutations), branch isolation,
 * Draft/Published/Archived map versioning, pre-publish validation, QR verification,
 * real-time sync persistence hook, and patient/doctor read APIs.
 */
import {
  buildIndoorQrCode,
  computeIndoorRoute,
  verifyIndoorQrFormat,
} from '../domain/indoor-routing';
import {
  AMENITY_OBJECT_TYPES,
  type IndoorBuilding,
  type IndoorFloor,
  type IndoorMapBundle,
  type IndoorMapChangeAction,
  type IndoorMapChangeHistory,
  type IndoorMapObject,
  type IndoorMapVersion,
  type IndoorNavEdge,
  type IndoorNavNode,
  type IndoorObjectType,
  type IndoorPositioningAdapter,
  type IndoorQrLocation,
  type IndoorRoomSearchResult,
  type IndoorRouteCriteria,
  type IndoorRouteResult,
  type IndoorValidationReport,
  type ResolvedIndoorPosition,
} from '../domain/indoor-types';
import { validateIndoorMapBundle } from '../domain/indoor-validation';
import { AppError } from '../errors';
import type { IndoorDbSlice } from './indoor-seed';
import { db, delay, emitChange, nowIso, requireAdmin, uid, writeAuditLog } from './store';

export interface IndoorSyncSnapshot {
  indoor: IndoorDbSlice;
  syncedAt: string;
}

type IndoorPersistListener = (snapshot: IndoorSyncSnapshot) => void | Promise<void>;
let persistListener: IndoorPersistListener | null = null;

export function registerIndoorPersistListener(listener: IndoorPersistListener | null): void {
  persistListener = listener;
}

export function getIndoorSyncSnapshot(): IndoorSyncSnapshot {
  return {
    indoor: {
      buildings: db.indoor.buildings.map((x) => ({ ...x })),
      floors: db.indoor.floors.map((x) => ({ ...x })),
      mapVersions: db.indoor.mapVersions.map((x) => ({ ...x })),
      objects: db.indoor.objects.map((x) => ({ ...x, doctor_ids: [...x.doctor_ids], service_tags: [...x.service_tags] })),
      nodes: db.indoor.nodes.map((x) => ({ ...x })),
      edges: db.indoor.edges.map((x) => ({ ...x })),
      qrLocations: db.indoor.qrLocations.map((x) => ({ ...x })),
      changeHistory: db.indoor.changeHistory.map((x) => ({ ...x })),
    },
    syncedAt: nowIso(),
  };
}

export function applySyncedIndoorSnapshot(snapshot: Partial<IndoorSyncSnapshot>): boolean {
  if (!snapshot.indoor || !Array.isArray(snapshot.indoor.mapVersions)) return false;
  // Only apply if incoming snapshot has at least as many or newer updates
  const currentMax = db.indoor.mapVersions.reduce((acc, v) => (v.updated_at > acc ? v.updated_at : acc), '');
  const incomingMax = snapshot.indoor.mapVersions.reduce((acc, v) => (v.updated_at > acc ? v.updated_at : acc), '');
  if (incomingMax && currentMax && incomingMax < currentMax) {
    return false;
  }
  db.indoor = {
    buildings: snapshot.indoor.buildings.map((x) => ({ ...x })),
    floors: snapshot.indoor.floors.map((x) => ({ ...x })),
    mapVersions: snapshot.indoor.mapVersions.map((x) => ({ ...x })),
    objects: snapshot.indoor.objects.map((x) => ({
      ...x,
      doctor_ids: Array.isArray(x.doctor_ids) ? [...x.doctor_ids] : [],
      service_tags: Array.isArray(x.service_tags) ? [...x.service_tags] : [],
    })),
    nodes: snapshot.indoor.nodes.map((x) => ({ ...x })),
    edges: snapshot.indoor.edges.map((x) => ({ ...x })),
    qrLocations: snapshot.indoor.qrLocations.map((x) => ({ ...x })),
    changeHistory: (snapshot.indoor.changeHistory ?? []).map((x) => ({ ...x })),
  };
  emitChange();
  return true;
}

async function persistAndEmit() {
  emitChange();
  if (persistListener) {
    await persistListener(getIndoorSyncSnapshot());
  }
}

function recordHistory(
  branchId: string,
  mapVersionId: string | null,
  action: IndoorMapChangeAction,
  actorId: string,
  actorName: string,
  summary: string,
) {
  db.indoor.changeHistory.unshift({
    id: 'ich-' + uid(),
    branch_id: branchId,
    map_version_id: mapVersionId,
    action,
    actor_id: actorId,
    actor_name: actorName,
    summary,
    created_at: nowIso(),
  });
}

function assembleBundle(branchId: string, version: IndoorMapVersion): IndoorMapBundle {
  return {
    branchId,
    version: { ...version },
    buildings: db.indoor.buildings
      .filter((b) => b.branch_id === branchId && b.is_active)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((b) => ({ ...b })),
    floors: db.indoor.floors
      .filter((f) => f.branch_id === branchId && f.is_active)
      .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order)
      .map((f) => ({ ...f })),
    objects: db.indoor.objects
      .filter((o) => o.map_version_id === version.id && o.branch_id === branchId)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((o) => ({ ...o, doctor_ids: [...o.doctor_ids], service_tags: [...o.service_tags] })),
    nodes: db.indoor.nodes
      .filter((n) => n.map_version_id === version.id && n.branch_id === branchId)
      .map((n) => ({ ...n })),
    edges: db.indoor.edges
      .filter((e) => e.map_version_id === version.id && e.branch_id === branchId)
      .map((e) => ({ ...e })),
    qrLocations: db.indoor.qrLocations
      .filter((q) => q.map_version_id === version.id && q.branch_id === branchId)
      .map((q) => ({ ...q })),
  };
}

// ============================================================================
// PUBLIC / PATIENT / DOCTOR READ APIS (strictly published versions only!)
// ============================================================================

/** Returns the currently published indoor map bundle for a branch (never exposes drafts). */
export async function getPublishedIndoorMap(branchId: string): Promise<IndoorMapBundle | null> {
  await delay(40);
  const published = db.indoor.mapVersions
    .filter((v) => v.branch_id === branchId && v.status === 'published')
    .sort((a, b) => b.version_number - a.version_number)[0];
  if (!published) return null;
  return assembleBundle(branchId, published);
}

/** Searches rooms & facilities in the published indoor map of a branch. */
export async function searchIndoorRooms(
  branchId: string,
  options: {
    query?: string;
    buildingId?: string;
    floorId?: string;
    objectType?: IndoorObjectType | 'all';
    amenitiesOnly?: boolean;
  } = {},
): Promise<IndoorRoomSearchResult[]> {
  await delay(40);
  const bundle = await getPublishedIndoorMap(branchId);
  if (!bundle) return [];

  const q = (options.query ?? '').trim().toLowerCase();
  const buildingById = new Map(bundle.buildings.map((b) => [b.id, b]));
  const floorById = new Map(bundle.floors.map((f) => [f.id, f]));
  const doctorById = new Map(db.doctors.map((d) => [d.id, d]));
  const profileById = new Map(db.profiles.map((p) => [p.id, p]));
  const specialtyById = new Map(db.specialties.map((s) => [s.id, s]));

  const results: IndoorRoomSearchResult[] = [];

  for (const obj of bundle.objects) {
    if (!obj.is_active || !obj.is_visible) continue;
    if (obj.object_type === 'wall' || obj.object_type === 'corridor' || obj.object_type === 'restricted_area') continue;
    if (!obj.entry_node_id) continue;
    if (options.buildingId && obj.building_id !== options.buildingId) continue;
    if (options.floorId && obj.floor_id !== options.floorId) continue;
    if (options.objectType && options.objectType !== 'all' && obj.object_type !== options.objectType) continue;
    if (options.amenitiesOnly && !AMENITY_OBJECT_TYPES.has(obj.object_type)) continue;

    const building = buildingById.get(obj.building_id);
    const floor = floorById.get(obj.floor_id);
    if (!building || !floor) continue;

    const matchedDoctors = obj.doctor_ids
      .map((docId) => {
        const doc = doctorById.get(docId);
        if (!doc) return null;
        const prof = profileById.get(doc.profile_id);
        const spec = specialtyById.get(doc.specialty_id);
        return {
          id: doc.id,
          name: prof?.full_name ?? '',
          specialtyName: spec?.name ?? '',
        };
      })
      .filter((x): x is { id: string; name: string; specialtyName: string } => x !== null);

    let score = 1;
    if (q) {
      const codeLower = obj.code.toLowerCase();
      const nameLower = obj.name.toLowerCase();
      const deptLower = obj.department.toLowerCase();
      const descLower = obj.description.toLowerCase();
      const tagsLower = obj.service_tags.join(' ').toLowerCase();
      const docText = matchedDoctors.map((d) => `${d.name} ${d.specialtyName}`).join(' ').toLowerCase();
      const locText = `${building.name} ${floor.name}`.toLowerCase();

      if (codeLower === q) score = 100;
      else if (codeLower.includes(q)) score = 80;
      else if (nameLower.includes(q)) score = 70;
      else if (deptLower.includes(q)) score = 60;
      else if (docText.includes(q)) score = 55;
      else if (tagsLower.includes(q)) score = 45;
      else if (locText.includes(q) || descLower.includes(q)) score = 25;
      else continue;
    }

    results.push({
      room: obj,
      building,
      floor,
      branchId,
      mapVersionId: bundle.version.id,
      matchedDoctors,
      score,
    });
  }

  return results.sort((a, b) => b.score - a.score || a.room.code.localeCompare(b.room.code));
}

export interface AppointmentIndoorTarget {
  appointmentId: string;
  branchId: string;
  doctorId: string;
  doctorName: string;
  specialtyName: string;
  doctorRoomCode: string;
  room: IndoorMapObject | null;
  building: IndoorBuilding | null;
  floor: IndoorFloor | null;
  mapVersionNumber: number | null;
  roomChangedNotice: string | null;
}

/**
 * Resolves the latest published indoor room for an appointment (by doctor_id first, then room code).
 * Detects if the room moved to a different code/floor than the doctor's legacy text field.
 */
export async function getAppointmentIndoorTarget(appointmentId: string): Promise<AppointmentIndoorTarget | null> {
  await delay(40);
  const appt = db.appointments.find((a) => a.id === appointmentId);
  if (!appt) return null;
  const doc = db.doctors.find((d) => d.id === appt.doctor_id);
  if (!doc) return null;
  const prof = db.profiles.find((p) => p.id === doc.profile_id);
  const spec = db.specialties.find((s) => s.id === doc.specialty_id);
  const branchId = appt.branch_id ?? doc.branch_id ?? 'b1';

  const bundle = await getPublishedIndoorMap(branchId);
  if (!bundle) {
    return {
      appointmentId,
      branchId,
      doctorId: doc.id,
      doctorName: prof?.full_name ?? '',
      specialtyName: spec?.name ?? '',
      doctorRoomCode: doc.room,
      room: null,
      building: null,
      floor: null,
      mapVersionNumber: null,
      roomChangedNotice: null,
    };
  }

  // Prefer active room assigned to doctor_id, fallback to matching room code
  const roomByDoctor = bundle.objects.find(
    (o) => o.is_active && o.object_type === 'room' && o.doctor_ids.includes(doc.id),
  );
  const roomByCode = bundle.objects.find(
    (o) =>
      o.is_active &&
      o.object_type === 'room' &&
      doc.room.trim() !== '' &&
      o.code.trim().toLowerCase() === doc.room.trim().toLowerCase(),
  );
  const room = roomByDoctor ?? roomByCode ?? null;
  const building = room ? bundle.buildings.find((b) => b.id === room.building_id) ?? null : null;
  const floor = room ? bundle.floors.find((f) => f.id === room.floor_id) ?? null : null;

  let roomChangedNotice: string | null = null;
  if (room && doc.room.trim() && room.code.trim().toLowerCase() !== doc.room.trim().toLowerCase()) {
    roomChangedNotice = `Phòng khám đã được cập nhật từ ${doc.room} sang ${room.code} (${floor?.name ?? ''}, ${building?.name ?? ''}).`;
  }

  return {
    appointmentId,
    branchId,
    doctorId: doc.id,
    doctorName: prof?.full_name ?? '',
    specialtyName: spec?.name ?? '',
    doctorRoomCode: doc.room,
    room,
    building,
    floor,
    mapVersionNumber: bundle.version.version_number,
    roomChangedNotice,
  };
}

/** Resolves a doctor's assigned work room on the latest published indoor map. */
export async function getDoctorIndoorWorkspace(userId: string): Promise<{
  branchId: string;
  doctorId: string;
  doctorRoomCode: string;
  bundle: IndoorMapBundle | null;
  assignedRoom: IndoorMapObject | null;
  building: IndoorBuilding | null;
  floor: IndoorFloor | null;
  roomChangedNotice: string | null;
} | null> {
  await delay(40);
  const doc = db.doctors.find((d) => d.profile_id === userId || d.id === userId);
  if (!doc) return null;
  const branchId = doc.branch_id ?? 'b1';
  const bundle = await getPublishedIndoorMap(branchId);
  if (!bundle) {
    return {
      branchId,
      doctorId: doc.id,
      doctorRoomCode: doc.room,
      bundle: null,
      assignedRoom: null,
      building: null,
      floor: null,
      roomChangedNotice: null,
    };
  }
  const assignedRoom =
    bundle.objects.find((o) => o.is_active && o.object_type === 'room' && o.doctor_ids.includes(doc.id)) ??
    bundle.objects.find(
      (o) =>
        o.is_active &&
        o.object_type === 'room' &&
        doc.room.trim() !== '' &&
        o.code.trim().toLowerCase() === doc.room.trim().toLowerCase(),
    ) ??
    null;
  const building = assignedRoom ? bundle.buildings.find((b) => b.id === assignedRoom.building_id) ?? null : null;
  const floor = assignedRoom ? bundle.floors.find((f) => f.id === assignedRoom.floor_id) ?? null : null;
  const roomChangedNotice =
    assignedRoom && doc.room.trim() && assignedRoom.code.trim().toLowerCase() !== doc.room.trim().toLowerCase()
      ? `Phòng làm việc trên sơ đồ mới nhất (v${bundle.version.version_number}) đã thay đổi từ ${doc.room} sang ${assignedRoom.code}.`
      : null;

  return {
    branchId,
    doctorId: doc.id,
    doctorRoomCode: doc.room,
    bundle,
    assignedRoom,
    building,
    floor,
    roomChangedNotice,
  };
}

export type QrResolveResult =
  | { ok: true; position: ResolvedIndoorPosition }
  | {
      ok: false;
      errorCode: 'INVALID_QR_FORMAT' | 'QR_NOT_FOUND' | 'QR_INACTIVE' | 'QR_OUTDATED_VERSION' | 'WRONG_BRANCH' | 'NO_PUBLISHED_MAP';
      qrBranchId?: string;
    };

/**
 * Verifies a scanned indoor QR code against the server/repository record.
 * Checks version validity (rejects QR from archived/outdated map versions) and branch match.
 * Never trusts raw coordinates from the client.
 */
export async function resolveIndoorQrCode(
  qrCode: string,
  expectedBranchId?: string,
): Promise<QrResolveResult> {
  await delay(40);
  const trimmed = qrCode.trim();
  const parsed = verifyIndoorQrFormat(trimmed);
  if (!parsed.valid || !parsed.branchId || !parsed.qrId) {
    return { ok: false, errorCode: 'INVALID_QR_FORMAT' };
  }

  if (expectedBranchId && parsed.branchId !== expectedBranchId) {
    return { ok: false, errorCode: 'WRONG_BRANCH', qrBranchId: parsed.branchId };
  }

  const bundle = await getPublishedIndoorMap(parsed.branchId);
  if (!bundle) {
    return { ok: false, errorCode: 'NO_PUBLISHED_MAP', qrBranchId: parsed.branchId };
  }

  const qr = bundle.qrLocations.find((q) => q.id === parsed.qrId && q.qr_code === trimmed);
  if (!qr) {
    // Check if this QR belongs to an older / archived map version of the same branch
    const archivedMatch = db.indoor.qrLocations.find(
      (q) =>
        q.branch_id === parsed.branchId &&
        q.id === parsed.qrId &&
        q.qr_code === trimmed &&
        q.map_version_id !== bundle.version.id,
    );
    if (archivedMatch) {
      return { ok: false, errorCode: 'QR_OUTDATED_VERSION', qrBranchId: parsed.branchId };
    }
    return { ok: false, errorCode: 'QR_NOT_FOUND' };
  }
  if (!qr.is_active) {
    return { ok: false, errorCode: 'QR_INACTIVE' };
  }

  const node = bundle.nodes.find((n) => n.id === qr.node_id && n.is_active);
  if (!node) {
    return { ok: false, errorCode: 'QR_NOT_FOUND' };
  }

  return {
    ok: true,
    position: {
      source: 'qr_verified',
      branchId: qr.branch_id,
      buildingId: qr.building_id,
      floorId: qr.floor_id,
      nodeId: qr.node_id,
      label: qr.label,
      qrId: qr.id,
      mapVersionId: bundle.version.id,
      resolvedAtIso: nowIso(),
    },
  };
}

/** Computes a route on the latest published indoor map (or an explicit draft bundle for Admin preview). */
export async function calculateIndoorRoute(params: {
  branchId: string;
  startNodeId: string;
  destinationRoomId?: string | null;
  destinationNodeId?: string | null;
  criteria?: IndoorRouteCriteria;
  previewBundle?: IndoorMapBundle;
}): Promise<IndoorRouteResult> {
  await delay(30);
  const bundle = params.previewBundle ?? (await getPublishedIndoorMap(params.branchId));
  if (!bundle) {
    return {
      ok: false,
      errorCode: 'NO_PUBLISHED_MAP',
      detail: 'Chi nhánh này chưa có sơ đồ nội viện được xuất bản.',
    };
  }
  return computeIndoorRoute(bundle, {
    startNodeId: params.startNodeId,
    destinationRoomId: params.destinationRoomId,
    destinationNodeId: params.destinationNodeId,
    criteria: params.criteria,
  });
}

// ============================================================================
// OPEN HARDWARE POSITIONING ADAPTERS (honest capability reporting)
// ============================================================================

export const INDOOR_HARDWARE_ADAPTERS: readonly IndoorPositioningAdapter[] = [
  {
    kind: 'beacon',
    displayName: 'Bluetooth BLE Beacon',
    isInfrastructureAvailable: () => false,
    locate: async () => null,
  },
  {
    kind: 'wifi',
    displayName: 'Wi-Fi RTT Positioning',
    isInfrastructureAvailable: () => false,
    locate: async () => null,
  },
  {
    kind: 'uwb',
    displayName: 'Ultra-Wideband (UWB)',
    isInfrastructureAvailable: () => false,
    locate: async () => null,
  },
];

// ============================================================================
// ADMIN-ONLY MANAGEMENT APIS (strict `requireAdmin` RBAC on every call!)
// ============================================================================

export async function adminListIndoorVersions(
  adminId: string,
  branchId: string,
): Promise<{
  versions: IndoorMapVersion[];
  buildings: IndoorBuilding[];
  floors: IndoorFloor[];
  history: IndoorMapChangeHistory[];
}> {
  await delay(40);
  requireAdmin(adminId);
  return {
    versions: db.indoor.mapVersions
      .filter((v) => v.branch_id === branchId)
      .sort((a, b) => b.version_number - a.version_number)
      .map((v) => ({ ...v })),
    buildings: db.indoor.buildings
      .filter((b) => b.branch_id === branchId)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((b) => ({ ...b })),
    floors: db.indoor.floors
      .filter((f) => f.branch_id === branchId)
      .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order)
      .map((f) => ({ ...f })),
    history: db.indoor.changeHistory
      .filter((h) => h.branch_id === branchId)
      .map((h) => ({ ...h })),
  };
}

export async function adminGetMapVersionBundle(
  adminId: string,
  versionId: string,
): Promise<IndoorMapBundle | null> {
  await delay(40);
  requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) return null;
  return assembleBundle(ver.branch_id, ver);
}

export async function adminSaveBuilding(
  adminId: string,
  input: {
    id?: string;
    branch_id: string;
    code: string;
    name: string;
    zone_name?: string;
    description?: string;
    sort_order?: number;
    is_active?: boolean;
  },
): Promise<IndoorBuilding> {
  await delay(60);
  const admin = requireAdmin(adminId);
  const branch = db.branches.find((b) => b.id === input.branch_id);
  if (!branch) throw new AppError('NOT_FOUND');
  const name = input.name.trim();
  const code = input.code.trim().toUpperCase();
  if (!name || !code) throw new AppError('VALIDATION');

  const ts = nowIso();
  if (input.id) {
    const existing = db.indoor.buildings.find((b) => b.id === input.id && b.branch_id === input.branch_id);
    if (!existing) throw new AppError('NOT_FOUND');
    Object.assign(existing, {
      code,
      name,
      zone_name: (input.zone_name ?? existing.zone_name).trim(),
      description: (input.description ?? existing.description).trim(),
      sort_order: input.sort_order ?? existing.sort_order,
      is_active: input.is_active ?? existing.is_active,
      updated_at: ts,
    });
    recordHistory(input.branch_id, null, 'update_building', adminId, admin.full_name, `Cập nhật tòa nhà ${name} (${code})`);
    await persistAndEmit();
    return { ...existing };
  }

  const created: IndoorBuilding = {
    id: 'bld-' + uid(),
    branch_id: input.branch_id,
    code,
    name,
    zone_name: (input.zone_name ?? '').trim(),
    description: (input.description ?? '').trim(),
    sort_order: input.sort_order ?? db.indoor.buildings.filter((b) => b.branch_id === input.branch_id).length + 1,
    is_active: input.is_active ?? true,
    created_at: ts,
    updated_at: ts,
  };
  db.indoor.buildings.push(created);
  recordHistory(input.branch_id, null, 'create_building', adminId, admin.full_name, `Tạo tòa nhà ${name} (${code})`);
  await persistAndEmit();
  return { ...created };
}

export async function adminSaveFloor(
  adminId: string,
  input: {
    id?: string;
    branch_id: string;
    building_id: string;
    floor_number: number;
    name: string;
    width_meters: number;
    height_meters: number;
    reference_image_uri?: string;
    reference_image_opacity?: number;
    reference_scale?: number;
    is_active?: boolean;
  },
): Promise<IndoorFloor> {
  await delay(60);
  const admin = requireAdmin(adminId);
  const building = db.indoor.buildings.find((b) => b.id === input.building_id && b.branch_id === input.branch_id);
  if (!building) throw new AppError('NOT_FOUND');
  const name = input.name.trim();
  if (!name || !Number.isFinite(input.width_meters) || input.width_meters <= 0 || !Number.isFinite(input.height_meters) || input.height_meters <= 0) {
    throw new AppError('VALIDATION');
  }

  const ts = nowIso();
  if (input.id) {
    const existing = db.indoor.floors.find((f) => f.id === input.id && f.branch_id === input.branch_id);
    if (!existing) throw new AppError('NOT_FOUND');
    Object.assign(existing, {
      floor_number: input.floor_number,
      name,
      width_meters: input.width_meters,
      height_meters: input.height_meters,
      reference_image_uri: input.reference_image_uri ?? existing.reference_image_uri,
      reference_image_opacity: input.reference_image_opacity ?? existing.reference_image_opacity,
      reference_scale: input.reference_scale ?? existing.reference_scale,
      is_active: input.is_active ?? existing.is_active,
      updated_at: ts,
    });
    recordHistory(input.branch_id, null, 'update_floor', adminId, admin.full_name, `Cập nhật ${name} (${building.name})`);
    await persistAndEmit();
    return { ...existing };
  }

  const created: IndoorFloor = {
    id: 'fl-' + uid(),
    branch_id: input.branch_id,
    building_id: input.building_id,
    floor_number: input.floor_number,
    name,
    width_meters: input.width_meters,
    height_meters: input.height_meters,
    reference_image_uri: input.reference_image_uri ?? '',
    reference_image_opacity: input.reference_image_opacity ?? 0.45,
    reference_scale: input.reference_scale ?? 1,
    sort_order: input.floor_number,
    is_active: input.is_active ?? true,
    created_at: ts,
    updated_at: ts,
  };
  db.indoor.floors.push(created);
  recordHistory(input.branch_id, null, 'create_floor', adminId, admin.full_name, `Tạo ${name} tại ${building.name}`);
  await persistAndEmit();
  return { ...created };
}

/**
 * Creates a new editable Draft map version for a branch.
 * If `cloneFromVersionId` is provided (or a published version exists), deep-clones all objects,
 * nodes, edges, and QR locations so editing NEVER mutates the live published map!
 */
export async function adminCreateDraftMap(
  adminId: string,
  branchId: string,
  options: { title?: string; notes?: string; cloneFromVersionId?: string | null; empty?: boolean } = {},
): Promise<IndoorMapBundle> {
  await delay(60);
  const admin = requireAdmin(adminId);
  if (!db.branches.some((b) => b.id === branchId)) throw new AppError('NOT_FOUND');

  const branchVersions = db.indoor.mapVersions.filter((v) => v.branch_id === branchId);
  const nextNumber = branchVersions.reduce((m, v) => Math.max(m, v.version_number), 0) + 1;

  const sourceVersion = options.empty
    ? null
    : options.cloneFromVersionId
      ? branchVersions.find((v) => v.id === options.cloneFromVersionId) ?? null
      : branchVersions.find((v) => v.status === 'published') ?? null;

  const ts = nowIso();
  const newVerId = `mv-${branchId}-v${nextNumber}-${uid().slice(0, 4)}`;
  const createdVersion: IndoorMapVersion = {
    id: newVerId,
    branch_id: branchId,
    version_number: nextNumber,
    status: 'draft',
    title: options.title?.trim() || `Bản nháp v${nextNumber}`,
    notes: options.notes?.trim() || '',
    parent_version_id: sourceVersion?.id ?? null,
    created_by: adminId,
    published_by: null,
    published_at: null,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
  };
  db.indoor.mapVersions.push(createdVersion);

  if (sourceVersion) {
    // Deep-clone objects, nodes, edges, QR locations with preserved intra-version IDs or remapped IDs
    const srcObjects = db.indoor.objects.filter((o) => o.map_version_id === sourceVersion.id);
    const srcNodes = db.indoor.nodes.filter((n) => n.map_version_id === sourceVersion.id);
    const srcEdges = db.indoor.edges.filter((e) => e.map_version_id === sourceVersion.id);
    const srcQrs = db.indoor.qrLocations.filter((q) => q.map_version_id === sourceVersion.id);

    const objIdMap = new Map<string, string>();
    const nodeIdMap = new Map<string, string>();

    for (const o of srcObjects) objIdMap.set(o.id, 'obj-' + uid());
    for (const n of srcNodes) nodeIdMap.set(n.id, 'n-' + uid());

    for (const o of srcObjects) {
      db.indoor.objects.push({
        ...o,
        id: objIdMap.get(o.id)!,
        map_version_id: newVerId,
        entry_node_id: o.entry_node_id ? (nodeIdMap.get(o.entry_node_id) ?? null) : null,
        doctor_ids: [...o.doctor_ids],
        service_tags: [...o.service_tags],
      });
    }
    for (const n of srcNodes) {
      db.indoor.nodes.push({
        ...n,
        id: nodeIdMap.get(n.id)!,
        map_version_id: newVerId,
        room_id: n.room_id ? (objIdMap.get(n.room_id) ?? null) : null,
      });
    }
    for (const e of srcEdges) {
      const fromId = nodeIdMap.get(e.from_node_id);
      const toId = nodeIdMap.get(e.to_node_id);
      if (!fromId || !toId) continue;
      db.indoor.edges.push({
        ...e,
        id: 'e-' + uid(),
        map_version_id: newVerId,
        from_node_id: fromId,
        to_node_id: toId,
      });
    }
    for (const q of srcQrs) {
      const mappedNode = nodeIdMap.get(q.node_id);
      if (!mappedNode) continue;
      // Preserve qr_code and id prefix across versions so physical printed QR stickers keep working!
      db.indoor.qrLocations.push({
        ...q,
        map_version_id: newVerId,
        node_id: mappedNode,
      });
    }
  }

  recordHistory(branchId, newVerId, 'create_draft', adminId, admin.full_name, `Tạo bản nháp v${nextNumber}`);
  await persistAndEmit();
  return assembleBundle(branchId, createdVersion);
}

/**
 * Replaces the draft contents (objects, nodes, edges, qrLocations) for a DRAFT version only.
 * Published & archived versions are immutable!
 */
export async function adminSaveDraftContents(
  adminId: string,
  versionId: string,
  payload: {
    title?: string;
    notes?: string;
    objects: IndoorMapObject[];
    nodes: IndoorNavNode[];
    edges: IndoorNavEdge[];
    qrLocations?: IndoorQrLocation[];
  },
): Promise<IndoorMapBundle> {
  await delay(60);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  if (ver.status !== 'draft') throw new AppError('INDOOR_VERSION_LOCKED');

  if (payload.title !== undefined) ver.title = payload.title.trim() || ver.title;
  if (payload.notes !== undefined) ver.notes = payload.notes.trim();
  ver.updated_at = nowIso();

  db.indoor.objects = db.indoor.objects.filter((o) => o.map_version_id !== versionId);
  db.indoor.nodes = db.indoor.nodes.filter((n) => n.map_version_id !== versionId);
  db.indoor.edges = db.indoor.edges.filter((e) => e.map_version_id !== versionId);

  for (const o of payload.objects) {
    db.indoor.objects.push({
      ...o,
      map_version_id: versionId,
      branch_id: ver.branch_id,
      doctor_ids: [...o.doctor_ids],
      service_tags: [...o.service_tags],
    });
  }
  for (const n of payload.nodes) {
    db.indoor.nodes.push({ ...n, map_version_id: versionId, branch_id: ver.branch_id });
  }
  for (const e of payload.edges) {
    db.indoor.edges.push({ ...e, map_version_id: versionId, branch_id: ver.branch_id });
  }
  if (payload.qrLocations) {
    db.indoor.qrLocations = db.indoor.qrLocations.filter((q) => q.map_version_id !== versionId);
    for (const q of payload.qrLocations) {
      db.indoor.qrLocations.push({ ...q, map_version_id: versionId, branch_id: ver.branch_id });
    }
  }

  recordHistory(ver.branch_id, versionId, 'save_draft', adminId, admin.full_name, `Lưu bản nháp v${ver.version_number}`);
  await persistAndEmit();
  return assembleBundle(ver.branch_id, ver);
}

/** Validates a draft or published map version without modifying it. */
export async function adminValidateMapVersion(
  adminId: string,
  versionId: string,
): Promise<IndoorValidationReport> {
  await delay(30);
  requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  const bundle = assembleBundle(ver.branch_id, ver);
  return validateIndoorMapBundle(bundle);
}

/**
 * Validates and publishes a DRAFT map version.
 * - Blocks publication if any severity='error' validation issue exists.
 * - Archives the previously published version of the same branch.
 * - Records immutable history & audit log.
 */
export async function adminPublishMapVersion(
  adminId: string,
  versionId: string,
): Promise<{ published: boolean; report: IndoorValidationReport; version: IndoorMapVersion }> {
  await delay(60);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  if (ver.status !== 'draft') throw new AppError('INDOOR_VERSION_LOCKED');

  const bundle = assembleBundle(ver.branch_id, ver);
  const report = validateIndoorMapBundle(bundle);
  if (!report.isValid) {
    return { published: false, report, version: { ...ver } };
  }

  const ts = nowIso();
  // Archive previous published versions for this branch ONLY
  for (const existing of db.indoor.mapVersions) {
    if (existing.branch_id === ver.branch_id && existing.status === 'published') {
      existing.status = 'archived';
      existing.archived_at = ts;
      existing.updated_at = ts;
    }
  }

  ver.status = 'published';
  ver.published_by = adminId;
  ver.published_at = ts;
  ver.updated_at = ts;

  recordHistory(ver.branch_id, ver.id, 'publish_map', adminId, admin.full_name, `Xuất bản sơ đồ v${ver.version_number}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'publish_indoor_map',
    entityType: 'indoor_map_version',
    entityId: ver.id,
    afterData: { branch_id: ver.branch_id, version_number: ver.version_number },
    reason: ver.notes || `Xuất bản bản đồ nội viện v${ver.version_number}`,
  });

  await persistAndEmit();
  return { published: true, report, version: { ...ver } };
}

/** Rolls back to an archived map version by re-publishing it after validation. */
export async function adminRollbackMapVersion(
  adminId: string,
  targetVersionId: string,
): Promise<IndoorMapVersion> {
  await delay(60);
  const admin = requireAdmin(adminId);
  const target = db.indoor.mapVersions.find((v) => v.id === targetVersionId);
  if (!target) throw new AppError('NOT_FOUND');
  if (target.status !== 'archived') throw new AppError('ACTION_NOT_ALLOWED');

  const report = validateIndoorMapBundle(assembleBundle(target.branch_id, target));
  if (!report.isValid) throw new AppError('INDOOR_MAP_INVALID');

  const ts = nowIso();
  for (const existing of db.indoor.mapVersions) {
    if (existing.branch_id === target.branch_id && existing.status === 'published') {
      existing.status = 'archived';
      existing.archived_at = ts;
      existing.updated_at = ts;
    }
  }

  target.status = 'published';
  target.archived_at = null;
  target.published_by = adminId;
  target.published_at = ts;
  target.updated_at = ts;

  recordHistory(
    target.branch_id,
    target.id,
    'rollback_map',
    adminId,
    admin.full_name,
    `Khôi phục sơ đồ về phiên bản v${target.version_number}`,
  );
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'rollback_indoor_map',
    entityType: 'indoor_map_version',
    entityId: target.id,
    afterData: { branch_id: target.branch_id, version_number: target.version_number },
    reason: `Khôi phục sơ đồ v${target.version_number}`,
  });

  await persistAndEmit();
  return { ...target };
}

/**
 * Operational toggle: Admin closes or reopens a corridor/elevator/stairs edge on a published
 * (or draft) map version immediately (e.g. elevator maintenance or corridor renovation).
 */
export async function adminToggleEdgeOpenStatus(
  adminId: string,
  edgeId: string,
  isOpen: boolean,
  closedReason = '',
): Promise<IndoorNavEdge> {
  await delay(50);
  const admin = requireAdmin(adminId);
  const edge = db.indoor.edges.find((e) => e.id === edgeId);
  if (!edge) throw new AppError('NOT_FOUND');

  edge.is_open = isOpen;
  edge.closed_reason = isOpen ? '' : closedReason.trim() || 'Đang sửa chữa / tạm đóng';

  const ver = db.indoor.mapVersions.find((v) => v.id === edge.map_version_id);
  if (ver) ver.updated_at = nowIso();

  recordHistory(
    edge.branch_id,
    edge.map_version_id,
    'toggle_edge_status',
    adminId,
    admin.full_name,
    isOpen ? `Mở lại đoạn đường ${edge.id}` : `Đóng đoạn đường ${edge.id}: ${edge.closed_reason}`,
  );
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_indoor_edge_status',
    entityType: 'indoor_nav_edge',
    entityId: edge.id,
    afterData: { is_open: edge.is_open, closed_reason: edge.closed_reason },
    reason: edge.closed_reason || 'Mở lại lối đi',
  });

  await persistAndEmit();
  return { ...edge };
}

/** Creates a verified QR location attached to a node in a map version. */
export async function adminCreateQrLocation(
  adminId: string,
  input: {
    map_version_id: string;
    node_id: string;
    label: string;
    location_hint?: string;
  },
): Promise<IndoorQrLocation> {
  await delay(50);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === input.map_version_id);
  if (!ver) throw new AppError('NOT_FOUND');
  const node = db.indoor.nodes.find((n) => n.id === input.node_id && n.map_version_id === input.map_version_id);
  if (!node) throw new AppError('NOT_FOUND');
  const label = input.label.trim();
  if (!label) throw new AppError('VALIDATION');

  const qrId = `qr-${ver.branch_id}-${uid().slice(0, 6)}`;
  const created: IndoorQrLocation = {
    id: qrId,
    map_version_id: ver.id,
    branch_id: ver.branch_id,
    building_id: node.building_id,
    floor_id: node.floor_id,
    node_id: node.id,
    qr_code: buildIndoorQrCode(ver.branch_id, qrId),
    label,
    location_hint: (input.location_hint ?? '').trim(),
    is_active: true,
    created_at: nowIso(),
  };
  db.indoor.qrLocations.push(created);
  ver.updated_at = nowIso();

  recordHistory(ver.branch_id, ver.id, 'create_qr', adminId, admin.full_name, `Tạo mã QR "${label}"`);
  await persistAndEmit();
  return { ...created };
}
