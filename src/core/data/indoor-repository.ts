/**
 * Hospital Indoor Navigation Repository (R5: pure TS, no React/RN/Expo imports).
 *
 * Enforces strict RBAC (`requireAdmin` on all mutations), branch isolation,
 * Draft/Published/Archived map versioning, pre-publish validation, QR verification,
 * real-time sync persistence hook, and patient/doctor read APIs.
 *
 * With Supabase, RLS decides what each account can read and the `app_admin_*_indoor_*` functions
 * (supabase/setup/02_app_features.sql §8f) check permissions and do the writing.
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
import { searchText } from '../utils/format';
import type { IndoorDbSlice } from './indoor-seed';
import { isRemote, rpc, rpcWrite, sync } from './remote';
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
  // The server is the only source of maps; these snapshots exist for the demo data.
  if (isRemote()) return false;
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
// SUPABASE LOADING & OFFLINE COPY
// ============================================================================

/** Published map of one branch kept on the device: hospitals often have no signal inside. */
export interface SavedIndoorMap {
  bundle: IndoorMapBundle;
  savedAt: string;
}
export type SavedIndoorMaps = Record<string, SavedIndoorMap>;

let savedMaps: SavedIndoorMaps = {};
let writeSavedMaps: ((maps: SavedIndoorMaps) => void) | null = null;

/** Connects device storage. `stored` never replaces a map already downloaded in this session. */
export function connectSavedIndoorMaps(stored: SavedIndoorMaps, write: (maps: SavedIndoorMaps) => void) {
  savedMaps = { ...stored, ...savedMaps };
  writeSavedMaps = write;
  emitChange();
}

export const indoorMapSavedAt = (branchId: string): string | null => savedMaps[branchId]?.savedAt ?? null;

function rememberMap(branchId: string, bundle: IndoorMapBundle | null) {
  const next = { ...savedMaps };
  if (bundle) next[branchId] = { bundle, savedAt: nowIso() };
  else if (next[branchId]) delete next[branchId];
  else return;
  savedMaps = next;
  writeSavedMaps?.(next);
}

/** Maps change rarely and every change arrives by realtime, so typing in the search box must not download them again. */
const MAP_MAX_AGE_MS = 5 * 60_000;

const isOfflineError = (error: unknown) => error instanceof AppError && error.code === 'NETWORK_ERROR';

/** Names of doctors, specialties and appointments are extra: without a connection the map still works. */
async function syncPeople(withAppointments = false) {
  if (!isRemote()) return delay(40);
  try {
    await sync(['profiles', 'specialties', 'doctors', ...(withAppointments ? (['appointments'] as const) : [])], 0, MAP_MAX_AGE_MS);
  } catch (error) {
    if (!isOfflineError(error)) throw error;
  }
}

/** Any version the signed-in account may read (drafts and archived versions: admin only). */
async function loadVersionBundle(versionId: string): Promise<IndoorMapBundle | null> {
  await sync([`indoorVersion:${versionId}`]);
  const branchId = db.indoor.mapVersions.find((v) => v.id === versionId)?.branch_id;
  if (!branchId) return null;
  await sync([`indoor:${branchId}`]);
  const version = db.indoor.mapVersions.find((v) => v.id === versionId);
  return version ? assembleBundle(branchId, version) : null;
}

async function requireVersionBundle(versionId: string): Promise<IndoorMapBundle> {
  const bundle = await loadVersionBundle(versionId);
  if (!bundle) throw new AppError('NOT_FOUND');
  return bundle;
}

/** Stamp of the last downloaded copy, so an unchanged map is not written to storage again. */
const rememberedStamps = new Map<string, string>();

async function loadPublishedBundle(branchId: string): Promise<IndoorMapBundle | null> {
  try {
    await sync([`indoor:${branchId}`], 0, MAP_MAX_AGE_MS);
    const version = db.indoor.mapVersions.find((v) => v.branch_id === branchId && v.status === 'published');
    if (version) await sync([`indoorVersion:${version.id}`], 0, MAP_MAX_AGE_MS);
    const latest = version && db.indoor.mapVersions.find((v) => v.id === version.id && v.status === 'published');
    const bundle = latest ? assembleBundle(branchId, latest) : null;
    const stamp = JSON.stringify(bundle);
    if (rememberedStamps.get(branchId) !== stamp) {
      rememberedStamps.set(branchId, stamp);
      rememberMap(branchId, bundle);
    }
    return bundle;
  } catch (error) {
    const saved = isOfflineError(error) ? savedMaps[branchId] : undefined;
    if (saved) return saved.bundle;
    throw error;
  }
}

// ============================================================================
// PUBLIC / PATIENT / DOCTOR READ APIS (strictly published versions only!)
// ============================================================================

