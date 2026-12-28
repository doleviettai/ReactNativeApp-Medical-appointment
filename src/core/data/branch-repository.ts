/**
 * Centralized Clinic Branch Catalog, Dynamic Location Management, Versioning, Audit History,
 * Geocoding, Routing Provider Adapter, and Travel Reminders (R5: pure TS).
 */
import { env } from '../config/env';
import {
  buildTravelReminderPlan,
  DEFAULT_GPS_SETTINGS,
  estimateTravelFallback,
  filterAndSortBranches,
  haversineDistanceKm,
  isNewerBranchVersion,
  isValidCoordinates,
  parseNominatimItem,
  parseNominatimSearchResults,
  validateGpsSettingsPatch,
  type Coordinates,
  type GeocodedPlace,
  type NominatimRawItem,
  type RouteEstimate,
} from '../domain/geo-rules';
import {
  DEFAULT_OSRM_BASE_URL,
  parseOsrmRoute,
  type NavigationRoute,
  type OsrmResponseRaw,
} from '../domain/navigation-rules';
import type {
  AppNotification,
  Branch,
  BranchDependencies,
  BranchLocationHistory,
  BranchSuspendAppointmentAction,
  EntityLifecycleStatus,
  GpsRoutingProfile,
  GpsSettings,
} from '../domain/types';
import { AppError } from '../errors';
import { clinicDate } from '../utils/format';
import { isRemote, rpc, rpcWrite, sync } from './remote';
import { db, delay, emitChange, enqueueNotification, nowIso, requireAdmin, uid, writeAuditLog } from './store';

export const DEFAULT_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

export interface BranchFilter {
  specialtyId?: string;
  doctorId?: string;
  includeInactive?: boolean;
  includeDeleted?: boolean;
  status?: EntityLifecycleStatus | 'all';
  query?: string;
  city?: string;
  district?: string;
  userCoords?: Coordinates | null;
  maxDistanceKm?: number | null;
}

export interface BranchSaveInput {
  id?: string;
  code?: string;
  name: string;
  address: string;
  country?: string;
  city?: string;
  district?: string;
  description?: string;
  avatar_url?: string;
  latitude: number | null;
  longitude: number | null;
  phone: string;
  emergency_phone: string;
  operating_hours: string;
  contact_email: string;
  status?: EntityLifecycleStatus;
  is_active: boolean;
  expected_location_version?: number;
  reason?: string;
}

export function resolveBranchStatus(b: Pick<Branch, 'status' | 'is_active'>): EntityLifecycleStatus {
  if (b.status) return b.status;
  return b.is_active ? 'active' : 'inactive';
}

export interface BranchSyncSnapshot {
  branches: Branch[];
  history: BranchLocationHistory[];
  syncedAt: string;
}

type BranchPersistListener = (snapshot: BranchSyncSnapshot) => void | Promise<void>;
let persistListener: BranchPersistListener | null = null;

/**
 * Registers a platform persistence & realtime broadcast hook (e.g. IndexedDB + BroadcastChannel on Web,
 * persistent storage on Native, or Supabase Realtime) without coupling pure `src/core` to platform APIs.
 */
export function registerBranchPersistListener(listener: BranchPersistListener | null): void {
  persistListener = listener;
}

export function getBranchSyncSnapshot(): BranchSyncSnapshot {
  return {
    branches: db.branches.map((b) => ({ ...b })),
    history: db.branchLocationHistory.map((h) => ({ ...h })),
    syncedAt: nowIso(),
  };
}

/**
 * Merges incoming centralized branch records using `location_version` and `updated_at`
 * so stale cache data NEVER overwrites newer clinic coordinates.
 * Immediately emits change notifications so active Admin/Doctor/Patient views update in real time.
 */
export function applySyncedBranchSnapshot(snapshot: Partial<BranchSyncSnapshot>): boolean {
  // The server is the only source of branches; device snapshots exist for the demo data.
  if (isRemote()) return false;
  let changed = false;

  if (Array.isArray(snapshot.branches)) {
    for (const incoming of snapshot.branches) {
      if (!incoming || typeof incoming.id !== 'string' || !incoming.name?.trim() || !incoming.address?.trim()) {
        continue;
      }
      if (incoming.latitude !== null || incoming.longitude !== null) {
        if (!isValidCoordinates(incoming.latitude, incoming.longitude)) continue;
      }
      const idx = db.branches.findIndex((b) => b.id === incoming.id);
      if (idx === -1) {
        db.branches.push({
          ...incoming,
          city: incoming.city ?? '',
          district: incoming.district ?? '',
          location_version: Math.max(1, Number(incoming.location_version) || 1),
          updated_by: incoming.updated_by ?? null,
        });
        changed = true;
      } else if (isNewerBranchVersion(incoming, db.branches[idx])) {
        db.branches[idx] = {
          ...incoming,
          city: incoming.city ?? '',
          district: incoming.district ?? '',
          location_version: Math.max(1, Number(incoming.location_version) || 1),
          updated_by: incoming.updated_by ?? null,
        };
        changed = true;
      }
    }
  }

  if (Array.isArray(snapshot.history)) {
    const existingIds = new Set(db.branchLocationHistory.map((h) => h.id));
    for (const h of snapshot.history) {
      if (h && typeof h.id === 'string' && !existingIds.has(h.id)) {
        db.branchLocationHistory.push({ ...h });
        existingIds.add(h.id);
        changed = true;
      }
    }
    if (changed) {
      db.branchLocationHistory.sort((a, b) => b.changed_at.localeCompare(a.changed_at));
    }
  }

  if (changed) {
    emitChange();
  }
  return changed;
}

