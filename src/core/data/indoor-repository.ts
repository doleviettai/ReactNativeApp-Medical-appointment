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
  parseAndValidateIndoorMapImport,
  serializeIndoorMapExport,
} from '../domain/indoor-measurement';
import {
  getRoomAssignedDoctors,
  validateDoctorLocationHierarchy,
  type RoomAssignedDoctorInfo,
} from '../domain/doctor-assignment-rules';
import {
  buildIndoorQrCode,
  computeIndoorRoute,
  verifyIndoorQrFormat,
} from '../domain/indoor-routing';
import {
  AMENITY_OBJECT_TYPES,
  type BuildingDependencies,
  type FloorDependencies,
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
  type MeasurementUnit,
  type ResolvedIndoorPosition,
} from '../domain/indoor-types';
import type { DoctorLocationAssignment, EntityLifecycleStatus } from '../domain/types';
import { autoRevokeDoctorRoomQrs } from './location-qr-repository';
import { branchRoomCatalog, isBranchRoom, matchingRoomEntry, physicalRoomKey, samePhysicalRoom, type BranchRoom } from '../domain/indoor-room-catalog';
import { assertIndoorDraftStructure } from '../domain/indoor-editor-rules';
import { validateIndoorMapBundle } from '../domain/indoor-validation';
import { AppError } from '../errors';
import { clinicDate, searchText } from '../utils/format';
import type { IndoorDbSlice } from './indoor-seed';
import { isRemote, remoteClient, rpc, rpcWrite, sync } from './remote';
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

export function resolveBuildingStatus(b: Pick<IndoorBuilding, 'status' | 'is_active'>): EntityLifecycleStatus {
  return b.status ?? (b.is_active ? 'active' : 'inactive');
}

export function resolveFloorStatus(f: Pick<IndoorFloor, 'status' | 'is_active'>): EntityLifecycleStatus {
  return f.status ?? (f.is_active ? 'active' : 'inactive');
}

function defaultFloorCode(floorNumber: number): string {
  if (floorNumber < 0) return `B${Math.abs(floorNumber)}`;
  if (floorNumber === 0) return 'G';
  return `F${floorNumber}`;
}