/** Returns the currently published indoor map bundle for a branch (never exposes drafts). */
export async function getPublishedIndoorMap(branchId: string): Promise<IndoorMapBundle | null> {
  if (isRemote()) return loadPublishedBundle(branchId);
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
  await syncPeople();
  const bundle = await getPublishedIndoorMap(branchId);
  if (!bundle) return [];

  const q = searchText(options.query ?? '');
  const buildingById = new Map(bundle.buildings.map((b) => [b.id, b]));
  const floorById = new Map(bundle.floors.map((f) => [f.id, f]));
  const doctorById = new Map(db.doctors.map((d) => [d.id, d]));
  const profileById = new Map(db.profiles.map((p) => [p.id, p]));
  const specialtyById = new Map(db.specialties.map((s) => [s.id, s]));

  // Rooms drawn in the editor carry no doctor list; those doctors are found by the room code in their profile.
  const assigned = new Set(bundle.objects.filter((o) => o.is_active).flatMap((o) => o.doctor_ids));
  const doctorIdsOf = (room: IndoorMapObject) => {
    const code = room.object_type === 'room' ? searchText(room.code) : '';
    if (!code) return room.doctor_ids;
    const byCode = db.doctors.filter((d) => !assigned.has(d.id) && (d.branch_id ?? branchId) === branchId && searchText(d.room) === code);
    return [...room.doctor_ids, ...byCode.map((d) => d.id)];
  };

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

    const matchedDoctors = doctorIdsOf(obj)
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
      const codeLower = searchText(obj.code);
      const nameLower = searchText(obj.name);
      const deptLower = searchText(obj.department);
      const descLower = searchText(obj.description);
      const tagsLower = searchText(obj.service_tags.join(' '));
      const docText = searchText(matchedDoctors.map((d) => `${d.name} ${d.specialtyName}`).join(' '));
      const locText = searchText(`${building.name} ${floor.name}`);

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
  await syncPeople(true);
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
  await syncPeople();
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
    // Patients cannot read archived versions on the server, so it answers this one question for them.
    const outdated = archivedMatch || (isRemote() && (await rpc<boolean>('app_indoor_qr_is_old', { p_code: trimmed }).catch(() => false)));
    if (outdated) {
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
  await sync([`indoor:${branchId}`], 40);
  if (!isRemote()) requireAdmin(adminId);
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
  if (isRemote()) return loadVersionBundle(versionId);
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
  if (isRemote()) return rpcWrite<IndoorBuilding>('app_admin_save_indoor_building', { p_building: input });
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
  if (isRemote()) return rpcWrite<IndoorFloor>('app_admin_save_indoor_floor', { p_floor: input });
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
  if (isRemote()) {
    const id = await rpcWrite<string>('app_admin_create_indoor_draft', {
      p_branch_id: branchId,
      p_title: options.title ?? '',
      p_notes: options.notes ?? '',
      p_source_id: options.cloneFromVersionId ?? null,
      p_empty: options.empty ?? false,
    });
    return requireVersionBundle(id);
  }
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
    /** Demo data only. On the server QR codes are created one by one and kept as long as their node exists. */
    qrLocations?: IndoorQrLocation[];
    /** `updated_at` of the version this drawing started from: a save made elsewhere since then is not overwritten. */
    expectedUpdatedAt?: string;
  },
): Promise<IndoorMapBundle> {
  if (isRemote()) {
    await rpcWrite('app_admin_save_indoor_draft', {
      p_version_id: versionId,
      p_expected_updated_at: payload.expectedUpdatedAt ?? null,
      p_objects: payload.objects,
      p_nodes: payload.nodes,
      p_edges: payload.edges,
      p_title: payload.title ?? null,
      p_notes: payload.notes ?? null,
    });
    return requireVersionBundle(versionId);
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  if (ver.status !== 'draft') throw new AppError('INDOOR_VERSION_LOCKED');
  if (payload.expectedUpdatedAt && payload.expectedUpdatedAt !== ver.updated_at) throw new AppError('CONFLICT');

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
  if (isRemote()) return validateIndoorMapBundle(await requireVersionBundle(versionId));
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
  if (isRemote()) return publishOnServer(versionId, 'draft');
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

/** Checks the version as it is on the server now, then publishes exactly that content (CONFLICT if it changed in between). */
async function publishOnServer(versionId: string, expected: 'draft' | 'archived') {
  const bundle = await requireVersionBundle(versionId);
  if (bundle.version.status !== expected) throw new AppError(expected === 'draft' ? 'INDOOR_VERSION_LOCKED' : 'ACTION_NOT_ALLOWED');
  const report = validateIndoorMapBundle(bundle);
  if (!report.isValid) return { published: false, report, version: bundle.version };
  await rpcWrite('app_admin_publish_indoor_map', { p_version_id: versionId, p_expected_updated_at: bundle.version.updated_at });
  return { published: true, report, version: (await requireVersionBundle(versionId)).version };
}

/** Rolls back to an archived map version by re-publishing it after validation. */
export async function adminRollbackMapVersion(
  adminId: string,
  targetVersionId: string,
): Promise<IndoorMapVersion> {
  if (isRemote()) {
    const result = await publishOnServer(targetVersionId, 'archived');
    if (!result.published) throw new AppError('INDOOR_MAP_INVALID');
    return result.version;
  }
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
  if (isRemote()) {
    return rpcWrite<IndoorNavEdge>('app_admin_set_indoor_edge', { p_edge_id: edgeId, p_open: isOpen, p_reason: closedReason });
  }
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
  if (isRemote()) {
    const branchId = (await requireVersionBundle(input.map_version_id)).branchId;
    const id = `qr-${uid()}`;
    return rpcWrite<IndoorQrLocation>('app_admin_create_indoor_qr', {
      p_version_id: input.map_version_id,
      p_node_id: input.node_id,
      p_qr_id: id,
      p_code: buildIndoorQrCode(branchId, id),
      p_label: input.label,
      p_hint: input.location_hint ?? '',
    });
  }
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