export async function listBranches(filter: BranchFilter = {}): Promise<Branch[]> {
  await sync(['branches', 'doctors'], 60);
  let allowedBranchIds: Set<string> | null = null;

  if (filter.doctorId) {
    const doc = db.doctors.find((d) => d.id === filter.doctorId);
    allowedBranchIds = new Set(doc?.branch_id ? [doc.branch_id] : []);
  } else if (filter.specialtyId) {
    allowedBranchIds = new Set(
      db.doctors
        .filter((d) => d.is_active && d.specialty_id === filter.specialtyId && d.branch_id)
        .map((d) => d.branch_id!),
    );
  }

  const scoped = db.branches
    .filter((b) => {
      const st = resolveBranchStatus(b);
      if (!filter.includeDeleted && st === 'deleted') return false;
      if (filter.status && filter.status !== 'all') return st === filter.status;
      return filter.includeInactive ? true : st === 'active';
    })
    .filter((b) => (allowedBranchIds ? allowedBranchIds.has(b.id) : true));

  const filtered = filterAndSortBranches(scoped, {
    query: filter.query,
    city: filter.city,
    district: filter.district,
    userCoords: filter.userCoords,
    maxDistanceKm: filter.maxDistanceKm,
  });

  return filtered.map((item) => ({ ...item.branch }));
}

export async function getBranchById(branchId: string): Promise<Branch | null> {
  await sync(['branches'], 40);
  const found = db.branches.find((b) => b.id === branchId);
  return found ? { ...found } : null;
}

/** Returns the centralized branch assigned to a doctor (always reflects Admin's latest coordinates). */
export async function getBranchForDoctor(userId: string): Promise<Branch | null> {
  await sync(['branches', 'doctors'], 40);
  const doc = db.doctors.find((d) => d.profile_id === userId || d.id === userId);
  if (!doc?.branch_id) return null;
  const found = db.branches.find((b) => b.id === doc.branch_id);
  return found ? { ...found } : null;
}

/** Returns the centralized branch linked to a specific appointment. */
export async function getBranchForAppointment(appointmentId: string): Promise<Branch | null> {
  await sync(['branches', 'doctors', 'appointments'], 40);
  const appt = db.appointments.find((a) => a.id === appointmentId);
  if (!appt) return null;
  const doc = db.doctors.find((d) => d.id === appt.doctor_id);
  const branchId = appt.branch_id ?? doc?.branch_id;
  if (!branchId) return null;
  const found = db.branches.find((b) => b.id === branchId);
  return found ? { ...found } : null;
}

/**
 * Admin-only mutation to create or update a clinic branch location.
 * - Enforces `requireAdmin(adminId)` (non-admins throw `FORBIDDEN`).
 * - Validates address and coordinates strictly (rejects invalid/missing/Null Island coords).
 * - Never overwrites other branches.
 * - Increments `location_version`, updates `updated_at` & `updated_by`.
 * - Records immutable `BranchLocationHistory` + `auditLogs` entry.
 * - Persists and broadcasts realtime update to all connected views/tabs.
 */