function assembleBundle(branchId: string, version: IndoorMapVersion): IndoorMapBundle {
  const activeBuildings = db.indoor.buildings
    .filter((b) => b.branch_id === branchId && resolveBuildingStatus(b) === 'active')
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((b) => ({ ...b, status: resolveBuildingStatus(b) }));
  const activeBuildingIds = new Set(activeBuildings.map((b) => b.id));
  return {
    branchId,
    version: { ...version },
    buildings: activeBuildings,
    floors: db.indoor.floors
      .filter((f) => f.branch_id === branchId && resolveFloorStatus(f) === 'active' && activeBuildingIds.has(f.building_id))
      .sort((a, b) => a.sort_order - b.sort_order || a.floor_number - b.floor_number)
      .map((f) => ({ ...f, status: resolveFloorStatus(f), code: f.code || defaultFloorCode(f.floor_number) })),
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

async function loadPublishedBundle(branchId: string, fresh = false): Promise<IndoorMapBundle | null> {
  try {
    await sync([`indoor:${branchId}`], 0, fresh ? 0 : MAP_MAX_AGE_MS);
    const version = db.indoor.mapVersions.find((v) => v.branch_id === branchId && v.status === 'published');
    if (version) await sync([`indoorVersion:${version.id}`], 0, fresh ? 0 : MAP_MAX_AGE_MS);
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

/** Returns the currently published indoor map bundle for an ACTIVE branch (never exposes drafts, saved-only, or suspended branches). */
export async function getPublishedIndoorMap(branchId: string, options: { fresh?: boolean } = {}): Promise<IndoorMapBundle | null> {
  if (isRemote()) {
    try {
      await sync(['branches'], 0, options.fresh ? 0 : MAP_MAX_AGE_MS);
    } catch (error) {
      // Offline fallback: do not abort before loadPublishedBundle can serve the device's saved map copy.
      if (!isOfflineError(error)) throw error;
    }
    const br = db.branches.find((b) => b.id === branchId);
    if (br && (br.status ? br.status !== 'active' : !br.is_active)) return null;
    return loadPublishedBundle(branchId, options.fresh);
  }
  await delay(40);
  const br = db.branches.find((b) => b.id === branchId);
  if (br && (br.status ? br.status !== 'active' : !br.is_active)) return null;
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
    const code = room.object_type === 'room' || room.object_type === 'doctor_office' ? searchText(room.code) : '';
    if (!code) return room.doctor_ids;
    const byCode = db.doctors.filter((d) => !assigned.has(d.id) && (d.branch_id ?? branchId) === branchId && searchText(d.room) === code);
    return [...room.doctor_ids, ...byCode.map((d) => d.id)];
  };

  const results: IndoorRoomSearchResult[] = [];

  for (const obj of bundle.objects) {
    if (!obj.is_active || !obj.is_visible) continue;
    if (obj.object_type === 'wall' || obj.object_type === 'corridor' || obj.object_type === 'outdoor_walkway' || obj.object_type === 'restricted_area') continue;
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
  const branchId = appt.branch_id ?? doc.branch_id ?? db.branches.find((b) => b.is_active)?.id ?? '';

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

  // Prefer authoritative room_object_id / active primary assignment, then doctor_ids, then legacy room code
  const isMedicalRoom = (o: IndoorMapObject) =>
    o.is_active && (o.object_type === 'room' || o.object_type === 'doctor_office');
  const activeAssign = db.doctorLocationAssignments.find(
    (a) => a.doctor_id === doc.id && a.branch_id === branchId && a.status === 'active' && a.is_primary,
  );
  const roomByRef =
    (activeAssign ? bundle.objects.find((o) => isMedicalRoom(o) && o.id === activeAssign.room_object_id) : undefined) ??
    (doc.room_object_id ? bundle.objects.find((o) => isMedicalRoom(o) && o.id === doc.room_object_id) : undefined);
  const roomByDoctor = bundle.objects.find(
    (o) => isMedicalRoom(o) && o.doctor_ids.includes(doc.id),
  );
  const roomByCode = bundle.objects.find(
    (o) =>
      isMedicalRoom(o) &&
      doc.room.trim() !== '' &&
      o.code.trim().toLowerCase() === doc.room.trim().toLowerCase(),
  );
  const room = roomByRef ?? roomByDoctor ?? roomByCode ?? null;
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
  const branchId = doc.branch_id ?? db.branches.find((b) => b.is_active)?.id ?? '';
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
  const isMedicalRoom = (o: IndoorMapObject) =>
    o.is_active && (o.object_type === 'room' || o.object_type === 'doctor_office');
  const activeAssign = db.doctorLocationAssignments.find(
    (a) => a.doctor_id === doc.id && a.branch_id === branchId && a.status === 'active' && a.is_primary,
  );
  const assignedRoom =
    (activeAssign ? bundle.objects.find((o) => isMedicalRoom(o) && o.id === activeAssign.room_object_id) : undefined) ??
    (doc.room_object_id ? bundle.objects.find((o) => isMedicalRoom(o) && o.id === doc.room_object_id) : undefined) ??
    bundle.objects.find((o) => isMedicalRoom(o) && o.doctor_ids.includes(doc.id)) ??
    bundle.objects.find(
      (o) =>
        isMedicalRoom(o) &&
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

/** A room belongs to its branch; drawings keep their own geometry and routing graph. */
function syncBranchRoom(source: IndoorMapObject, previous: IndoorMapObject = source): void {
  const key = physicalRoomKey(previous);
  source.metadata = { ...source.metadata, physical_object_key: key };
  const copies = db.indoor.objects.filter((o) => isBranchRoom(o) && samePhysicalRoom(o, previous));
  const ids = new Set(copies.map((o) => o.id)); ids.add(source.id);
  const fields = { code: source.code, name: source.name, object_type: source.object_type, department: source.department,
    description: source.description, specialty_id: source.specialty_id, service_tags: [...source.service_tags],
    is_active: source.is_active, is_visible: source.is_visible, is_restricted: source.is_restricted };
  for (const copy of copies) Object.assign(copy, fields, { metadata: { ...copy.metadata, physical_object_key: key,
    catalog_deleted: source.metadata?.catalog_deleted === true } });
  for (const version of db.indoor.mapVersions.filter((v) => v.branch_id === source.branch_id)) {
    if (!copies.some((o) => o.map_version_id === version.id) && source.metadata?.catalog_deleted !== true) {
      const copy = { ...source, ...fields, id: 'obj-' + uid(), map_version_id: version.id,
        entry_node_id: matchingRoomEntry(source, db.indoor.nodes, version.id),
        doctor_ids: [...source.doctor_ids], metadata: { ...source.metadata, physical_object_key: key } };
      db.indoor.objects.push(copy); ids.add(copy.id);
    }
    version.updated_at = nowIso();
  }
  for (const doctor of db.doctors) {
    if (doctor.branch_id === source.branch_id && (ids.has(doctor.room_object_id ?? '') ||
      (doctor.floor_id === source.floor_id && doctor.building_id === source.building_id && doctor.room === previous.code))) {
      doctor.room = source.code;
    }
  }
  for (const assignment of db.doctorLocationAssignments) {
    if (assignment.branch_id === source.branch_id && ids.has(assignment.room_object_id ?? '')) {
      assignment.room_code = source.code; assignment.room_name = source.name; assignment.updated_at = nowIso();
    }
  }
  for (const qr of db.locationQrCodes) {
    if (qr.branch_id !== source.branch_id || !(ids.has(qr.room_object_id ?? '') ||
      (qr.floor_id === source.floor_id && qr.building_id === source.building_id && qr.room_code === previous.code))) continue;
    qr.room_code = source.code; qr.updated_at = nowIso();
    if ((!source.is_active || source.metadata?.catalog_deleted === true) && qr.status === 'active') {
      qr.status = 'revoked'; qr.revoked_at = nowIso(); qr.revoke_reason = 'Physical room closed';
    }
  }
}

export async function adminListBranchRooms(adminId: string, branchId: string): Promise<BranchRoom[]> {
  const overview = await adminListIndoorVersions(adminId, branchId);
  if (isRemote()) await Promise.all(overview.versions.map((v) => sync([`indoorVersion:${v.id}`])));
  return branchRoomCatalog(db.indoor.objects.filter((o) => o.branch_id === branchId), overview.versions);
}

export interface SaveBranchRoomInput {
  id?: string; branch_id: string; building_id: string; floor_id: string;
  code: string; name: string; department?: string; description?: string;
  x: number; y: number; width: number; height: number;
}

export async function adminSaveBranchRoom(adminId: string, input: SaveBranchRoomInput): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_save_branch_room', { p_room: input, p_delete: false });
  const actor = requireAdmin(adminId);
  const floor = db.indoor.floors.find((f) => f.id === input.floor_id && f.branch_id === input.branch_id && f.building_id === input.building_id && resolveFloorStatus(f) === 'active');
  const building = db.indoor.buildings.find((b) => b.id === input.building_id && b.branch_id === input.branch_id && resolveBuildingStatus(b) === 'active');
  const old = input.id ? db.indoor.objects.find((o) => o.id === input.id && o.branch_id === input.branch_id && isBranchRoom(o)) :
    db.indoor.objects.find((o) => o.branch_id === input.branch_id && o.floor_id === input.floor_id && isBranchRoom(o) &&
      o.metadata?.catalog_deleted === true && o.code.trim().toLowerCase() === input.code.trim().toLowerCase());
  if (input.id && !old) throw new AppError('NOT_FOUND');
  if (!floor || !building || !input.code.trim() || !input.name.trim() ||
    (old && (old.floor_id !== input.floor_id || old.building_id !== input.building_id)) ||
    ![input.x, input.y, input.width, input.height].every(Number.isFinite) || input.x < 0 || input.y < 0 || input.width <= 0 || input.height <= 0 ||
    input.x + input.width > floor.width_meters || input.y + input.height > floor.height_meters) throw new AppError('VALIDATION');
  if (db.indoor.objects.some((o) => o.floor_id === input.floor_id && isBranchRoom(o) && o.metadata?.catalog_deleted !== true &&
    o.code.trim().toLowerCase() === input.code.trim().toLowerCase() && (!old || !samePhysicalRoom(o, old)))) throw new AppError('NAME_TAKEN');
  let version = db.indoor.mapVersions.find((v) => v.branch_id === input.branch_id && v.status === 'published') ?? db.indoor.mapVersions.find((v) => v.branch_id === input.branch_id);
  if (!version) version = (await adminCreateDraftMap(adminId, input.branch_id, { empty: true })).version;
  const previous = old ? { ...old, metadata: { ...old.metadata } } : undefined;
  const room: IndoorMapObject = old ? { ...old, metadata: { ...old.metadata } } : {
    id: 'obj-' + uid(), map_version_id: version.id, branch_id: input.branch_id, building_id: input.building_id, floor_id: input.floor_id,
    object_type: 'room', code: '', name: '', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '',
    x: 0, y: 0, width: 4, height: 4, is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 0,
  };
  Object.assign(room, { code: input.code.trim(), name: input.name.trim(), department: input.department?.trim() ?? room.department,
    description: input.description?.trim() ?? room.description });
  if (!input.id && old?.metadata?.catalog_deleted === true) {
    room.is_active = true; room.is_visible = true; room.metadata = { ...room.metadata, catalog_deleted: false };
  }
  // Physical geometry is edited in the drawing. The catalog's dimensions place new rooms only.
  if (!old) Object.assign(room, { x: input.x, y: input.y, width: input.width, height: input.height });
  if (old) Object.assign(old, room); else db.indoor.objects.push(room);
  syncBranchRoom(old ?? room, previous ?? room);
  recordHistory(input.branch_id, null, 'save_draft', adminId, actor.full_name, 'Cập nhật danh mục phòng ' + room.code);
  await persistAndEmit();
}

export async function adminDeleteBranchRoom(adminId: string, roomId: string): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_save_branch_room', { p_room: { id: roomId }, p_delete: true });
  const actor = requireAdmin(adminId);
  const room = db.indoor.objects.find((o) => o.id === roomId && isBranchRoom(o));
  if (!room) throw new AppError('NOT_FOUND');
  const copies = db.indoor.objects.filter((o) => samePhysicalRoom(o, room));
  const ids = new Set(copies.map((o) => o.id));
  if (db.doctors.some((d) => d.is_active && d.branch_id === room.branch_id && (ids.has(d.room_object_id ?? '') ||
      (d.building_id === room.building_id && d.floor_id === room.floor_id && d.room === room.code))) ||
    db.doctorLocationAssignments.some((a) => a.status === 'active' && ids.has(a.room_object_id ?? ''))) throw new AppError('IN_USE');
  room.is_active = false; room.is_visible = false; room.metadata = { ...room.metadata, catalog_deleted: true };
  syncBranchRoom(room);
  recordHistory(room.branch_id, null, 'save_draft', adminId, actor.full_name, 'Xóa phòng khỏi danh mục ' + room.code);
  await persistAndEmit();
}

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
      .filter((b) => b.branch_id === branchId && resolveBuildingStatus(b) !== 'deleted')
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((b) => ({ ...b, status: resolveBuildingStatus(b) })),
    floors: db.indoor.floors
      .filter((f) => f.branch_id === branchId && resolveFloorStatus(f) !== 'deleted')
      .sort((a, b) => a.sort_order - b.sort_order || a.floor_number - b.floor_number)
      .map((f) => ({ ...f, status: resolveFloorStatus(f), code: f.code || defaultFloorCode(f.floor_number) })),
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
    expected_floors?: number;
    display_info?: string;
    sort_order?: number;
    status?: EntityLifecycleStatus;
    is_active?: boolean;
  },
): Promise<IndoorBuilding> {
  const nextStatus: EntityLifecycleStatus =
    input.status ?? (input.is_active === false ? 'inactive' : 'active');
  if (isRemote()) {
    return rpcWrite<IndoorBuilding>('app_admin_save_indoor_building', {
      p_building: { ...input, status: nextStatus, is_active: nextStatus === 'active' },
    });
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  if (!input.branch_id?.trim()) throw new AppError('VALIDATION');
  const branch = db.branches.find((b) => b.id === input.branch_id && (b.status ?? 'active') !== 'deleted');
  if (!branch) throw new AppError('NOT_FOUND');
  const name = input.name.trim();
  const code = input.code.trim().toUpperCase();
  if (!name || !code) throw new AppError('VALIDATION');

  const dup = db.indoor.buildings.some(
    (b) =>
      b.branch_id === input.branch_id &&
      b.id !== input.id &&
      resolveBuildingStatus(b) !== 'deleted' &&
      b.code.trim().toUpperCase() === code,
  );
  if (dup) throw new AppError('NAME_TAKEN');

  const ts = nowIso();
  if (input.id) {
    const existing = db.indoor.buildings.find((b) => b.id === input.id && b.branch_id === input.branch_id);
    if (!existing) throw new AppError('NOT_FOUND');
    Object.assign(existing, {
      code,
      name,
      zone_name: (input.zone_name ?? existing.zone_name).trim(),
      description: (input.description ?? existing.description).trim(),
      expected_floors: input.expected_floors !== undefined ? Math.max(0, input.expected_floors) : (existing.expected_floors ?? 1),
      display_info: (input.display_info ?? existing.display_info ?? '').trim(),
      sort_order: input.sort_order ?? existing.sort_order,
      status: nextStatus,
      is_active: nextStatus === 'active',
      archived_at: nextStatus === 'archived' ? (existing.archived_at ?? ts) : nextStatus === 'active' ? null : (existing.archived_at ?? null),
      deleted_at: nextStatus === 'deleted' ? (existing.deleted_at ?? ts) : null,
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
    expected_floors: Math.max(0, input.expected_floors ?? 1),
    display_info: (input.display_info ?? '').trim(),
    sort_order: input.sort_order ?? db.indoor.buildings.filter((b) => b.branch_id === input.branch_id).length + 1,
    status: nextStatus,
    is_active: nextStatus === 'active',
    archived_at: nextStatus === 'archived' ? ts : null,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
  };
  db.indoor.buildings.push(created);
  recordHistory(input.branch_id, null, 'create_building', adminId, admin.full_name, `Tạo tòa nhà ${name} (${code})`);
  await persistAndEmit();
  return { ...created };
}

export interface RoomDependencies {
  doctors: number;
  qrs: number;
  appointments: number;
  hasDependencies: boolean;
}

export async function adminCheckRoomDependencies(
  adminId: string,
  roomObjectId: string,
  roomCode = '',
): Promise<RoomDependencies> {
  await delay(20);
  if (!isRemote()) requireAdmin(adminId);
  const normCode = roomCode.trim().toLowerCase();
  const obj = db.indoor.objects.find((o) => o.id === roomObjectId);
  const docIds = new Set<string>();
  if (obj) for (const d of obj.doctor_ids) docIds.add(d);
  for (const a of db.doctorLocationAssignments) {
    if (a.status === 'active' && (a.room_object_id === roomObjectId || (normCode && a.room_code.trim().toLowerCase() === normCode))) {
      docIds.add(a.doctor_id);
    }
  }
  for (const d of db.doctors) {
    if (d.is_active && (d.room_object_id === roomObjectId || (normCode && d.room.trim().toLowerCase() === normCode))) {
      docIds.add(d.id);
    }
  }
  const qrs = db.locationQrCodes.filter(
    (q) =>
      q.status === 'active' &&
      (q.room_object_id === roomObjectId || (normCode !== '' && q.room_code.trim().toLowerCase() === normCode)),
  ).length;
  const appointments = db.appointments.filter(
    (a) => docIds.has(a.doctor_id) && a.status !== 'cancelled' && a.status !== 'completed',
  ).length;
  return {
    doctors: docIds.size,
    qrs,
    appointments,
    hasDependencies: docIds.size > 0 || qrs > 0 || appointments > 0,
  };
}

export async function adminCheckBuildingDependencies(
  adminId: string,
  buildingId: string,
): Promise<BuildingDependencies> {
  if (isRemote()) {
    const raw = await rpc<Partial<BuildingDependencies>>('app_admin_check_building_dependencies', {
      p_building_id: buildingId,
    });
    return {
      floors: raw.floors ?? 0,
      rooms: raw.rooms ?? 0,
      nodes: raw.nodes ?? 0,
      edges: raw.edges ?? 0,
      qrs: raw.qrs ?? 0,
      doctors: raw.doctors ?? 0,
      appointments: raw.appointments ?? 0,
      canHardDelete: Boolean(raw.canHardDelete),
    };
  }
  await delay(30);
  requireAdmin(adminId);
  const floors = db.indoor.floors.filter((f) => f.building_id === buildingId && resolveFloorStatus(f) !== 'deleted').length;
  const allFloors = db.indoor.floors.filter((f) => f.building_id === buildingId).length;
  const bldObjects = db.indoor.objects.filter((o) => o.building_id === buildingId);
  const rooms = bldObjects.filter((o) => o.object_type === 'room' || o.object_type === 'doctor_office').length;
  const nodes = db.indoor.nodes.filter((n) => n.building_id === buildingId);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = db.indoor.edges.filter((e) => nodeIds.has(e.from_node_id) || nodeIds.has(e.to_node_id)).length;
  const qrs =
    db.indoor.qrLocations.filter((q) => q.building_id === buildingId && q.is_active).length +
    db.locationQrCodes.filter((q) => q.building_id === buildingId && q.status === 'active').length;
  const allQrs =
    db.indoor.qrLocations.filter((q) => q.building_id === buildingId).length +
    db.locationQrCodes.filter((q) => q.building_id === buildingId).length;
  const docIds = new Set<string>();
  for (const o of bldObjects) for (const d of o.doctor_ids) docIds.add(d);
  for (const a of db.doctorLocationAssignments) if (a.building_id === buildingId && a.status === 'active') docIds.add(a.doctor_id);
  const appointments = db.appointments.filter((a) => docIds.has(a.doctor_id)).length;

  return {
    floors,
    rooms,
    nodes: nodes.length,
    edges,
    qrs,
    doctors: docIds.size,
    appointments,
    canHardDelete:
      allFloors === 0 &&
      bldObjects.length === 0 &&
      nodes.length === 0 &&
      edges === 0 &&
      allQrs === 0 &&
      docIds.size === 0 &&
      appointments === 0,
  };
}

export async function adminSetBuildingStatus(
  adminId: string,
  buildingId: string,
  status: EntityLifecycleStatus,
  reason = '',
): Promise<IndoorBuilding> {
  if (isRemote() && !db.indoor.buildings.some((b) => b.id === buildingId)) {
    await sync(['branches'], 0);
  }
  const bld = db.indoor.buildings.find((b) => b.id === buildingId);
  if (isRemote()) {
    if (!bld) throw new AppError('NOT_FOUND');
    return adminSaveBuilding(adminId, { ...bld, status, is_active: status === 'active' });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  if (!bld) throw new AppError('NOT_FOUND');
  const before = { ...bld };
  const ts = nowIso();
  Object.assign(bld, {
    status,
    is_active: status === 'active',
    archived_at: status === 'archived' ? ts : status === 'active' ? null : (bld.archived_at ?? null),
    deleted_at: status === 'deleted' ? ts : null,
    updated_at: ts,
  });
  recordHistory(bld.branch_id, null, 'set_building_status', adminId, admin.full_name, `Đổi trạng thái tòa nhà ${bld.name} sang ${status}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'set_building_status',
    entityType: 'indoor_building',
    entityId: bld.id,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...bld } as unknown as Record<string, unknown>,
    reason: reason.trim() || `Chuyển trạng thái tòa nhà sang ${status}`,
  });
  await persistAndEmit();
  return { ...bld };
}

export async function adminDeleteBuilding(
  adminId: string,
  buildingId: string,
  mode: 'hard' | 'soft' = 'soft',
  reason = '',
): Promise<{ deleted: true; mode: 'hard' | 'soft' }> {
  if (isRemote()) {
    return rpcWrite<{ deleted: true; mode: 'hard' | 'soft' }>('app_admin_delete_building', {
      p_building_id: buildingId,
      p_mode: mode,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const idx = db.indoor.buildings.findIndex((b) => b.id === buildingId);
  if (idx === -1) throw new AppError('NOT_FOUND');
  const bld = db.indoor.buildings[idx];
  const deps = await adminCheckBuildingDependencies(adminId, buildingId);
  const why = reason.trim() || (mode === 'hard' ? 'Xóa vĩnh viễn tòa nhà trống' : 'Xóa mềm tòa nhà');

  if (mode === 'hard') {
    if (!deps.canHardDelete) throw new AppError('IN_USE');
    db.indoor.buildings.splice(idx, 1);
    recordHistory(bld.branch_id, null, 'delete_building', adminId, admin.full_name, `Xóa vĩnh viễn tòa nhà ${bld.name}`);
    writeAuditLog({
      actorId: adminId,
      actorRole: 'admin',
      action: 'delete_building',
      entityType: 'indoor_building',
      entityId: buildingId,
      beforeData: bld as unknown as Record<string, unknown>,
      afterData: null,
      reason: why,
    });
    await persistAndEmit();
    return { deleted: true, mode: 'hard' };
  }

  const ts = nowIso();
  Object.assign(bld, { status: 'deleted' as EntityLifecycleStatus, is_active: false, deleted_at: ts, updated_at: ts });
  // Keep child floors consistent: archive non-deleted child floors so no orphan active floors remain
  for (const fl of db.indoor.floors) {
    if (fl.building_id === buildingId && resolveFloorStatus(fl) !== 'deleted') {
      fl.status = 'archived';
      fl.is_active = false;
      fl.archived_at = fl.archived_at ?? ts;
      fl.updated_at = ts;
    }
  }
  recordHistory(bld.branch_id, null, 'delete_building', adminId, admin.full_name, `Xóa mềm tòa nhà ${bld.name}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'delete_building',
    entityType: 'indoor_building',
    entityId: buildingId,
    beforeData: null,
    afterData: { status: 'deleted' },
    reason: why,
  });
  await persistAndEmit();
  return { deleted: true, mode: 'soft' };
}

export async function adminSaveFloor(
  adminId: string,
  input: {
    id?: string;
    branch_id: string;
    building_id: string;
    code?: string;
    floor_number: number;
    name: string;
    description?: string;
    width_meters: number;
    height_meters: number;
    ceiling_height_meters?: number;
    reference_image_uri?: string;
    reference_image_opacity?: number;
    reference_scale?: number;
    calibration_unit?: MeasurementUnit;
    pixels_per_meter?: number;
    grid_size_meters?: number;
    verification_status?: 'sample' | 'draft' | 'verified';
    sort_order?: number;
    status?: EntityLifecycleStatus;
    is_active?: boolean;
  },
): Promise<IndoorFloor> {
  if (!input.branch_id?.trim() || !input.building_id?.trim()) {
    throw new AppError('VALIDATION');
  }
  const name = input.name.trim();
  const code = (input.code?.trim() || defaultFloorCode(input.floor_number)).toUpperCase();
  const nextStatus: EntityLifecycleStatus =
    input.status ?? (input.is_active === false ? 'inactive' : 'active');
  const ceilingHeight = input.ceiling_height_meters ?? 3.5;

  if (
    !name ||
    !Number.isInteger(input.floor_number) ||
    !Number.isFinite(input.width_meters) ||
    input.width_meters <= 0 ||
    !Number.isFinite(input.height_meters) ||
    input.height_meters <= 0 ||
    !Number.isFinite(ceilingHeight) ||
    ceilingHeight <= 0
  ) {
    throw new AppError('VALIDATION');
  }

  if (input.id && (db.indoor.objects.some((o) => o.floor_id === input.id &&
    (o.building_id !== input.building_id || o.branch_id !== input.branch_id || o.x + o.width > input.width_meters + 0.05 || o.y + o.height > input.height_meters + 0.05)) ||
    db.indoor.nodes.some((n) => n.floor_id === input.id && (n.x > input.width_meters || n.y > input.height_meters)))) throw new AppError('VALIDATION');
  if (isRemote()) {
    return rpcWrite<IndoorFloor>('app_admin_save_indoor_floor', {
      p_floor: { ...input, code, name, status: nextStatus, is_active: nextStatus === 'active' },
    });
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  // Creating a new floor requires an ACTIVE building; editing allows non-deleted building
  const building = db.indoor.buildings.find((b) => {
    if (b.id !== input.building_id || b.branch_id !== input.branch_id) return false;
    const st = resolveBuildingStatus(b);
    return input.id ? st !== 'deleted' : st === 'active';
  });
  if (!building) throw new AppError('VALIDATION');

  // Unique floor code within the SAME building (other buildings may reuse the same code)
  const dupCode = db.indoor.floors.some(
    (f) =>
      f.building_id === input.building_id &&
      f.id !== input.id &&
      resolveFloorStatus(f) !== 'deleted' &&
      (f.code || defaultFloorCode(f.floor_number)).trim().toUpperCase() === code,
  );
  if (dupCode) throw new AppError('NAME_TAKEN');

  const ts = nowIso();
  if (input.id) {
    const existing = db.indoor.floors.find((f) => f.id === input.id && f.branch_id === input.branch_id);
    if (!existing) throw new AppError('NOT_FOUND');
    Object.assign(existing, {
      building_id: input.building_id,
      code,
      floor_number: input.floor_number,
      name,
      description: (input.description ?? existing.description ?? '').trim(),
      width_meters: input.width_meters,
      height_meters: input.height_meters,
      ceiling_height_meters: ceilingHeight,
      reference_image_uri: input.reference_image_uri ?? existing.reference_image_uri,
      reference_image_opacity: input.reference_image_opacity ?? existing.reference_image_opacity,
      reference_scale: input.reference_scale ?? existing.reference_scale,
      calibration_unit: input.calibration_unit ?? existing.calibration_unit ?? 'm',
      pixels_per_meter:
        input.pixels_per_meter && input.pixels_per_meter > 0
          ? input.pixels_per_meter
          : (existing.pixels_per_meter ?? 20),
      grid_size_meters:
        input.grid_size_meters && input.grid_size_meters > 0
          ? input.grid_size_meters
          : (existing.grid_size_meters ?? 1),
      verification_status: input.verification_status ?? existing.verification_status ?? 'draft',
      sort_order: input.sort_order ?? existing.sort_order,
      status: nextStatus,
      is_active: nextStatus === 'active',
      archived_at: nextStatus === 'archived' ? (existing.archived_at ?? ts) : nextStatus === 'active' ? null : (existing.archived_at ?? null),
      deleted_at: nextStatus === 'deleted' ? (existing.deleted_at ?? ts) : null,
      updated_at: ts,
    });
    recordHistory(input.branch_id, null, 'update_floor', adminId, admin.full_name, `Cập nhật ${name} (${code}) tại ${building.name}`);
    await persistAndEmit();
    return { ...existing };
  }

  const created: IndoorFloor = {
    id: 'fl-' + uid(),
    branch_id: input.branch_id,
    building_id: input.building_id,
    code,
    floor_number: input.floor_number,
    name,
    description: (input.description ?? '').trim(),
    width_meters: input.width_meters,
    height_meters: input.height_meters,
    ceiling_height_meters: ceilingHeight,
    reference_image_uri: input.reference_image_uri ?? '',
    reference_image_opacity: input.reference_image_opacity ?? 0.45,
    reference_scale: input.reference_scale ?? 1,
    calibration_unit: input.calibration_unit ?? 'm',
    pixels_per_meter: input.pixels_per_meter && input.pixels_per_meter > 0 ? input.pixels_per_meter : 20,
    grid_size_meters: input.grid_size_meters && input.grid_size_meters > 0 ? input.grid_size_meters : 1,
    verification_status: input.verification_status ?? 'draft',
    sort_order: input.sort_order ?? input.floor_number,
    status: nextStatus,
    is_active: nextStatus === 'active',
    archived_at: nextStatus === 'archived' ? ts : null,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
  };
  db.indoor.floors.push(created);
  recordHistory(input.branch_id, null, 'create_floor', adminId, admin.full_name, `Tạo ${name} (${code}) tại ${building.name}`);
  await persistAndEmit();
  return { ...created };
}

export async function adminCheckFloorDependencies(
  adminId: string,
  floorId: string,
): Promise<FloorDependencies> {
  if (isRemote()) {
    const raw = await rpc<Partial<FloorDependencies>>('app_admin_check_floor_dependencies', {
      p_floor_id: floorId,
    });
    return {
      rooms: raw.rooms ?? 0,
      objects: raw.objects ?? 0,
      nodes: raw.nodes ?? 0,
      edges: raw.edges ?? 0,
      qrs: raw.qrs ?? 0,
      doctors: raw.doctors ?? 0,
      appointments: raw.appointments ?? 0,
      canHardDelete: Boolean(raw.canHardDelete),
    };
  }
  await delay(30);
  requireAdmin(adminId);
  const flObjects = db.indoor.objects.filter((o) => o.floor_id === floorId);
  const rooms = flObjects.filter((o) => o.object_type === 'room').length;
  const nodes = db.indoor.nodes.filter((n) => n.floor_id === floorId);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = db.indoor.edges.filter((e) => nodeIds.has(e.from_node_id) || nodeIds.has(e.to_node_id)).length;
  const qrs =
    db.indoor.qrLocations.filter((q) => q.floor_id === floorId && q.is_active).length +
    db.locationQrCodes.filter((q) => q.floor_id === floorId && q.status === 'active').length;
  const docIds = new Set<string>();
  for (const o of flObjects) for (const d of o.doctor_ids) docIds.add(d);
  const appointments = db.appointments.filter((a) => docIds.has(a.doctor_id)).length;

  return {
    rooms,
    objects: flObjects.length,
    nodes: nodes.length,
    edges,
    qrs,
    doctors: docIds.size,
    appointments,
    canHardDelete: flObjects.length === 0 && nodes.length === 0 && edges === 0 && qrs === 0 && docIds.size === 0 && appointments === 0,
  };
}

export async function adminSetFloorStatus(
  adminId: string,
  floorId: string,
  status: EntityLifecycleStatus,
  reason = '',
): Promise<IndoorFloor> {
  if (isRemote() && !db.indoor.floors.some((f) => f.id === floorId)) {
    await sync(['branches'], 0);
  }
  const fl = db.indoor.floors.find((f) => f.id === floorId);
  if (isRemote()) {
    if (!fl) throw new AppError('NOT_FOUND');
    return adminSaveFloor(adminId, { ...fl, status, is_active: status === 'active' });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  if (!fl) throw new AppError('NOT_FOUND');
  const before = { ...fl };
  const ts = nowIso();
  Object.assign(fl, {
    status,
    is_active: status === 'active',
    archived_at: status === 'archived' ? ts : status === 'active' ? null : (fl.archived_at ?? null),
    deleted_at: status === 'deleted' ? ts : null,
    updated_at: ts,
  });
  recordHistory(fl.branch_id, null, 'set_floor_status', adminId, admin.full_name, `Đổi trạng thái ${fl.name} sang ${status}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'set_floor_status',
    entityType: 'indoor_floor',
    entityId: fl.id,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...fl } as unknown as Record<string, unknown>,
    reason: reason.trim() || `Chuyển trạng thái tầng sang ${status}`,
  });
  await persistAndEmit();
  return { ...fl };
}

export async function adminDeleteFloor(
  adminId: string,
  floorId: string,
  mode: 'hard' | 'soft' = 'soft',
  reason = '',
): Promise<{ deleted: true; mode: 'hard' | 'soft' }> {
  if (isRemote()) {
    return rpcWrite<{ deleted: true; mode: 'hard' | 'soft' }>('app_admin_delete_floor', {
      p_floor_id: floorId,
      p_mode: mode,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const idx = db.indoor.floors.findIndex((f) => f.id === floorId);
  if (idx === -1) throw new AppError('NOT_FOUND');
  const fl = db.indoor.floors[idx];
  const deps = await adminCheckFloorDependencies(adminId, floorId);
  const why = reason.trim() || (mode === 'hard' ? 'Xóa vĩnh viễn tầng trống' : 'Xóa mềm tầng');

  if (mode === 'hard') {
    if (!deps.canHardDelete) throw new AppError('IN_USE');
    db.indoor.floors.splice(idx, 1);
    recordHistory(fl.branch_id, null, 'delete_floor', adminId, admin.full_name, `Xóa vĩnh viễn ${fl.name}`);
    writeAuditLog({
      actorId: adminId,
      actorRole: 'admin',
      action: 'delete_floor',
      entityType: 'indoor_floor',
      entityId: floorId,
      beforeData: fl as unknown as Record<string, unknown>,
      afterData: null,
      reason: why,
    });
    await persistAndEmit();
    return { deleted: true, mode: 'hard' };
  }

  const ts = nowIso();
  Object.assign(fl, { status: 'deleted' as EntityLifecycleStatus, is_active: false, deleted_at: ts, updated_at: ts });
  recordHistory(fl.branch_id, null, 'delete_floor', adminId, admin.full_name, `Xóa mềm ${fl.name}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'delete_floor',
    entityType: 'indoor_floor',
    entityId: floorId,
    beforeData: null,
    afterData: { status: 'deleted' },
    reason: why,
  });
  await persistAndEmit();
  return { deleted: true, mode: 'soft' };
}

/**
 * Clones a floor's structure & optional map objects/corridors into a valid target building.
 * NEVER copies IDs, QR tokens, appointments, or doctor assignments!
 */
export async function adminCloneFloor(
  adminId: string,
  input: {
    sourceFloorId: string;
    targetBuildingId: string;
    newCode: string;
    newName: string;
    newFloorNumber: number;
    draftVersionId?: string | null;
  },
): Promise<{ floor: IndoorFloor; clonedObjects: number; clonedNodes: number; clonedEdges: number }> {
  await delay(60);
  if (!isRemote()) requireAdmin(adminId);
  const srcFloor = db.indoor.floors.find((f) => f.id === input.sourceFloorId);
  if (!srcFloor) throw new AppError('NOT_FOUND');
  const targetBld = db.indoor.buildings.find(
    (b) => b.id === input.targetBuildingId && resolveBuildingStatus(b) !== 'deleted',
  );
  if (!targetBld) throw new AppError('VALIDATION');

  const newFloor = await adminSaveFloor(adminId, {
    branch_id: targetBld.branch_id,
    building_id: targetBld.id,
    code: input.newCode,
    floor_number: input.newFloorNumber,
    name: input.newName,
    description: srcFloor.description,
    width_meters: srcFloor.width_meters,
    height_meters: srcFloor.height_meters,
    reference_image_uri: srcFloor.reference_image_uri,
    reference_image_opacity: srcFloor.reference_image_opacity,
    reference_scale: srcFloor.reference_scale,
    calibration_unit: srcFloor.calibration_unit,
    pixels_per_meter: srcFloor.pixels_per_meter,
    grid_size_meters: srcFloor.grid_size_meters,
    sort_order: input.newFloorNumber,
    status: 'active',
  });

  let clonedObjects = 0;
  let clonedNodes = 0;
  let clonedEdges = 0;

  if (input.draftVersionId && !isRemote()) {
    const ver = db.indoor.mapVersions.find(
      (v) => v.id === input.draftVersionId && (v.status === 'draft' || v.status === 'saved'),
    );
    if (ver) {
      const srcObjs = db.indoor.objects.filter((o) => o.map_version_id === ver.id && o.floor_id === srcFloor.id);
      const srcNodes = db.indoor.nodes.filter((n) => n.map_version_id === ver.id && n.floor_id === srcFloor.id);
      const srcNodeSet = new Set(srcNodes.map((n) => n.id));
      const srcEdges = db.indoor.edges.filter(
        (e) => e.map_version_id === ver.id && srcNodeSet.has(e.from_node_id) && srcNodeSet.has(e.to_node_id),
      );

      const objMap = new Map<string, string>();
      const nodeMap = new Map<string, string>();
      for (const o of srcObjs) objMap.set(o.id, 'obj-' + uid());
      for (const n of srcNodes) nodeMap.set(n.id, 'n-' + uid());

      for (const o of srcObjs) {
        const newCodeSuffix = o.code ? `${o.code}-${newFloor.code || newFloor.floor_number}` : '';
        db.indoor.objects.push({
          ...o,
          id: objMap.get(o.id)!,
          branch_id: targetBld.branch_id,
          building_id: targetBld.id,
          floor_id: newFloor.id,
          code: newCodeSuffix,
          doctor_ids: [], // Never copy doctor assignments!
          service_tags: [...o.service_tags],
          entry_node_id: o.entry_node_id ? (nodeMap.get(o.entry_node_id) ?? null) : null,
        });
        clonedObjects++;
      }
      for (const n of srcNodes) {
        db.indoor.nodes.push({
          ...n,
          id: nodeMap.get(n.id)!,
          branch_id: targetBld.branch_id,
          building_id: targetBld.id,
          floor_id: newFloor.id,
          room_id: n.room_id ? (objMap.get(n.room_id) ?? null) : null,
        });
        clonedNodes++;
      }
      for (const e of srcEdges) {
        const fromId = nodeMap.get(e.from_node_id);
        const toId = nodeMap.get(e.to_node_id);
        if (!fromId || !toId) continue;
        db.indoor.edges.push({
          ...e,
          id: 'e-' + uid(),
          branch_id: targetBld.branch_id,
          from_node_id: fromId,
          to_node_id: toId,
        });
        clonedEdges++;
      }
      ver.updated_at = nowIso();
      await persistAndEmit();
    }
  }

  return { floor: newFloor, clonedObjects, clonedNodes, clonedEdges };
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
        anchor_key: n.anchor_key ?? n.id,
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

  for (const room of branchRoomCatalog(db.indoor.objects.filter((o) => o.branch_id === branchId), branchVersions)) syncBranchRoom(room);
  recordHistory(branchId, newVerId, 'create_draft', adminId, admin.full_name, `Tạo bản nháp v${nextNumber}`);
  await persistAndEmit();
  return assembleBundle(branchId, createdVersion);
}

/**
 * Replaces the draft/saved contents (objects, nodes, edges, qrLocations) for an editable version only.
 * Transitions `draft` → `saved` when `markSaved !== false`, recording `saved_at` & `saved_by`.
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
    /** When true (default), transitions status to 'saved' (persisted but NOT published). */
    markSaved?: boolean;
  },
): Promise<IndoorMapBundle> {
  const markSaved = payload.markSaved !== false;
  const initial = isRemote() ? await requireVersionBundle(versionId) : null;
  if (initial) {
    const next = { ...initial, objects: payload.objects, nodes: payload.nodes, edges: payload.edges };
    assertIndoorDraftStructure(next);
    if (initial.version.status === 'published' && !validateIndoorMapBundle(next).isValid) throw new AppError('VALIDATION');
  }
  if (isRemote()) {
    const baseArgs = {
      p_version_id: versionId,
      p_expected_updated_at: payload.expectedUpdatedAt ?? null,
      p_objects: payload.objects,
      p_nodes: payload.nodes,
      p_edges: payload.edges,
      p_title: payload.title ?? null,
      p_notes: payload.notes ?? null,
    };
    try {
      await rpcWrite('app_admin_save_indoor_draft', {
        ...baseArgs,
        p_mark_saved: markSaved,
      });
    } catch (error) {
      // Backwards compatibility with live Supabase before Migration 005/007 adds p_mark_saved
      if (error instanceof AppError && error.code === 'SCHEMA_OUTDATED') {
        await rpcWrite('app_admin_save_indoor_draft', baseArgs);
      } else {
        throw error;
      }
    }
    const saved = await requireVersionBundle(versionId);
    const same = <T extends { id: string }>(actual: T[], expected: T[], fields: readonly (keyof T)[]) =>
      actual.length === expected.length && expected.every((item) => { const row = actual.find((a) => a.id === item.id); return row && fields.every((field) => JSON.stringify(row[field] ?? null) === JSON.stringify(item[field] ?? null)); });
    if (!same(saved.objects, payload.objects, ['name', 'code', 'object_type', 'x', 'y', 'width', 'height', 'entry_node_id', 'is_active']) ||
        !same(saved.nodes, payload.nodes, ['x', 'y', 'room_id', 'node_type', 'is_active']) ||
        !same(saved.edges, payload.edges, ['from_node_id', 'to_node_id', 'distance_meters', 'is_open'])) throw new AppError('CONFLICT');
    return saved;
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  if (!['draft', 'saved', 'published'].includes(ver.status)) throw new AppError('INDOOR_VERSION_LOCKED');
  const next = { ...assembleBundle(ver.branch_id, ver), objects: payload.objects, nodes: payload.nodes, edges: payload.edges };
  assertIndoorDraftStructure(next);
  if (ver.status === 'published' && !validateIndoorMapBundle(next).isValid) throw new AppError('VALIDATION');
  if (ver.status === 'published' && db.doctorLocationAssignments.some((a) => a.branch_id === ver.branch_id && a.status === 'active' && !payload.objects.some((o) => o.id === a.room_object_id && o.is_active && o.is_visible && !o.is_restricted))) throw new AppError('IN_USE');
  if (payload.expectedUpdatedAt && payload.expectedUpdatedAt !== ver.updated_at) throw new AppError('CONFLICT');

  const oldRooms = db.indoor.objects.filter((o) => o.map_version_id === versionId && isBranchRoom(o)).map((o) => ({ ...o, metadata: { ...o.metadata } }));
  for (const room of oldRooms.filter((o) => !payload.objects.some((n) => n.id === o.id && isBranchRoom(n)))) {
    const ids = new Set(db.indoor.objects.filter((o) => samePhysicalRoom(o, room)).map((o) => o.id));
    if (db.doctors.some((d) => d.is_active && d.branch_id === room.branch_id &&
        (ids.has(d.room_object_id ?? '') || (d.building_id === room.building_id && d.floor_id === room.floor_id && d.room === room.code))) ||
      db.doctorLocationAssignments.some((a) => a.status === 'active' && ids.has(a.room_object_id ?? ''))) throw new AppError('IN_USE');
  }
  const ts = nowIso();
  if (payload.title !== undefined) ver.title = payload.title.trim() || ver.title;
  if (payload.notes !== undefined) ver.notes = payload.notes.trim();
  if (markSaved && ver.status !== 'published') {
    ver.status = 'saved';
    ver.saved_at = ts;
    ver.saved_by = adminId;
  }
  ver.updated_at = ts;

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
  const remainingNodes = new Set(payload.nodes.map((n) => n.id));
  db.indoor.qrLocations = db.indoor.qrLocations.filter((q) => q.map_version_id !== versionId || remainingNodes.has(q.node_id));
  for (const q of db.locationQrCodes) {
    if (q.map_version_id === versionId && q.status === 'active' && q.node_id && !remainingNodes.has(q.node_id)) {
      q.status = 'revoked'; q.revoked_at = ts; q.updated_at = ts; q.revoke_reason = 'Map anchor removed';
    }
  }
  if (payload.qrLocations) {
    db.indoor.qrLocations = db.indoor.qrLocations.filter((q) => q.map_version_id !== versionId);
    for (const q of payload.qrLocations) {
      db.indoor.qrLocations.push({ ...q, map_version_id: versionId, branch_id: ver.branch_id });
    }
  }

  const roomFields = (o: IndoorMapObject) => JSON.stringify([o.code, o.name, o.department, o.description, o.specialty_id, o.service_tags, o.is_active, o.is_visible, o.is_restricted]);
  for (const room of db.indoor.objects.filter((o) => o.map_version_id === versionId && isBranchRoom(o))) {
    const previous = oldRooms.find((o) => o.id === room.id);
    if (!previous || roomFields(previous) !== roomFields(room)) syncBranchRoom(room, previous ?? room);
  }
  for (const removed of oldRooms.filter((o) => !payload.objects.some((n) => n.id === o.id && isBranchRoom(n)))) {
    syncBranchRoom({ ...removed, is_active: false, is_visible: false, metadata: { ...removed.metadata, catalog_deleted: true } }, removed);
  }
  if (ver.status === 'published') rebindPublishedLocations(assembleBundle(ver.branch_id, ver));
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

function rebindPublishedLocations(bundle: IndoorMapBundle): void {
  for (const assignment of db.doctorLocationAssignments) {
    if (assignment.branch_id !== bundle.branchId || assignment.status !== 'active') continue;
    const room = bundle.objects.find((o) => o.id === assignment.room_object_id) ?? bundle.objects.find((o) =>
      o.floor_id === assignment.floor_id && o.building_id === assignment.building_id && o.code === assignment.room_code && o.is_active && o.is_visible && !o.is_restricted);
    if (!room) throw new AppError('IN_USE');
    assignment.room_object_id = room.id; assignment.room_code = room.code; assignment.room_name = room.name;
    if (assignment.is_primary) {
      const doctor = db.doctors.find((d) => d.id === assignment.doctor_id);
      if (doctor) Object.assign(doctor, { room_object_id: room.id, room: room.code, building_id: room.building_id, floor_id: room.floor_id });
    }
  }
  for (const q of db.locationQrCodes) {
    if (q.branch_id !== bundle.branchId || q.status !== 'active') continue;
    const room = q.room_object_id || q.room_code ? bundle.objects.find((o) => o.id === q.room_object_id) ?? bundle.objects.find((o) =>
      o.code === q.room_code && o.floor_id === q.floor_id && o.building_id === q.building_id && o.is_active && o.is_visible && !o.is_restricted) : null;
    const oldNode = db.indoor.nodes.find((n) => n.id === q.node_id && (!q.map_version_id || n.map_version_id === q.map_version_id));
    const node = room?.entry_node_id ? bundle.nodes.find((n) => n.id === room.entry_node_id && n.is_active) : bundle.nodes.find((n) =>
      n.is_active && (n.id === q.node_id || (oldNode && (n.anchor_key ?? n.id) === (oldNode.anchor_key ?? oldNode.id))));
    if ((q.node_id || q.room_object_id || ['room', 'indoor_location', 'doctor_room', 'reception'].includes(q.qr_type)) && !node) {
      q.status = 'revoked'; q.revoked_at = nowIso(); q.revoke_reason = 'Map anchor removed';
    } else {
      q.map_version_id = bundle.version.id; q.node_id = node?.id ?? null;
      if (room) Object.assign(q, { room_object_id: room.id, room_code: room.code, building_id: room.building_id, floor_id: room.floor_id });
    }
    q.updated_at = nowIso();
  }
  for (const doctor of db.doctors) {
    if (db.doctorLocationAssignments.some((a) => a.doctor_id === doctor.id)) syncDoctorMapObjects(doctor.id);
  }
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
  if (isRemote()) return publishOnServer(versionId, 'editable');
  await delay(60);
  const admin = requireAdmin(adminId);
  const ver = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!ver) throw new AppError('NOT_FOUND');
  if (ver.status !== 'draft' && ver.status !== 'saved') throw new AppError('INDOOR_VERSION_LOCKED');

  const bundle = assembleBundle(ver.branch_id, ver);
  const report = validateIndoorMapBundle(bundle);
  if (!report.isValid) {
    return { published: false, report, version: { ...ver } };
  }

  rebindPublishedLocations(bundle);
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
async function publishOnServer(versionId: string, expected: 'editable' | 'archived') {
  const bundle = await requireVersionBundle(versionId);
  const isOk = expected === 'editable'
    ? bundle.version.status === 'draft' || bundle.version.status === 'saved'
    : bundle.version.status === 'archived';
  if (!isOk) throw new AppError(expected === 'editable' ? 'INDOOR_VERSION_LOCKED' : 'ACTION_NOT_ALLOWED');
  const report = validateIndoorMapBundle(bundle);
  if (!report.isValid) return { published: false, report, version: bundle.version };
  await rpcWrite('app_admin_publish_indoor_map', { p_version_id: versionId, p_expected_updated_at: bundle.version.updated_at });
  return { published: true, report, version: (await requireVersionBundle(versionId)).version };
}

/**
 * Restores a previous version safely by creating a brand-new draft cloned from the old version
 * (and optionally publishing it), preserving full audit trail without mutating historical versions.
 */
export async function adminRestoreVersionAsNew(
  adminId: string,
  sourceVersionId: string,
  options: { publishImmediately?: boolean } = {},
): Promise<{ bundle: IndoorMapBundle; published: boolean }> {
  const source = await adminGetMapVersionBundle(adminId, sourceVersionId);
  if (!source) throw new AppError('NOT_FOUND');
  const cloned = await adminCreateDraftMap(adminId, source.branchId, {
    title: `Khôi phục từ v${source.version.version_number} (${source.version.title})`,
    notes: `Tạo từ phiên bản v${source.version.version_number}`,
    cloneFromVersionId: sourceVersionId,
  });
  if (options.publishImmediately) {
    const pub = await adminPublishMapVersion(adminId, cloned.version.id);
    if (!pub.published) throw new AppError('INDOOR_MAP_INVALID');
    const latest = await adminGetMapVersionBundle(adminId, cloned.version.id);
    return { bundle: latest ?? cloned, published: true };
  }
  return { bundle: cloned, published: false };
}

/** Exports a map version as versioned JSON for backup/transfer. */
export async function adminExportMapJson(adminId: string, versionId: string): Promise<string> {
  const bundle = await adminGetMapVersionBundle(adminId, versionId);
  if (!bundle) throw new AppError('NOT_FOUND');
  return serializeIndoorMapExport(bundle);
}

/**
 * Validates and imports a versioned JSON map into an editable draft/saved version.
 * Rejects malformed, oversized, or broken-reference payloads without mutating the current map!
 */
export async function adminImportMapJson(
  adminId: string,
  versionId: string,
  rawJson: string,
): Promise<IndoorMapBundle> {
  const current = await adminGetMapVersionBundle(adminId, versionId);
  if (!current) throw new AppError('NOT_FOUND');
  if (current.version.status !== 'draft' && current.version.status !== 'saved') {
    throw new AppError('INDOOR_VERSION_LOCKED');
  }
  const allowedFloorIds = new Set(
    db.indoor.floors
      .filter((f) => f.branch_id === current.branchId && resolveFloorStatus(f) !== 'deleted')
      .map((f) => f.id),
  );
  const parsed = parseAndValidateIndoorMapImport(rawJson, allowedFloorIds.size > 0 ? allowedFloorIds : undefined);
  if (!parsed.ok) {
    throw new AppError('VALIDATION');
  }
  return adminSaveDraftContents(adminId, versionId, {
    title: parsed.payload.title || current.version.title,
    notes: parsed.payload.notes || current.version.notes,
    objects: parsed.payload.objects,
    nodes: parsed.payload.nodes,
    edges: parsed.payload.edges,
    expectedUpdatedAt: current.version.updated_at,
    markSaved: true,
  });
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

/** Unpublishes (revokes / suspends) a currently published map version by archiving it safely without losing history. */
export async function adminUnpublishMapVersion(
  adminId: string,
  versionId: string,
  reason = '',
): Promise<IndoorMapVersion> {
  if (isRemote()) {
    return rpcWrite<IndoorMapVersion>('app_admin_unpublish_indoor_map', {
      p_version_id: versionId,
      p_reason: reason.trim(),
    });
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  const target = db.indoor.mapVersions.find((v) => v.id === versionId);
  if (!target) throw new AppError('NOT_FOUND');
  if (target.status !== 'published') throw new AppError('ACTION_NOT_ALLOWED');

  const ts = nowIso();
  const why = reason.trim() || 'Admin thu hồi phiên bản đang xuất bản';
  target.status = 'archived';
  target.archived_at = ts;
  target.updated_at = ts;

  recordHistory(
    target.branch_id,
    target.id,
    'rollback_map',
    adminId,
    admin.full_name,
    `Thu hồi bản chính thức v${target.version_number}: ${why}`,
  );
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'unpublish_indoor_map',
    entityType: 'indoor_map_version',
    entityId: target.id,
    afterData: { status: 'archived', version_number: target.version_number },
    reason: why,
  });

  await persistAndEmit();
  return { ...target };
}

/** Deletes a draft or unreferenced archived map version. Never deletes published versions or versions referenced by active QRs. */
export async function adminDeleteMapVersion(
  adminId: string,
  versionId: string,
  reason = '',
  options: { revokeQrs?: boolean } = {},
): Promise<{ deleted: true; id: string }> {
  if (isRemote()) {
    return rpcWrite<{ deleted: true; id: string }>('app_admin_delete_indoor_version', {
      p_version_id: versionId,
      p_reason: reason.trim(),
      p_revoke_qrs: options.revokeQrs ?? false,
    });
  }
  await delay(60);
  const admin = requireAdmin(adminId);
  const idx = db.indoor.mapVersions.findIndex((v) => v.id === versionId);
  if (idx < 0) throw new AppError('NOT_FOUND');
  const target = db.indoor.mapVersions[idx];
  if (target.status === 'published') throw new AppError('ACTION_NOT_ALLOWED');

  const hasActiveQr = db.locationQrCodes.some(
    (q) => q.map_version_id === versionId && q.status === 'active',
  );
  if (hasActiveQr && !options.revokeQrs) throw new AppError('IN_USE');
  for (const q of db.locationQrCodes) {
    if (q.map_version_id !== versionId) continue;
    if (q.status === 'active') { q.status = 'revoked'; q.revoked_at = nowIso(); q.updated_at = q.revoked_at; q.revoke_reason = reason.trim() || 'Map version deleted'; }
    q.map_version_id = null; q.node_id = null; q.room_object_id = null;
  }
  for (const v of db.indoor.mapVersions) if (v.parent_version_id === versionId) v.parent_version_id = null;
  for (const h of db.indoor.changeHistory) if (h.map_version_id === versionId) h.map_version_id = null;

  const removedRoomIds = new Set(db.indoor.objects.filter((o) => o.map_version_id === versionId).map((o) => o.id));
  const removedAssignments = db.doctorLocationAssignments.filter((a) => removedRoomIds.has(a.room_object_id));
  for (const assignment of removedAssignments) await adminDeleteDoctorLocationAssignment(adminId, assignment.id, reason);
  for (const doctor of db.doctors) if (doctor.room_object_id && removedRoomIds.has(doctor.room_object_id)) Object.assign(doctor, { room_object_id: null, building_id: null, floor_id: null, room: '' });
  db.indoor.mapVersions.splice(idx, 1);
  db.indoor.objects = db.indoor.objects.filter((o) => o.map_version_id !== versionId);
  db.indoor.nodes = db.indoor.nodes.filter((n) => n.map_version_id !== versionId);
  db.indoor.edges = db.indoor.edges.filter((e) => e.map_version_id !== versionId);
  db.indoor.qrLocations = db.indoor.qrLocations.filter((q) => q.map_version_id !== versionId);

  const why = reason.trim() || 'Admin xóa phiên bản không còn sử dụng';
  recordHistory(
    target.branch_id,
    null,
    'save_draft',
    adminId,
    admin.full_name,
    `Xóa phiên bản v${target.version_number} (${target.title}): ${why}`,
  );
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'delete_indoor_map_version',
    entityType: 'indoor_map_version',
    entityId: versionId,
    beforeData: { version_number: target.version_number, title: target.title, status: target.status },
    reason: why,
  });

  await persistAndEmit();
  return { deleted: true, id: versionId };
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

const FLOORPLAN_BUCKET = 'floorplans';

function decodeBase64Bytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/**
 * Uploads a floorplan reference image to Supabase Storage (`floorplans` bucket) and returns
 * the public URL. Never stores base64 payloads inside PostgreSQL tables.
 */
export async function adminUploadFloorplanImage(
  adminId: string,
  branchId: string,
  floorId: string,
  base64: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
): Promise<string> {
  if (!isRemote()) {
    requireAdmin(adminId);
    // In local unit-test / demo mode without Supabase Storage, return a deterministic storage-like URL.
    return `storage://floorplans/${branchId}/${floorId}/${uid()}.jpg`;
  }
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const path = `${branchId}/${floorId}/${uid()}.${ext}`;
  const files = remoteClient().storage.from(FLOORPLAN_BUCKET);
  const { error } = await files.upload(path, decodeBase64Bytes(base64), {
    contentType: mimeType,
    cacheControl: '31536000',
  });
  if (error) throw new AppError(error.name === 'StorageUnknownError' ? 'NETWORK_ERROR' : 'PHOTO_FAILED');
  return files.getPublicUrl(path).data.publicUrl;
}

// ============================================================================
// DOCTOR LOCATION ASSIGNMENTS (Branch -> Building -> Floor -> Published Room)
// ============================================================================

export async function listDoctorLocationAssignments(doctorId?: string): Promise<DoctorLocationAssignment[]> {
  if (isRemote()) {
    await sync(['doctorLocationAssignments'], 40);
  } else {
    await delay(30);
  }
  const list = doctorId
    ? db.doctorLocationAssignments.filter((a) => a.doctor_id === doctorId)
    : db.doctorLocationAssignments;
  return list.map((a) => ({ ...a }));
}

/**
 * Returns a map of `roomObjectId -> RoomAssignedDoctorInfo[]` for every room on a branch's
 * published indoor map. Only public, non-sensitive doctor fields are included.
 */
export async function listPublishedMapRoomDoctors(
  branchId: string,
): Promise<Record<string, RoomAssignedDoctorInfo[]>> {
  await syncPeople();
  if (isRemote()) {
    await sync(['doctorLocationAssignments'], 40);
  }
  const bundle = await getPublishedIndoorMap(branchId);
  if (!bundle) return {};
  const map: Record<string, RoomAssignedDoctorInfo[]> = {};
  for (const obj of bundle.objects) {
    if (obj.object_type !== 'room' && obj.object_type !== 'doctor_office') continue;
    map[obj.id] = getRoomAssignedDoctors(
      obj,
      db.doctors,
      db.profiles,
      db.specialties,
      db.doctorLocationAssignments,
    );
  }
  return map;
}

/** Keeps `db.indoor.objects[*].doctor_ids` strictly consistent with active assignments (no ghost rooms). */
function syncDoctorMapObjects(doctorId: string) {
  const activeRoomIds = new Set(
    db.doctorLocationAssignments
      .filter((a) => a.doctor_id === doctorId && a.status === 'active')
      .map((a) => a.room_object_id),
  );
  const doc = db.doctors.find((d) => d.id === doctorId);
  if (doc?.room_object_id) {
    activeRoomIds.add(doc.room_object_id);
  }

  for (const obj of db.indoor.objects) {
    const hasDoc = obj.doctor_ids.includes(doctorId);
    const shouldHave = activeRoomIds.has(obj.id);
    if (hasDoc && !shouldHave) {
      obj.doctor_ids = obj.doctor_ids.filter((id) => id !== doctorId);
    } else if (!hasDoc && shouldHave) {
      obj.doctor_ids = [...obj.doctor_ids, doctorId];
    }
  }
}

/** Emits in-app notifications to patients with upcoming same-branch appointments when a doctor changes room. */
function notifyUpcomingPatientsOfRoomChange(
  doctorId: string,
  branchId: string,
  roomCode: string,
  floorName: string,
  buildingName: string,
) {
  const doc = db.doctors.find((d) => d.id === doctorId);
  const prof = doc ? db.profiles.find((p) => p.id === doc.profile_id) : undefined;
  const docName = prof?.full_name ?? '';
  const today = clinicDate();
  const slotById = new Map(db.slots.map((s) => [s.id, s]));
  const ts = nowIso();
  const notified = new Set<string>();

  for (const a of db.appointments) {
    if (a.doctor_id !== doctorId) continue;
    if ((a.branch_id ?? branchId) !== branchId) continue;
    if (a.status !== 'pending' && a.status !== 'confirmed') continue;
    const sl = slotById.get(a.slot_id);
    if (!sl || sl.slot_date < today) continue;
    const key = `${a.patient_id}:${a.id}`;
    if (notified.has(key)) continue;
    notified.add(key);
    db.notifications.unshift({
      id: 'notif-' + uid(),
      user_id: a.patient_id,
      channel: 'in_app',
      category: 'doctor_room_changed',
      title: 'Cập nhật phòng khám của bác sĩ',
      body: `BS. ${docName} đã chuyển sang phòng ${roomCode} (${floorName} · ${buildingName}). Vui lòng xem chỉ đường mới trước khi đến khám.`,
      deep_link: `/client/indoor-nav?appointmentId=${a.id}`,
      dedupe_key: `doctor_room_changed:${a.id}:${roomCode}:${ts}`,
      read_at: null,
      created_at: ts,
    });
  }
}

export interface SaveDoctorLocationAssignmentInput {
  id?: string;
  doctor_id: string;
  branch_id: string;
  building_id: string;
  floor_id: string;
  room_object_id: string;
  schedule_note?: string;
  effective_from?: string | null;
  effective_to?: string | null;
  is_primary?: boolean;
  /** When true (default when is_primary=true), deactivates previous primary assignment so doctor never ghosts in old room. */
  replace_primary?: boolean;
  status?: 'active' | 'inactive' | 'archived';
}

/**
 * Admin-only: assigns a doctor to a verified active room on a PUBLISHED indoor map,
 * enforcing Branch -> Building -> Floor -> Room integrity and bidirectionally syncing
 * `doctors`, `doctor_location_assignments`, `indoor_map_objects.doctor_ids`, QR codes, and patient notifications.
 */
export async function adminSaveDoctorLocationAssignment(
  adminId: string,
  input: SaveDoctorLocationAssignmentInput,
): Promise<DoctorLocationAssignment> {
  const isPrimary = Boolean(input.is_primary) || (!isRemote() && (input.status ?? 'active') === 'active' &&
    !db.doctorLocationAssignments.some((a) => a.doctor_id === input.doctor_id && a.id !== input.id && a.is_primary && a.status === 'active'));
  const replacePrimary = input.replace_primary ?? isPrimary;
  if (isRemote()) {
    return rpcWrite<DoctorLocationAssignment>('app_admin_save_doctor_assignment', {
      p_input: {
        ...input,
        schedule_note: input.schedule_note?.trim() ?? '',
        is_primary: isPrimary,
        replace_primary: replacePrimary,
        status: input.status ?? 'active',
      },
    });
  }
  await delay(50);
  requireAdmin(adminId);
  const doctor = db.doctors.find((d) => d.id === input.doctor_id);
  if (!doctor) throw new AppError('NOT_FOUND');

  const branch = db.branches.find((b) => b.id === input.branch_id && (b.status ? b.status === 'active' : b.is_active));
  if (!branch) throw new AppError('VALIDATION');

  const bundle = await getPublishedIndoorMap(input.branch_id);
  const check = validateDoctorLocationHierarchy(
    {
      branchId: input.branch_id,
      buildingId: input.building_id,
      floorId: input.floor_id,
      roomObjectId: input.room_object_id,
    },
    bundle,
  );
  if (!check.ok) {
    throw new AppError('VALIDATION');
  }

  const ts = nowIso();
  const status = input.status ?? 'active';

  if (isPrimary) {
    for (const a of db.doctorLocationAssignments) {
      if (a.doctor_id === input.doctor_id && a.id !== input.id && a.is_primary) {
        a.is_primary = false;
        if (replacePrimary && a.status === 'active') {
          a.status = 'inactive';
        }
        a.updated_at = ts;
      }
    }
  }

  let saved: DoctorLocationAssignment;
  if (input.id) {
    const existing = db.doctorLocationAssignments.find((a) => a.id === input.id && a.doctor_id === input.doctor_id);
    if (!existing) throw new AppError('NOT_FOUND');
    Object.assign(existing, {
      branch_id: input.branch_id,
      building_id: input.building_id,
      floor_id: input.floor_id,
      room_object_id: check.room.id,
      room_code: check.room.code,
      room_name: check.room.name,
      schedule_note: (input.schedule_note ?? existing.schedule_note).trim(),
      effective_from: input.effective_from !== undefined ? input.effective_from : existing.effective_from,
      effective_to: input.effective_to !== undefined ? input.effective_to : existing.effective_to,
      is_primary: isPrimary,
      status,
      updated_at: ts,
    });
    saved = existing;
  } else {
    saved = {
      id: 'dla-' + uid(),
      doctor_id: input.doctor_id,
      branch_id: input.branch_id,
      building_id: input.building_id,
      floor_id: input.floor_id,
      room_object_id: check.room.id,
      room_code: check.room.code,
      room_name: check.room.name,
      schedule_note: (input.schedule_note ?? '').trim(),
      effective_from: input.effective_from ?? null,
      effective_to: input.effective_to ?? null,
      is_primary: isPrimary,
      status,
      created_at: ts,
      updated_at: ts,
    };
    db.doctorLocationAssignments.unshift(saved);
  }

  // Sync primary location onto doctor, published map rooms (removing old ghost rooms!), QR codes & patient alerts
  if (isPrimary && status === 'active') {
    const prevRoomId = doctor.room_object_id ?? '';
    const prevRoom = doctor.room;
    const prevBranch = doctor.branch_id;
    doctor.branch_id = input.branch_id;
    doctor.building_id = input.building_id;
    doctor.floor_id = input.floor_id;
    doctor.room_object_id = check.room.id;
    doctor.room = check.room.code;

    if (prevRoomId !== check.room.id || prevRoom !== doctor.room || prevBranch !== doctor.branch_id) {
      autoRevokeDoctorRoomQrs(doctor.id);
      if (prevRoomId && prevRoomId !== check.room.id) {
        notifyUpcomingPatientsOfRoomChange(
          doctor.id,
          input.branch_id,
          check.room.code,
          check.floor.name,
          check.building.name,
        );
      }
    }
  }

  if (saved.is_primary && saved.status !== 'active') {
    const fallback = db.doctorLocationAssignments.find((a) => a.doctor_id === doctor.id && a.id !== saved.id && a.status === 'active');
    saved.is_primary = false;
    if (fallback) {
      fallback.is_primary = true;
      Object.assign(doctor, { branch_id: fallback.branch_id, building_id: fallback.building_id, floor_id: fallback.floor_id, room_object_id: fallback.room_object_id, room: fallback.room_code });
    } else Object.assign(doctor, { building_id: null, floor_id: null, room_object_id: null, room: '' });
    autoRevokeDoctorRoomQrs(doctor.id);
  }
  // Bidirectional sync on indoor_map_objects.doctor_ids (removes doctor from any old room!)
  syncDoctorMapObjects(doctor.id);

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_doctor_location',
    entityType: 'doctor_location_assignment',
    entityId: saved.id,
    beforeData: null,
    afterData: { ...saved } as unknown as Record<string, unknown>,
    reason: saved.schedule_note || `Phân công phòng ${saved.room_code}`,
  });
  await persistAndEmit();
  return { ...saved };
}

export async function adminDeleteDoctorLocationAssignment(
  adminId: string,
  assignmentId: string,
  reason = '',
): Promise<{ deleted: true }> {
  if (isRemote()) {
    return rpcWrite<{ deleted: true }>('app_admin_delete_doctor_assignment', {
      p_id: assignmentId,
      p_reason: reason.trim(),
    });
  }
  await delay(40);
  requireAdmin(adminId);
  const idx = db.doctorLocationAssignments.findIndex((a) => a.id === assignmentId);
  if (idx === -1) throw new AppError('NOT_FOUND');
  const [removed] = db.doctorLocationAssignments.splice(idx, 1);

  const doctor = db.doctors.find((d) => d.id === removed.doctor_id);
  if (doctor && removed.is_primary) {
    const fallback = db.doctorLocationAssignments.find(
      (a) => a.doctor_id === removed.doctor_id && a.status === 'active',
    );
    if (fallback) {
      fallback.is_primary = true;
      fallback.updated_at = nowIso();
      doctor.branch_id = fallback.branch_id;
      doctor.building_id = fallback.building_id;
      doctor.floor_id = fallback.floor_id;
      doctor.room_object_id = fallback.room_object_id;
      doctor.room = fallback.room_code;
    } else {
      doctor.building_id = null;
      doctor.floor_id = null;
      doctor.room_object_id = null;
      doctor.room = '';
    }
    autoRevokeDoctorRoomQrs(doctor.id);
  }
  syncDoctorMapObjects(removed.doctor_id);

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'delete_doctor_location',
    entityType: 'doctor_location_assignment',
    entityId: assignmentId,
    beforeData: removed as unknown as Record<string, unknown>,
    afterData: null,
    reason: reason.trim() || 'Xóa phân công địa điểm bác sĩ',
  });
  await persistAndEmit();
  return { deleted: true };
}

/**
 * Doctor self-service room change: strictly scoped to the doctor's OWN assigned branch
 * and verified against the branch's PUBLISHED indoor map (enforced by server RPC + local RBAC).
 */
export async function doctorChangeMyRoom(
  userId: string,
  input: { buildingId: string; floorId: string; roomObjectId: string; reason?: string },
): Promise<DoctorLocationAssignment> {
  if (isRemote()) {
    return rpcWrite<DoctorLocationAssignment>('app_doctor_change_my_room', {
      p_building_id: input.buildingId,
      p_floor_id: input.floorId,
      p_room_object_id: input.roomObjectId,
      p_reason: input.reason?.trim() ?? '',
    });
  }
  await delay(50);
  const doctor = db.doctors.find((d) => d.profile_id === userId);
  if (!doctor) throw new AppError('FORBIDDEN');
  if (!doctor.branch_id) throw new AppError('VALIDATION');

  const bundle = await getPublishedIndoorMap(doctor.branch_id);
  const check = validateDoctorLocationHierarchy(
    {
      branchId: doctor.branch_id,
      buildingId: input.buildingId,
      floorId: input.floorId,
      roomObjectId: input.roomObjectId,
    },
    bundle,
  );
  if (!check.ok) throw new AppError('VALIDATION');

  const ts = nowIso();
  const prevRoomId = doctor.room_object_id ?? '';
  for (const a of db.doctorLocationAssignments) {
    if (a.doctor_id === doctor.id && a.is_primary && a.status === 'active') {
      a.is_primary = false;
      a.status = 'inactive';
      a.updated_at = ts;
    }
  }

  const saved: DoctorLocationAssignment = {
    id: 'dla-' + uid(),
    doctor_id: doctor.id,
    branch_id: doctor.branch_id,
    building_id: input.buildingId,
    floor_id: input.floorId,
    room_object_id: check.room.id,
    room_code: check.room.code,
    room_name: check.room.name,
    schedule_note: input.reason?.trim() || 'Bác sĩ cập nhật phòng khám trong chi nhánh',
    effective_from: null,
    effective_to: null,
    is_primary: true,
    status: 'active',
    created_at: ts,
    updated_at: ts,
  };
  db.doctorLocationAssignments.unshift(saved);

  doctor.building_id = input.buildingId;
  doctor.floor_id = input.floorId;
  doctor.room_object_id = check.room.id;
  doctor.room = check.room.code;

  if (prevRoomId !== check.room.id) {
    autoRevokeDoctorRoomQrs(doctor.id);
    if (prevRoomId) {
      notifyUpcomingPatientsOfRoomChange(
        doctor.id,
        doctor.branch_id,
        check.room.code,
        check.floor.name,
        check.building.name,
      );
    }
  }

  syncDoctorMapObjects(doctor.id);

  writeAuditLog({
    actorId: userId,
    actorRole: 'doctor',
    action: 'update_doctor_location',
    entityType: 'doctor_location_assignment',
    entityId: saved.id,
    beforeData: { room_object_id: prevRoomId } as Record<string, unknown>,
    afterData: { ...saved } as unknown as Record<string, unknown>,
    reason: saved.schedule_note,
  });
  await persistAndEmit();
  return { ...saved };
}