export async function adminSaveBranch(adminId: string, input: BranchSaveInput): Promise<Branch> {
  const name = input.name.trim();
  const address = input.address.trim();
  const normalizedCode = (input.code ?? '').trim().toUpperCase();
  const nextStatus: EntityLifecycleStatus = input.status ?? (input.is_active ? 'active' : 'inactive');

  if (!name || !address) throw new AppError('VALIDATION');
  if (input.latitude === null || input.longitude === null || !isValidCoordinates(input.latitude, input.longitude)) {
    throw new AppError('INVALID_COORDINATES');
  }
  if (normalizedCode) {
    const duplicate = db.branches.some(
      (b) => b.id !== input.id && resolveBranchStatus(b) !== 'deleted' && (b.code ?? '').trim().toUpperCase() === normalizedCode,
    );
    if (duplicate) throw new AppError('NAME_TAKEN');
  }

  if (isRemote()) {
    const { reason: changeReason, ...branch } = input;
    return rpcWrite<Branch>('app_admin_save_branch', {
      p_branch: {
        ...branch,
        code: normalizedCode,
        name,
        address,
        status: nextStatus,
        is_active: nextStatus === 'active',
      },
      p_reason: changeReason ?? '',
    });
  }
  await delay(120);
  const adminProfile = requireAdmin(adminId);
  const city = (input.city ?? '').trim();
  const district = (input.district ?? '').trim();
  const reason = (input.reason ?? '').trim();

  const lat = Math.round(input.latitude * 1_000_000) / 1_000_000;
  const lng = Math.round(input.longitude * 1_000_000) / 1_000_000;
  const ts = nowIso();

  if (input.id) {
    const existing = db.branches.find((b) => b.id === input.id);
    if (!existing) throw new AppError('NOT_FOUND');
    if (
      input.expected_location_version !== undefined &&
      existing.location_version !== input.expected_location_version
    ) {
      throw new AppError('CONFLICT');
    }
    const before = { ...existing };
    const nextVersion = (existing.location_version || 1) + 1;

    Object.assign(existing, {
      code: (input.code ?? existing.code ?? '').trim().toUpperCase(),
      name,
      address,
      country: (input.country ?? existing.country ?? 'Việt Nam').trim() || 'Việt Nam',
      city,
      district,
      description: (input.description ?? existing.description ?? '').trim(),
      avatar_url: (input.avatar_url ?? existing.avatar_url ?? '').trim(),
      latitude: lat,
      longitude: lng,
      phone: input.phone.trim(),
      emergency_phone: input.emergency_phone.trim(),
      operating_hours: input.operating_hours.trim(),
      contact_email: input.contact_email.trim(),
      status: nextStatus,
      is_active: nextStatus === 'active',
      archived_at: nextStatus === 'archived' ? (existing.archived_at ?? ts) : nextStatus === 'active' ? null : existing.archived_at ?? null,
      deleted_at: nextStatus === 'deleted' ? (existing.deleted_at ?? ts) : null,
      location_version: nextVersion,
      updated_by: adminId,
      updated_at: ts,
    });

    const historyEntry: BranchLocationHistory = {
      id: 'blh-' + uid(),
      branch_id: existing.id,
      branch_name: existing.name,
      changed_by: adminId,
      changed_by_name: adminProfile.full_name,
      changed_at: ts,
      old_address: before.address,
      new_address: existing.address,
      old_city: before.city,
      new_city: existing.city,
      old_district: before.district,
      new_district: existing.district,
      old_latitude: before.latitude,
      old_longitude: before.longitude,
      new_latitude: lat,
      new_longitude: lng,
      old_version: before.location_version || 1,
      new_version: nextVersion,
      reason: reason || 'Cập nhật vị trí phòng khám',
    };
    db.branchLocationHistory.unshift(historyEntry);

    writeAuditLog({
      actorId: adminId,
      actorRole: 'admin',
      action: 'update_branch',
      entityType: 'branch',
      entityId: existing.id,
      beforeData: before as unknown as Record<string, unknown>,
      afterData: { ...existing } as unknown as Record<string, unknown>,
      reason: historyEntry.reason,
    });

    emitChange();
    if (persistListener) {
      await persistListener(getBranchSyncSnapshot());
    }
    return { ...existing };
  }

  const created: Branch = {
    id: 'b-' + uid(),
    code: (input.code ?? '').trim().toUpperCase(),
    name,
    address,
    country: (input.country ?? 'Việt Nam').trim() || 'Việt Nam',
    city,
    district,
    description: (input.description ?? '').trim(),
    avatar_url: (input.avatar_url ?? '').trim(),
    latitude: lat,
    longitude: lng,
    phone: input.phone.trim(),
    emergency_phone: input.emergency_phone.trim(),
    operating_hours: input.operating_hours.trim(),
    contact_email: input.contact_email.trim(),
    status: nextStatus,
    is_active: nextStatus === 'active',
    archived_at: nextStatus === 'archived' ? ts : null,
    deleted_at: null,
    location_version: 1,
    updated_by: adminId,
    created_at: ts,
    updated_at: ts,
  };
  db.branches.push(created);

  const historyEntry: BranchLocationHistory = {
    id: 'blh-' + uid(),
    branch_id: created.id,
    branch_name: created.name,
    changed_by: adminId,
    changed_by_name: adminProfile.full_name,
    changed_at: ts,
    old_address: '',
    new_address: created.address,
    old_city: '',
    new_city: created.city,
    old_district: '',
    new_district: created.district,
    old_latitude: null,
    old_longitude: null,
    new_latitude: lat,
    new_longitude: lng,
    old_version: 0,
    new_version: 1,
    reason: reason || 'Tạo chi nhánh mới',
  };
  db.branchLocationHistory.unshift(historyEntry);

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_branch',
    entityType: 'branch',
    entityId: created.id,
    beforeData: null,
    afterData: { ...created } as unknown as Record<string, unknown>,
    reason: historyEntry.reason,
  });

  emitChange();
  if (persistListener) {
    await persistListener(getBranchSyncSnapshot());
  }
  return { ...created };
}

/** Admin-only: checks all dependent records before suspending or deleting a branch. */
export async function adminCheckBranchDependencies(
  adminId: string,
  branchId: string,
): Promise<BranchDependencies> {
  if (isRemote()) {
    return rpc<BranchDependencies>('app_admin_check_branch_dependencies', { p_branch_id: branchId });
  }
  await delay(40);
  requireAdmin(adminId);
  const today = clinicDate();
  const buildings = db.indoor.buildings.filter((b) => b.branch_id === branchId && (b.status ?? (b.is_active ? 'active' : 'inactive')) !== 'deleted').length;
  const floors = db.indoor.floors.filter((f) => f.branch_id === branchId && (f.status ?? (f.is_active ? 'active' : 'inactive')) !== 'deleted').length;
  const rooms = db.indoor.objects.filter((o) => o.branch_id === branchId && o.object_type === 'room' && o.is_active).length;
  const doctors = db.doctors.filter((d) => d.branch_id === branchId).length;
  const branchAppts = db.appointments.filter((a) => {
    const doc = db.doctors.find((d) => d.id === a.doctor_id);
    return (a.branch_id ?? doc?.branch_id) === branchId;
  });
  const appointments = branchAppts.length;
  const slotById = new Map(db.slots.map((s) => [s.id, s]));
  const futureAppointments = branchAppts.filter((a) => {
    if (a.status !== 'pending' && a.status !== 'confirmed') return false;
    const sl = slotById.get(a.slot_id);
    return sl ? sl.slot_date >= today : false;
  }).length;
  const apptIdSet = new Set(branchAppts.map((a) => a.id));
  const prescriptions = db.prescriptions.filter((p) => apptIdSet.has(p.appointment_id)).length;
  const qrs =
    db.locationQrCodes.filter((q) => q.branch_id === branchId && q.status === 'active').length +
    db.indoor.qrLocations.filter((q) => q.branch_id === branchId && q.is_active).length;
  const publishedMaps = db.indoor.mapVersions.filter((v) => v.branch_id === branchId && v.status === 'published').length;

  return {
    buildings,
    floors,
    rooms,
    doctors,
    appointments,
    futureAppointments,
    prescriptions,
    qrs,
    publishedMaps,
    canHardDelete:
      buildings === 0 &&
      floors === 0 &&
      rooms === 0 &&
      doctors === 0 &&
      appointments === 0 &&
      prescriptions === 0 &&
      qrs === 0 &&
      publishedMaps === 0,
    canSoftDelete: futureAppointments === 0,
  };
}

/**
 * Admin-only: transitions a branch's lifecycle status (`draft` | `active` | `inactive` | `archived` | `deleted`).
 * When suspending/archiving a branch with future appointments, NEVER auto-cancels unless `appointmentAction === 'cancel'`
 * is explicitly confirmed by Admin. Supports `keep`, `transfer`, `notify`, or `cancel`.
 */
export async function adminSetBranchStatus(
  adminId: string,
  branchId: string,
  status: EntityLifecycleStatus,
  options: {
    reason?: string;
    appointmentAction?: BranchSuspendAppointmentAction;
    targetBranchId?: string | null;
  } = {},
): Promise<{ branch: Branch; affectedAppointments: number }> {
  const action: BranchSuspendAppointmentAction = options.appointmentAction ?? 'keep';
  const reason = (options.reason ?? '').trim() || `Chuyển trạng thái chi nhánh sang ${status}`;

  if (isRemote()) {
    const res = await rpcWrite<Branch | { branch: Branch; affectedAppointments?: number }>('app_admin_set_branch_status', {
      p_branch_id: branchId,
      p_status: status,
      p_reason: reason,
      p_appointment_action: action,
      p_target_branch_id: options.targetBranchId ?? null,
    });
    if (res && 'branch' in res) {
      return { branch: res.branch, affectedAppointments: res.affectedAppointments ?? 0 };
    }
    return { branch: res as Branch, affectedAppointments: 0 };
  }

  await delay(60);
  requireAdmin(adminId);
  const branch = db.branches.find((b) => b.id === branchId);
  if (!branch) throw new AppError('NOT_FOUND');

  const today = clinicDate();
  const slotById = new Map(db.slots.map((s) => [s.id, s]));
  const futureAppts = db.appointments.filter((a) => {
    const doc = db.doctors.find((d) => d.id === a.doctor_id);
    if ((a.branch_id ?? doc?.branch_id) !== branchId) return false;
    if (a.status !== 'pending' && a.status !== 'confirmed') return false;
    const sl = slotById.get(a.slot_id);
    return sl ? sl.slot_date >= today : false;
  });

  const ts = nowIso();
  if ((status === 'inactive' || status === 'archived') && futureAppts.length > 0) {
    if (action === 'transfer') {
      const target = db.branches.find(
        (b) => b.id === options.targetBranchId && b.id !== branchId && resolveBranchStatus(b) === 'active',
      );
      if (!target) throw new AppError('VALIDATION');
      for (const a of futureAppts) {
        a.branch_id = target.id;
        a.updated_at = ts;
        enqueueNotification({
          userId: a.patient_id,
          channel: 'in_app',
          category: 'appointment_rescheduled',
          title: 'Lịch hẹn được chuyển chi nhánh',
          body: `Chi nhánh ${branch.name} tạm ngưng hoạt động. Lịch hẹn của bạn đã được chuyển sang ${target.name} (${target.address}).`,
          deepLink: '/client/appointments',
          dedupeKey: `branch-transfer-${a.id}-${target.id}`,
        });
      }
    } else if (action === 'notify') {
      for (const a of futureAppts) {
        enqueueNotification({
          userId: a.patient_id,
          channel: 'in_app',
          category: 'doctor_absence',
          title: 'Thông báo tạm ngưng chi nhánh',
          body: `Chi nhánh ${branch.name} tạm ngưng hoạt động (${reason}). Vui lòng liên hệ phòng khám để được hỗ trợ điều phối lịch hẹn.`,
          deepLink: '/client/appointments',
          dedupeKey: `branch-suspend-notify-${a.id}-${ts.slice(0, 10)}`,
        });
      }
    } else if (action === 'cancel') {
      for (const a of futureAppts) {
        a.status = 'cancelled';
        a.cancel_reason = reason;
        a.updated_at = ts;
        const sl = slotById.get(a.slot_id);
        if (sl) sl.is_booked = false;
        enqueueNotification({
          userId: a.patient_id,
          channel: 'in_app',
          category: 'appointment_cancelled',
          title: 'Lịch hẹn đã hủy do tạm ngưng chi nhánh',
          body: `Chi nhánh ${branch.name} tạm ngưng hoạt động. Lý do: ${reason}.`,
          deepLink: '/client/appointments',
          dedupeKey: `branch-suspend-cancel-${a.id}`,
        });
      }
    }
    // action === 'keep' deliberately preserves all existing appointments untouched.
  }

  const before = { ...branch };
  Object.assign(branch, {
    status,
    is_active: status === 'active',
    archived_at: status === 'archived' ? ts : status === 'active' ? null : (branch.archived_at ?? null),
    deleted_at: status === 'deleted' ? ts : null,
    location_version: (branch.location_version || 1) + 1,
    updated_by: adminId,
    updated_at: ts,
  });

  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'set_branch_status',
    entityType: 'branch',
    entityId: branch.id,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...branch } as unknown as Record<string, unknown>,
    reason,
  });

  emitChange();
  if (persistListener) await persistListener(getBranchSyncSnapshot());
  return { branch: { ...branch }, affectedAppointments: futureAppts.length };
}

/**
 * Admin-only: safely deletes a branch.
 * - `hard`: allowed ONLY when zero dependencies exist (no buildings, floors, rooms, doctors, appointments, prescriptions, QRs, published maps).
 * - `soft`: allowed when no future active appointments exist; preserves all historical records.
 */
export async function adminDeleteBranch(
  adminId: string,
  branchId: string,
  mode: 'hard' | 'soft' = 'soft',
  reason = '',
): Promise<{ deleted: true; mode: 'hard' | 'soft' }> {
  if (isRemote()) {
    return rpcWrite<{ deleted: true; mode: 'hard' | 'soft' }>('app_admin_delete_branch', {
      p_branch_id: branchId,
      p_mode: mode,
      p_reason: reason.trim(),
    });
  }
  await delay(60);
  requireAdmin(adminId);
  const idx = db.branches.findIndex((b) => b.id === branchId);
  if (idx === -1) throw new AppError('NOT_FOUND');

  const deps = await adminCheckBranchDependencies(adminId, branchId);
  const why = reason.trim() || (mode === 'hard' ? 'Xóa vĩnh viễn chi nhánh trống' : 'Xóa mềm chi nhánh');

  if (mode === 'hard') {
    if (!deps.canHardDelete) throw new AppError('IN_USE');
    const [removed] = db.branches.splice(idx, 1);
    writeAuditLog({
      actorId: adminId,
      actorRole: 'admin',
      action: 'delete_branch',
      entityType: 'branch',
      entityId: branchId,
      beforeData: removed as unknown as Record<string, unknown>,
      afterData: null,
      reason: why,
    });
    emitChange();
    if (persistListener) await persistListener(getBranchSyncSnapshot());
    return { deleted: true, mode: 'hard' };
  }

  if (!deps.canSoftDelete) throw new AppError('IN_USE');
  const branch = db.branches[idx];
  const before = { ...branch };
  const ts = nowIso();
  Object.assign(branch, {
    status: 'deleted' as EntityLifecycleStatus,
    is_active: false,
    deleted_at: ts,
    location_version: (branch.location_version || 1) + 1,
    updated_by: adminId,
    updated_at: ts,
  });
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'delete_branch',
    entityType: 'branch',
    entityId: branchId,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...branch } as unknown as Record<string, unknown>,
    reason: why,
  });
  emitChange();
  if (persistListener) await persistListener(getBranchSyncSnapshot());
  return { deleted: true, mode: 'soft' };
}

/** Admin-only audit history of clinic location updates. */
export async function adminListBranchLocationHistory(
  adminId: string,
  branchId?: string,
): Promise<BranchLocationHistory[]> {
  await sync(['profiles', 'branchHistory'], 60);
  requireAdmin(adminId);
  return db.branchLocationHistory
    .filter((h) => (branchId ? h.branch_id === branchId : true))
    .map((h) => ({ ...h }));
}

/** Admin-only: restores a branch's address and coordinates from a historical snapshot. */
export async function adminRestoreBranchLocation(
  adminId: string,
  historyId: string,
  reason = '',
): Promise<Branch> {
  if (isRemote()) {
    return rpcWrite<Branch>('app_admin_restore_branch_history', {
      p_history_id: Number(historyId),
      p_reason: reason.trim(),
    });
  }
  await delay(80);
  const adminProfile = requireAdmin(adminId);
  const entry = db.branchLocationHistory.find((h) => h.id === historyId);
  if (!entry) throw new AppError('NOT_FOUND');
  const branch = db.branches.find((b) => b.id === entry.branch_id);
  if (!branch) throw new AppError('NOT_FOUND');

  const before = { ...branch };
  const ts = nowIso();
  const nextVersion = (branch.location_version || 1) + 1;
  Object.assign(branch, {
    address: entry.new_address,
    city: entry.new_city,
    district: entry.new_district,
    latitude: entry.new_latitude,
    longitude: entry.new_longitude,
    location_version: nextVersion,
    updated_by: adminId,
    updated_at: ts,
  });

  const restoredHistory: BranchLocationHistory = {
    id: 'blh-' + uid(),
    branch_id: branch.id,
    branch_name: branch.name,
    changed_by: adminId,
    changed_by_name: adminProfile.full_name,
    changed_at: ts,
    old_address: before.address,
    new_address: branch.address,
    old_city: before.city,
    new_city: branch.city,
    old_district: before.district,
    new_district: branch.district,
    old_latitude: before.latitude,
    old_longitude: before.longitude,
    new_latitude: entry.new_latitude,
    new_longitude: entry.new_longitude,
    old_version: before.location_version || 1,
    new_version: nextVersion,
    reason: reason.trim() || `Khôi phục vị trí từ phiên bản v${entry.new_version}`,
  };
  db.branchLocationHistory.unshift(restoredHistory);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_branch',
    entityType: 'branch',
    entityId: branch.id,
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...branch } as unknown as Record<string, unknown>,
    reason: restoredHistory.reason,
  });
  emitChange();
  if (persistListener) await persistListener(getBranchSyncSnapshot());
  return { ...branch };
}

/** Reads the current Admin-managed GPS business configuration from Supabase/store. */
export async function getGpsSettings(): Promise<GpsSettings> {
  await sync(['gpsSettings'], 40);
  return { ...DEFAULT_GPS_SETTINGS, ...db.gpsSettings };
}

/** Admin-only: updates GPS business configuration within safe operational bounds. */
export async function adminUpdateGpsSettings(
  adminId: string,
  patch: Partial<Omit<GpsSettings, 'id' | 'updated_by' | 'updated_at'>>,
): Promise<GpsSettings> {
  const check = validateGpsSettingsPatch(patch);
  if (!check.ok) throw new AppError('VALIDATION');

  if (isRemote()) {
    return rpcWrite<GpsSettings>('app_admin_update_gps_settings', { p_patch: patch });
  }
  await delay(60);
  requireAdmin(adminId);
  const before = { ...db.gpsSettings };
  db.gpsSettings = {
    ...DEFAULT_GPS_SETTINGS,
    ...db.gpsSettings,
    ...patch,
    updated_by: adminId,
    updated_at: nowIso(),
  };
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_gps_settings',
    entityType: 'gps_settings',
    entityId: 'default',
    beforeData: before as unknown as Record<string, unknown>,
    afterData: { ...db.gpsSettings } as unknown as Record<string, unknown>,
    reason: 'Cập nhật cấu hình GPS',
  });
  emitChange();
  return { ...db.gpsSettings };
}

export type GeocodeResult =
  | { ok: true; places: GeocodedPlace[] }
  | { ok: false; errorCode: 'OFFLINE' | 'EMPTY_QUERY' | 'TIMEOUT' | 'ABORTED' | 'PROVIDER_UNAVAILABLE' };

/** Creates a combined timeout + external AbortSignal controller (pure TS, works on Web/RN/Node). */
function createLinkedAbortController(externalSignal?: AbortSignal, timeoutMs = 10_000): {
  signal: AbortSignal | undefined;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  if (typeof AbortController === 'undefined') {
    return { signal: externalSignal, didTimeout: () => false, cleanup: () => {} };
  }
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * Searches real addresses using OpenStreetMap Nominatim (or backend geocoding proxy if configured).
 * Never exposes provider API keys on the client and never fabricates results on error.
 */
export async function searchAddresses(
  query: string,
  options: { fetchImpl?: typeof fetch; baseUrl?: string; isOnline?: boolean; limit?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<GeocodeResult> {
  const q = query.trim();
  if (!q) return { ok: false, errorCode: 'EMPTY_QUERY' };
  if (options.isOnline === false) return { ok: false, errorCode: 'OFFLINE' };

  const baseUrl = ((options.baseUrl ?? env.geocodingApiUrl) || DEFAULT_NOMINATIM_BASE_URL).trim().replace(/\/$/, '');
  const limit = Math.max(1, Math.min(8, options.limit ?? 5));
  const url = `${baseUrl}/search?format=json&addressdetails=1&countrycodes=vn&accept-language=vi&limit=${limit}&q=${encodeURIComponent(q)}`;

  const fetcher = options.fetchImpl ?? fetch;
  const linked = createLinkedAbortController(options.signal, options.timeoutMs ?? 10_000);
  try {
    const res = await fetcher(url, { headers: { Accept: 'application/json' }, signal: linked.signal });
    if (!res.ok) return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    const raw = (await res.json()) as unknown;
    return { ok: true, places: parseNominatimSearchResults(raw) };
  } catch {
    if (options.signal?.aborted) return { ok: false, errorCode: 'ABORTED' };
    if (linked.didTimeout()) return { ok: false, errorCode: 'TIMEOUT' };
    return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
  } finally {
    linked.cleanup();
  }
}

export type ReverseGeocodeResult =
  | { ok: true; place: GeocodedPlace | null }
  | { ok: false; errorCode: 'OFFLINE' | 'INVALID_COORDINATES' | 'TIMEOUT' | 'ABORTED' | 'PROVIDER_UNAVAILABLE' };

/** Reverse-geocodes exact coordinates to a human-readable address via Nominatim or backend proxy. */
export async function reverseGeocode(
  coords: Coordinates,
  options: { fetchImpl?: typeof fetch; baseUrl?: string; isOnline?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ReverseGeocodeResult> {
  if (!isValidCoordinates(coords.latitude, coords.longitude)) {
    return { ok: false, errorCode: 'INVALID_COORDINATES' };
  }
  if (options.isOnline === false) return { ok: false, errorCode: 'OFFLINE' };

  const baseUrl = ((options.baseUrl ?? env.geocodingApiUrl) || DEFAULT_NOMINATIM_BASE_URL).trim().replace(/\/$/, '');
  const url = `${baseUrl}/reverse?format=json&addressdetails=1&accept-language=vi&lat=${coords.latitude}&lon=${coords.longitude}`;

  const fetcher = options.fetchImpl ?? fetch;
  const linked = createLinkedAbortController(options.signal, options.timeoutMs ?? 10_000);
  try {
    const res = await fetcher(url, { headers: { Accept: 'application/json' }, signal: linked.signal });
    if (!res.ok) return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    const raw = (await res.json()) as NominatimRawItem;
    return { ok: true, place: parseNominatimItem(raw) };
  } catch {
    if (options.signal?.aborted) return { ok: false, errorCode: 'ABORTED' };
    if (linked.didTimeout()) return { ok: false, errorCode: 'TIMEOUT' };
    return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
  } finally {
    linked.cleanup();
  }
}

/**
 * Fetches route distance & ETA from an external routing provider when `EXPO_PUBLIC_ROUTING_API_URL`
 * is configured. Otherwise (or on provider/quota failure), cleanly falls back to Haversine estimate
 * and marks `isLiveTraffic: false` — never pretends to have live traffic data.
 */
export async function fetchRouteEstimate(
  origin: Coordinates,
  destination: Coordinates,
  options: { fetchImpl?: typeof fetch; providerUrl?: string } = {},
): Promise<RouteEstimate> {
  if (!isValidCoordinates(origin.latitude, origin.longitude) || !isValidCoordinates(destination.latitude, destination.longitude)) {
    throw new AppError('INVALID_COORDINATES');
  }
  const straightKm = haversineDistanceKm(origin, destination);
  const baseUrl = (options.providerUrl ?? env.routingApiUrl).trim();
  if (!baseUrl) {
    return estimateTravelFallback(straightKm, null);
  }

  try {
    const fetcher = options.fetchImpl ?? fetch;
    const url = `${baseUrl.replace(/\/$/, '')}/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=false`;
    const res = await fetcher(url);
    if (!res.ok) {
      return estimateTravelFallback(straightKm, `HTTP_${res.status}`);
    }
    const json = (await res.json()) as { routes?: { distance?: number; duration?: number }[] };
    const route = json.routes?.[0];
    if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
      return estimateTravelFallback(straightKm, 'INVALID_PROVIDER_RESPONSE');
    }
    return {
      distanceKm: Math.round((route.distance / 1000) * 100) / 100,
      etaMinutes: Math.max(1, Math.round(route.duration / 60)),
      source: 'provider',
      isLiveTraffic: false,
      providerError: null,
    };
  } catch {
    return estimateTravelFallback(straightKm, 'PROVIDER_UNAVAILABLE');
  }
}

export type NavigationRouteResult =
  | { ok: true; route: NavigationRoute }
  | {
      ok: false;
      errorCode: 'OFFLINE' | 'INVALID_COORDINATES' | 'QUOTA_EXCEEDED' | 'PROVIDER_UNAVAILABLE' | 'NO_ROUTE' | 'TIMEOUT' | 'ABORTED';
      httpStatus?: number;
    };

/**
 * Fetches a full turn-by-turn driving route (GeoJSON polyline + real maneuver steps)
 * from an OSRM-compatible routing engine (`EXPO_PUBLIC_ROUTING_API_URL` backend proxy or public OSRM).
 * Supports external `AbortSignal` so destination changes immediately cancel superseded requests.
 * Never exposes routing API keys in the client and never fabricates fake turn-by-turn steps on failure.
 */
export async function fetchNavigationRoute(
  origin: Coordinates,
  destination: Coordinates,
  options: { fetchImpl?: typeof fetch; providerUrl?: string; profile?: GpsRoutingProfile; isOnline?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<NavigationRouteResult> {
  if (
    !isValidCoordinates(origin.latitude, origin.longitude) ||
    !isValidCoordinates(destination.latitude, destination.longitude)
  ) {
    return { ok: false, errorCode: 'INVALID_COORDINATES' };
  }
  if (options.isOnline === false) {
    return { ok: false, errorCode: 'OFFLINE' };
  }

  const baseUrl = ((options.providerUrl ?? env.routingApiUrl) || DEFAULT_OSRM_BASE_URL).trim().replace(/\/$/, '');
  const osrmProfile = options.profile === 'walking' ? 'foot' : options.profile === 'cycling' ? 'bike' : 'driving';
  const url =
    `${baseUrl}/route/v1/${osrmProfile}/` +
    `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
    `?overview=full&geometries=geojson&steps=true&alternatives=false`;

  const fetcher = options.fetchImpl ?? fetch;
  const linked = createLinkedAbortController(options.signal, options.timeoutMs ?? 12_000);

  try {
    const res = await fetcher(url, linked.signal ? { signal: linked.signal } : undefined);
    if (res.status === 429) {
      return { ok: false, errorCode: 'QUOTA_EXCEEDED', httpStatus: 429 };
    }
    if (!res.ok) {
      return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE', httpStatus: res.status };
    }
    const raw = (await res.json()) as OsrmResponseRaw;
    if (raw.code && raw.code !== 'Ok') {
      return { ok: false, errorCode: 'NO_ROUTE' };
    }
    const route = parseOsrmRoute(raw, origin, destination);
    if (!route) {
      return { ok: false, errorCode: 'NO_ROUTE' };
    }
    return { ok: true, route };
  } catch {
    if (options.signal?.aborted) return { ok: false, errorCode: 'ABORTED' };
    if (linked.didTimeout()) return { ok: false, errorCode: 'TIMEOUT' };
    return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
  } finally {
    linked.cleanup();
  }
}

/** Creates a deduplicated travel reminder notification for a patient's upcoming appointment. */
export async function scheduleTravelReminder(
  userId: string,
  appointmentId: string,
  etaMinutes: number,
  now: Date = new Date(),
): Promise<AppNotification | null> {
  if (isRemote()) await sync(['appointments']);
  const appt = db.appointments.find((a) => a.id === appointmentId && a.patient_id === userId);
  if (!appt) throw new AppError('NOT_FOUND');
  const slot = db.slots.find((s) => s.id === appt.slot_id);
  if (!slot) throw new AppError('NOT_FOUND');

  const plan = buildTravelReminderPlan(appt, slot, etaMinutes, now);
  if (!plan) return null;

  if (isRemote()) {
    await rpc('app_create_travel_reminder', { p_appointment_id: Number(appointmentId), p_eta_minutes: Math.round(etaMinutes) });
    await sync(['notifications']);
    const saved = db.notifications.find((n) => n.category === 'travel_reminder' && n.dedupe_key.startsWith(`travel-${appointmentId}-`));
    return saved ? { ...saved } : null;
  }

  const notification = enqueueNotification({
    userId,
    channel: 'local',
    category: 'travel_reminder',
    title: plan.title,
    body: plan.body,
    deepLink: '/client/appointments',
    dedupeKey: plan.dedupeKey,
  });
  if (notification) emitChange();
  return notification;
}
