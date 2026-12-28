/**
 * Unified Location & Doctor QR Code Lifecycle Repository (R5: pure TS, no React/RN/Expo imports).
 *
 * Manages:
 * - Admin QR codes for branches, buildings, floors, indoor start points, reception, and rooms
 * - Doctor personal & assigned clinic room QR codes (strictly scoped to assigned active room)
 * - Patient/authenticated QR verification returning ONLY safe public fields (never private phone/email/patient data)
 * - Automatic revocation when a doctor's room, branch, or active status changes
 * - Immutable QR audit history
 */
import type {
  LocationQrCode,
  LocationQrHistory,
  LocationQrType,
  VerifiedLocationQrResult,
  VerifiedQrDoctorInfo,
} from '../domain/types';
import { samePhysicalRoom } from '../domain/indoor-room-catalog';
import { AppError } from '../errors';
import { getPublishedIndoorMap, resolveIndoorQrCode } from './indoor-repository';
import { isRemote, refreshRemote, rpc, rpcWrite, sync } from './remote';
import { db, delay, emitChange, nowIso, requireAdmin, uid, writeAuditLog } from './store';

function generateQrToken(): string {
  return `CCQR:v1:${uid()}${uid()}${uid()}`;
}

function recordQrHistory(
  qrId: string,
  branchId: string,
  action: LocationQrHistory['action'],
  actorId: string | null,
  actorRole: string,
  actorName: string,
  reason: string,
) {
  db.locationQrHistory.unshift({
    id: 'lqh-' + uid(),
    qr_id: qrId,
    branch_id: branchId,
    action,
    actor_id: actorId,
    actor_role: actorRole,
    actor_name: actorName,
    reason,
    created_at: nowIso(),
  });
}

// ============================================================================
// ADMIN QR MANAGEMENT
// ============================================================================

export async function adminListLocationQrs(
  adminId: string,
  branchId?: string,
): Promise<LocationQrCode[]> {
  await sync(['profiles', 'locationQrCodes'], 40);
  if (!isRemote()) requireAdmin(adminId);
  return db.locationQrCodes
    .filter((q) => !q.deleted_at && (branchId ? q.branch_id === branchId : true))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((q) => ({ ...q }));
}

export async function adminListLocationQrHistory(
  adminId: string,
  branchId?: string,
  qrId?: string,
): Promise<LocationQrHistory[]> {
  await sync(['profiles', 'locationQrHistory'], 40);
  if (!isRemote()) requireAdmin(adminId);
  return db.locationQrHistory
    .filter((h) => (branchId ? h.branch_id === branchId : true))
    .filter((h) => (qrId ? h.qr_id === qrId : true))
    .map((h) => ({ ...h }));
}

export interface AdminCreateLocationQrInput {
  qr_type: Exclude<LocationQrType, 'doctor_room'>;
  branch_id: string;
  building_id?: string | null;
  floor_id?: string | null;
  room_object_id?: string | null;
  room_code?: string;
  node_id?: string | null;
  map_version_id?: string | null;
  label: string;
  location_hint?: string;
  expires_at?: string | null;
}

export async function adminCreateLocationQr(
  adminId: string,
  input: AdminCreateLocationQrInput,
): Promise<LocationQrCode> {
  const label = input.label.trim();
  if (!label || !input.branch_id.trim()) throw new AppError('VALIDATION');

  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_admin_create_location_qr', { p_input: { ...input, label } });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const branch = db.branches.find((b) => b.id === input.branch_id);
  if (!branch) throw new AppError('NOT_FOUND');

  if (input.building_id && !db.indoor.buildings.some((b) => b.id === input.building_id && b.branch_id === input.branch_id)) {
    throw new AppError('VALIDATION');
  }
  if (input.floor_id && !db.indoor.floors.some((f) => f.id === input.floor_id && f.branch_id === input.branch_id)) {
    throw new AppError('VALIDATION');
  }

  const ts = nowIso();
  const created: LocationQrCode = {
    id: 'lqr-' + uid(),
    token: generateQrToken(),
    qr_type: input.qr_type,
    version: 1,
    branch_id: input.branch_id,
    building_id: input.building_id ?? null,
    floor_id: input.floor_id ?? null,
    room_object_id: input.room_object_id ?? null,
    room_code: (input.room_code ?? '').trim(),
    node_id: input.node_id ?? null,
    map_version_id: input.map_version_id ?? null,
    doctor_id: null,
    label,
    location_hint: (input.location_hint ?? '').trim(),
    status: 'active',
    replaced_by_id: null,
    expires_at: input.expires_at ?? null,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    created_by: adminId,
    created_by_role: 'admin',
    created_at: ts,
    updated_at: ts,
  };
  db.locationQrCodes.unshift(created);
  recordQrHistory(created.id, created.branch_id, 'created', adminId, 'admin', admin.full_name, `Admin tạo mã QR ${created.qr_type}: ${label}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'create_location_qr',
    entityType: 'location_qr_code',
    entityId: created.id,
    afterData: { qr_type: created.qr_type, branch_id: created.branch_id, label: created.label },
    reason: label,
  });
  emitChange();
  return { ...created };
}

export async function adminRevokeLocationQr(
  adminId: string,
  qrId: string,
  reason = '',
): Promise<LocationQrCode> {
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_admin_revoke_location_qr', {
      p_qr_id: qrId,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const existing = db.locationQrCodes.find((q) => q.id === qrId && q.status === 'active');
  if (!existing) throw new AppError('NOT_FOUND');

  const ts = nowIso();
  const why = reason.trim() || 'Quản trị viên thu hồi mã QR';
  Object.assign(existing, {
    status: 'revoked',
    revoked_at: ts,
    revoked_by: adminId,
    revoke_reason: why,
    updated_at: ts,
  });
  recordQrHistory(existing.id, existing.branch_id, 'revoked', adminId, 'admin', admin.full_name, why);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'revoke_location_qr',
    entityType: 'location_qr_code',
    entityId: existing.id,
    afterData: { status: 'revoked', revoke_reason: why },
    reason: why,
  });
  emitChange();
  return { ...existing };
}

export async function adminReplaceLocationQr(
  adminId: string,
  qrId: string,
  reason = '',
): Promise<LocationQrCode> {
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_admin_replace_location_qr', {
      p_qr_id: qrId,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const oldQr = db.locationQrCodes.find((q) => q.id === qrId);
  if (!oldQr) throw new AppError('NOT_FOUND');
  if (oldQr.deleted_at || oldQr.status === 'replaced' || oldQr.replaced_by_id) throw new AppError('ACTION_NOT_ALLOWED');

  const ts = nowIso();
  const why = reason.trim() || 'Tạo mã QR thay thế';
  const preservedExpiry =
    oldQr.expires_at && Date.parse(oldQr.expires_at) > Date.now() ? oldQr.expires_at : null;
  const replacement: LocationQrCode = {
    ...oldQr,
    id: 'lqr-' + uid(),
    token: generateQrToken(),
    version: oldQr.version + 1,
    status: 'active',
    replaced_by_id: null,
    expires_at: preservedExpiry,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    created_by: adminId,
    created_by_role: 'admin',
    created_at: ts,
    updated_at: ts,
  };
  Object.assign(oldQr, {
    status: 'replaced',
    replaced_by_id: replacement.id,
    revoked_at: ts,
    revoked_by: adminId,
    revoke_reason: why,
    updated_at: ts,
  });
  db.locationQrCodes.unshift(replacement);
  recordQrHistory(oldQr.id, oldQr.branch_id, 'replaced', adminId, 'admin', admin.full_name, why);
  recordQrHistory(replacement.id, replacement.branch_id, 'created', adminId, 'admin', admin.full_name, `Thay thế cho ${oldQr.id}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'replace_location_qr',
    entityType: 'location_qr_code',
    entityId: replacement.id,
    beforeData: { old_id: oldQr.id },
    afterData: { new_id: replacement.id, version: replacement.version },
    reason: why,
  });
  emitChange();
  return { ...replacement };
}

/** Remove from management while retaining the token tombstone and immutable history. */
export async function adminDeleteLocationQr(adminId: string, qrId: string, reason = ''): Promise<void> {
  if (isRemote()) return rpcWrite('app_admin_delete_location_qr', { p_qr_id: qrId, p_reason: reason.trim() });
  await delay(50);
  const admin = requireAdmin(adminId);
  const qr = db.locationQrCodes.find((q) => q.id === qrId);
  if (!qr) throw new AppError('NOT_FOUND');
  if (qr.deleted_at) return;
  const ts = nowIso();
  const why = reason.trim() || 'Admin removed QR';
  const before = { status: qr.status, label: qr.label };
  Object.assign(qr, { deleted_at: ts, status: qr.status === 'replaced' ? 'replaced' : 'revoked', revoked_at: ts, revoked_by: adminId, revoke_reason: why, updated_at: ts });
  recordQrHistory(qr.id, qr.branch_id, 'deleted', adminId, 'admin', admin.full_name, why);
  writeAuditLog({ actorId: adminId, actorRole: 'admin', action: 'delete_location_qr', entityType: 'location_qr_code', entityId: qr.id, beforeData: before, afterData: { deleted_at: ts }, reason: why });
  emitChange();
}

export interface AdminUpdateLocationQrInput {
  label?: string;
  location_hint?: string;
  expires_at?: string | null;
}

export async function adminUpdateLocationQr(
  adminId: string,
  qrId: string,
  patch: AdminUpdateLocationQrInput,
): Promise<LocationQrCode> {
  if (patch.label !== undefined && !patch.label.trim()) {
    throw new AppError('VALIDATION');
  }
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_admin_update_location_qr', {
      p_qr_id: qrId,
      p_patch: {
        ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
        ...(patch.location_hint !== undefined ? { location_hint: patch.location_hint.trim() } : {}),
        ...(patch.expires_at !== undefined ? { expires_at: patch.expires_at } : {}),
      },
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const existing = db.locationQrCodes.find((q) => q.id === qrId);
  if (!existing) throw new AppError('NOT_FOUND');

  const before = { label: existing.label, location_hint: existing.location_hint, expires_at: existing.expires_at };
  const ts = nowIso();
  if (patch.label !== undefined) existing.label = patch.label.trim();
  if (patch.location_hint !== undefined) existing.location_hint = patch.location_hint.trim();
  if (patch.expires_at !== undefined) existing.expires_at = patch.expires_at;
  existing.updated_at = ts;

  recordQrHistory(existing.id, existing.branch_id, 'updated', adminId, 'admin', admin.full_name, `Admin cập nhật thông tin QR: ${existing.label}`);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'update_location_qr',
    entityType: 'location_qr_code',
    entityId: existing.id,
    beforeData: before,
    afterData: { label: existing.label, location_hint: existing.location_hint, expires_at: existing.expires_at },
    reason: existing.label,
  });
  emitChange();
  return { ...existing };
}

export async function adminReactivateLocationQr(
  adminId: string,
  qrId: string,
  reason = '',
): Promise<LocationQrCode> {
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_admin_reactivate_location_qr', {
      p_qr_id: qrId,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const admin = requireAdmin(adminId);
  const existing = db.locationQrCodes.find((q) => q.id === qrId);
  if (!existing) throw new AppError('NOT_FOUND');
  if (existing.deleted_at || existing.replaced_by_id || existing.status !== 'revoked') throw new AppError('ACTION_NOT_ALLOWED');

  const hasConflict = db.locationQrCodes.some(
    (other) =>
      other.id !== existing.id &&
      other.branch_id === existing.branch_id &&
      other.qr_type === existing.qr_type &&
      other.status === 'active' &&
      ((existing.room_object_id && other.room_object_id === existing.room_object_id) ||
        (existing.node_id && other.node_id === existing.node_id) ||
        (existing.doctor_id && other.doctor_id === existing.doctor_id)),
  );
  if (hasConflict) throw new AppError('CONFLICT');

  const ts = nowIso();
  const why = reason.trim() || 'Admin kích hoạt lại mã QR';
  Object.assign(existing, {
    status: 'active',
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    expires_at: existing.expires_at && Date.parse(existing.expires_at) <= Date.now() ? null : existing.expires_at,
    updated_at: ts,
  });
  recordQrHistory(existing.id, existing.branch_id, 'reactivated', adminId, 'admin', admin.full_name, why);
  writeAuditLog({
    actorId: adminId,
    actorRole: 'admin',
    action: 'reactivate_location_qr',
    entityType: 'location_qr_code',
    entityId: existing.id,
    afterData: { status: 'active' },
    reason: why,
  });
  emitChange();
  return { ...existing };
}

// ============================================================================
// DOCTOR PERSONAL & ROOM QR MANAGEMENT
// ============================================================================

export interface DoctorQrWorkspace {
  doctorId: string;
  fullName: string;
  avatarUrl: string;
  specialtyName: string;
  yearsExperience: number;
  isActive: boolean;
  branchId: string;
  branchName: string;
  branchAddress: string;
  buildingName: string;
  floorName: string;
  roomCode: string;
  roomName: string;
  upcomingSlotCount: number;
  activeQr: LocationQrCode | null;
  adminRoomQr: LocationQrCode | null;
  history: LocationQrCode[];
}

/** Loads real Doctor profile, assigned branch/building/floor/room, schedule count, and QR records. */
export async function getDoctorQrWorkspace(userId: string): Promise<DoctorQrWorkspace | null> {
  await sync(['profiles', 'doctors', 'specialties', 'branches', 'locationQrCodes', 'slots'], 40);
  const doc = db.doctors.find((d) => d.profile_id === userId || d.id === userId);
  if (!doc) return null;
  const profile = db.profiles.find((p) => p.id === doc.profile_id);
  const specialty = db.specialties.find((s) => s.id === doc.specialty_id);
  const branchId = doc.branch_id ?? '';
  const branch = branchId ? db.branches.find((b) => b.id === branchId) ?? null : null;

  let buildingName = '';
  let floorName = '';
  let roomCode = doc.room.trim();
  let roomName = roomCode ? `Phòng ${roomCode}` : '';

  if (branchId) {
    const bundle = await getPublishedIndoorMap(branchId);
    if (bundle) {
      const assignedRoom =
        bundle.objects.find((o) => o.is_active && o.object_type === 'room' && o.doctor_ids.includes(doc.id)) ??
        bundle.objects.find(
          (o) => o.is_active && o.object_type === 'room' && roomCode !== '' && o.code.trim().toLowerCase() === roomCode.toLowerCase(),
        ) ??
        null;
      if (assignedRoom) {
        roomCode = assignedRoom.code || roomCode;
        roomName = assignedRoom.name || roomName;
        buildingName = bundle.buildings.find((b) => b.id === assignedRoom.building_id)?.name ?? '';
        floorName = bundle.floors.find((f) => f.id === assignedRoom.floor_id)?.name ?? '';
      }
    }
  }

  const nowMs = Date.now();
  const doctorQrs = db.locationQrCodes
    .filter((q) => q.doctor_id === doc.id && q.qr_type === 'doctor_room')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const activeQr =
    doctorQrs.find((q) => q.status === 'active' && (!q.expires_at || Date.parse(q.expires_at) > nowMs)) ?? null;
  const adminRoomQr =
    roomCode
      ? db.locationQrCodes.find(
          (q) =>
            q.branch_id === branchId &&
            q.qr_type === 'room' &&
            q.created_by_role === 'admin' &&
            q.status === 'active' &&
            (!q.expires_at || Date.parse(q.expires_at) > nowMs) &&
            q.room_code.trim().toLowerCase() === roomCode.toLowerCase(),
        ) ?? null
      : null;

  const today = nowIso().slice(0, 10);
  const upcomingSlotCount = db.slots.filter((s) => s.doctor_id === doc.id && !s.is_locked && s.slot_date >= today).length;

  return {
    doctorId: doc.id,
    fullName: profile?.full_name ?? '',
    avatarUrl: profile?.avatar_url ?? '',
    specialtyName: specialty?.name ?? '',
    yearsExperience: doc.years_experience,
    isActive: doc.is_active,
    branchId,
    branchName: branch?.name ?? '',
    branchAddress: branch?.address ?? '',
    buildingName,
    floorName,
    roomCode,
    roomName,
    upcomingSlotCount,
    activeQr: activeQr ? { ...activeQr } : null,
    adminRoomQr: adminRoomQr ? { ...adminRoomQr } : null,
    history: doctorQrs.map((q) => ({ ...q })),
  };
}

/**
 * Doctor generates (or reuses) a verified QR strictly for THEIR OWN assigned active room.
 * Rejects inactive doctors, unassigned rooms, or inactive branches.
 */
export async function doctorCreateRoomQr(
  userId: string,
  options: { label?: string; expiresDays?: number; forceNew?: boolean } = {},
): Promise<LocationQrCode> {
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_doctor_create_room_qr', {
      p_label: options.label?.trim() ?? '',
      p_expires_days: options.expiresDays ?? 90,
      p_force_new: options.forceNew ?? false,
    });
  }
  await delay(60);
  const doc = db.doctors.find((d) => d.profile_id === userId || d.id === userId);
  if (!doc || !doc.is_active) throw new AppError('FORBIDDEN');
  const profile = db.profiles.find((p) => p.id === doc.profile_id);
  if (!profile || profile.role !== 'doctor') throw new AppError('FORBIDDEN');

  if (!doc.branch_id) throw new AppError('VALIDATION');
  const branch = db.branches.find((b) => b.id === doc.branch_id && b.is_active);
  if (!branch) throw new AppError('NOT_FOUND');

  const bundle = await getPublishedIndoorMap(doc.branch_id);
  const isRoomLike = (o: { object_type: string }) => o.object_type === 'room' || o.object_type === 'doctor_office';
  const roomObj = bundle
    ? bundle.objects.find((o) => o.is_active && isRoomLike(o) && o.doctor_ids.includes(doc.id)) ??
      bundle.objects.find(
        (o) => o.is_active && isRoomLike(o) && doc.room.trim() !== '' && o.code.trim().toLowerCase() === doc.room.trim().toLowerCase(),
      ) ??
      null
    : null;

  const roomCode = roomObj?.code || doc.room.trim();
  if (!roomCode) throw new AppError('VALIDATION');

  const nowMs = Date.now();
  const existing = db.locationQrCodes.find(
    (q) =>
      q.doctor_id === doc.id &&
      q.qr_type === 'doctor_room' &&
      q.status === 'active' &&
      (!q.expires_at || Date.parse(q.expires_at) > nowMs),
  );
  if (existing && !options.forceNew) {
    return { ...existing };
  }

  const ts = nowIso();
  const expiresDays = options.expiresDays ?? 90;
  const expiresAt =
    expiresDays && expiresDays >= 1 && expiresDays <= 365
      ? new Date(nowMs + expiresDays * 86_400_000).toISOString()
      : null;

  const created: LocationQrCode = {
    id: 'lqr-' + uid(),
    token: generateQrToken(),
    qr_type: 'doctor_room',
    version: (existing?.version ?? 0) + 1,
    branch_id: doc.branch_id,
    building_id: roomObj?.building_id ?? null,
    floor_id: roomObj?.floor_id ?? null,
    room_object_id: roomObj?.id ?? null,
    room_code: roomCode,
    node_id: roomObj?.entry_node_id ?? null,
    map_version_id: bundle?.version.id ?? null,
    doctor_id: doc.id,
    label: options.label?.trim() || `BS. ${profile.full_name} · ${roomCode}`,
    location_hint: roomObj?.name || `Phòng ${roomCode}`,
    status: 'active',
    replaced_by_id: null,
    expires_at: expiresAt,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: '',
    created_by: profile.id,
    created_by_role: 'doctor',
    created_at: ts,
    updated_at: ts,
  };

  if (existing) {
    Object.assign(existing, {
      status: 'replaced',
      replaced_by_id: created.id,
      revoked_at: ts,
      revoked_by: profile.id,
      revoke_reason: 'Bác sĩ tạo mã QR mới',
      updated_at: ts,
    });
    recordQrHistory(existing.id, existing.branch_id, 'replaced', profile.id, 'doctor', profile.full_name, 'Bác sĩ tạo mã QR mới');
  }

  db.locationQrCodes.unshift(created);
  recordQrHistory(created.id, created.branch_id, 'created', profile.id, 'doctor', profile.full_name, 'Bác sĩ sinh mã QR phòng khám');
  emitChange();
  return { ...created };
}

export async function doctorRevokeMyQr(
  userId: string,
  qrId: string,
  reason = '',
): Promise<LocationQrCode> {
  if (isRemote()) {
    return rpcWrite<LocationQrCode>('app_doctor_revoke_my_qr', {
      p_qr_id: qrId,
      p_reason: reason.trim(),
    });
  }
  await delay(50);
  const doc = db.doctors.find((d) => d.profile_id === userId || d.id === userId);
  if (!doc) throw new AppError('FORBIDDEN');
  const profile = db.profiles.find((p) => p.id === doc.profile_id);
  const existing = db.locationQrCodes.find((q) => q.id === qrId && q.doctor_id === doc.id && q.status === 'active');
  if (!existing) throw new AppError('NOT_FOUND');

  const ts = nowIso();
  const why = reason.trim() || 'Bác sĩ thu hồi mã QR';
  Object.assign(existing, {
    status: 'revoked',
    revoked_at: ts,
    revoked_by: profile?.id ?? userId,
    revoke_reason: why,
    updated_at: ts,
  });
  recordQrHistory(existing.id, existing.branch_id, 'revoked', profile?.id ?? userId, 'doctor', profile?.full_name ?? '', why);
  emitChange();
  return { ...existing };
}

/** Auto-revokes active doctor_room QRs when a doctor's room/branch/status changes (mirrors DB trigger). */
export function autoRevokeDoctorRoomQrs(doctorId: string, reason = 'Phân công phòng làm việc hoặc trạng thái bác sĩ đã thay đổi'): number {
  let count = 0;
  const ts = nowIso();
  for (const q of db.locationQrCodes) {
    if (q.doctor_id === doctorId && q.qr_type === 'doctor_room' && q.status === 'active') {
      q.status = 'revoked';
      q.revoked_at = ts;
      q.revoke_reason = reason;
      q.updated_at = ts;
      recordQrHistory(q.id, q.branch_id, 'auto_revoked_room_changed', null, 'system', 'Hệ thống', reason);
      count++;
    }
  }
  if (count > 0) emitChange();
  return count;
}

// ============================================================================
// PATIENT / AUTHENTICATED UNIFIED QR VERIFICATION
// ============================================================================

/**
 * Verifies ANY hospital QR token:
 * 1. Unified `CCQR:v1:...` tokens (Admin branch/building/floor/indoor/reception/room & Doctor room QRs)
 * 2. Legacy `CC-INDOOR:...` indoor waypoint QRs (seamless backwards compatibility)
 *
 * Returns ONLY safe public fields — never exposes private phone numbers, emails, or patient records.
 */
/** Extracts a raw `CCQR:v1:...` or `CC-INDOOR:...` token even if wrapped in a URL or deep link. */
export function extractQrToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  try {
    const decoded = decodeURIComponent(trimmed);
    const match = decoded.match(/(CCQR:v1:[A-Za-z0-9_-]+|CC-INDOOR:[^\s&?#]+)/);
    if (match?.[1]) return match[1];
  } catch {
    const match = trimmed.match(/(CCQR:v1:[A-Za-z0-9_-]+|CC-INDOOR:[^\s&?#]+)/);
    if (match?.[1]) return match[1];
  }
  return trimmed;
}

export async function verifyLocationQr(
  rawToken: string,
  expectedBranchId?: string,
): Promise<VerifiedLocationQrResult> {
  const token = extractQrToken(rawToken);
  if (!token) return { ok: false, errorCode: 'INVALID_QR_FORMAT' };

  // Backwards compatibility with CC-INDOOR:<branch>:<id>:<checksum>
  if (token.startsWith('CC-INDOOR:')) {
    const legacy = await resolveIndoorQrCode(token, expectedBranchId);
    if (legacy.ok === false) {
      const err = legacy as Extract<typeof legacy, { ok: false }>;
      const mapped =
        err.errorCode === 'QR_INACTIVE'
          ? 'QR_REVOKED'
          : err.errorCode === 'QR_OUTDATED_VERSION'
            ? 'QR_EXPIRED'
            : err.errorCode === 'NO_PUBLISHED_MAP'
              ? 'MAP_UNPUBLISHED'
              : err.errorCode;
      return { ok: false, errorCode: mapped, qrBranchId: err.qrBranchId };
    }
    const pos = legacy.position;
    const bundle = await getPublishedIndoorMap(pos.branchId);
    const branch = db.branches.find((b) => b.id === pos.branchId);
    const building = bundle?.buildings.find((b) => b.id === pos.buildingId);
    const floor = bundle?.floors.find((f) => f.id === pos.floorId);
    return {
      ok: true,
      qr: {
        id: pos.qrId ?? pos.nodeId,
        qrType: 'indoor_location',
        version: bundle?.version.version_number ?? 1,
        label: pos.label,
        locationHint: '',
      },
      location: {
        branchId: pos.branchId,
        branchName: branch?.name ?? '',
        branchAddress: branch?.address ?? '',
        buildingId: pos.buildingId,
        buildingName: building?.name ?? '',
        floorId: pos.floorId,
        floorName: floor?.name ?? '',
        roomObjectId: null,
        roomCode: '',
        roomName: pos.label,
        nodeId: pos.nodeId,
        mapVersionId: pos.mapVersionId,
      },
      doctor: null,
    };
  }

  if (!token.startsWith('CCQR:v1:')) {
    return { ok: false, errorCode: 'INVALID_QR_FORMAT' };
  }

  if (isRemote()) {
    const result = await rpc<VerifiedLocationQrResult>('app_verify_location_qr', {
      p_token: token,
      p_expected_branch_id: expectedBranchId ?? null,
    });
    if (result.ok) refreshRemote();
    return result;
  }

  await delay(40);
  const q = db.locationQrCodes.find((x) => x.token === token);
  if (!q) return { ok: false, errorCode: 'QR_NOT_FOUND' };

  if (q.status === 'replaced') return { ok: false, errorCode: 'QR_REPLACED', qrBranchId: q.branch_id };
  if (q.status === 'revoked') return { ok: false, errorCode: 'QR_REVOKED', qrBranchId: q.branch_id };
  if (q.status === 'expired' || (q.expires_at && Date.parse(q.expires_at) <= Date.now())) {
    return { ok: false, errorCode: 'QR_EXPIRED', qrBranchId: q.branch_id };
  }
  if (expectedBranchId && q.branch_id !== expectedBranchId) {
    return { ok: false, errorCode: 'WRONG_BRANCH', qrBranchId: q.branch_id };
  }

  const branch = db.branches.find((b) => b.id === q.branch_id);
  if (!branch || (branch.status ? branch.status !== 'active' : !branch.is_active)) {
    return { ok: false, errorCode: 'ROOM_CLOSED', qrBranchId: q.branch_id };
  }

  const bundle = await getPublishedIndoorMap(q.branch_id);
  if ((q.qr_type === 'indoor_location' || q.qr_type === 'reception' || q.qr_type === 'room') && !bundle) {
    return { ok: false, errorCode: 'MAP_UNPUBLISHED', qrBranchId: q.branch_id };
  }

  if (q.building_id) {
    const rawBld = db.indoor.buildings.find((b) => b.id === q.building_id);
    if (rawBld && (rawBld.status ? rawBld.status !== 'active' : !rawBld.is_active)) {
      return { ok: false, errorCode: 'ROOM_CLOSED', qrBranchId: q.branch_id };
    }
  }
  if (q.floor_id) {
    const rawFl = db.indoor.floors.find((f) => f.id === q.floor_id);
    if (rawFl && (rawFl.status ? rawFl.status !== 'active' : !rawFl.is_active)) {
      return { ok: false, errorCode: 'ROOM_CLOSED', qrBranchId: q.branch_id };
    }
  }

  let building = q.building_id ? bundle?.buildings.find((b) => b.id === q.building_id) ?? null : null;
  let floor = q.floor_id ? bundle?.floors.find((f) => f.id === q.floor_id) ?? null : null;
  let roomObj = null;
  let resolvedNodeId = q.node_id;

  if (bundle && (q.room_object_id || q.room_code)) {
    const original = db.indoor.objects.find((o) => o.id === q.room_object_id && o.branch_id === q.branch_id);
    roomObj = bundle.objects.find((o) => o.id === q.room_object_id || (original && samePhysicalRoom(o, original))) ?? null;
    if (!roomObj && q.room_code) {
      const matches = bundle.objects.filter((o) => o.code.trim().toLowerCase() === q.room_code.trim().toLowerCase() &&
        (!q.building_id || o.building_id === q.building_id) && (!q.floor_id || o.floor_id === q.floor_id));
      if (matches.length === 1) roomObj = matches[0];
    }
    if (!roomObj && original && original.metadata?.catalog_deleted !== true) roomObj = original;
    if (!roomObj) return { ok: false, errorCode: 'ROOM_NOT_MAPPED', qrBranchId: q.branch_id };
    if (!roomObj.is_active || !roomObj.is_visible || roomObj.is_restricted || roomObj.metadata?.catalog_deleted === true) {
      return { ok: false, errorCode: 'ROOM_CLOSED', qrBranchId: q.branch_id };
    }
    resolvedNodeId = roomObj.map_version_id === bundle.version.id ? roomObj.entry_node_id : null;
    building = bundle.buildings.find((b) => b.id === roomObj!.building_id) ?? null;
    floor = bundle.floors.find((f) => f.id === roomObj!.floor_id) ?? null;
  }
  if (bundle && resolvedNodeId && !bundle.nodes.some((n) => n.id === resolvedNodeId && n.is_active)) {
    const original = db.indoor.nodes.find((n) => n.id === q.node_id && (!q.map_version_id || n.map_version_id === q.map_version_id));
    const anchor = original?.anchor_key ?? original?.id;
    const matches = anchor ? bundle.nodes.filter((n) => n.is_active && (n.anchor_key ?? n.id) === anchor) : [];
    resolvedNodeId = matches.length === 1 ? matches[0].id : null;
  }
  if (bundle && resolvedNodeId) {
    const node = bundle.nodes.find((n) => n.id === resolvedNodeId && n.is_active);
    building = bundle.buildings.find((b) => b.id === node?.building_id) ?? null;
    floor = bundle.floors.find((f) => f.id === node?.floor_id) ?? null;
    if (!building || !floor) resolvedNodeId = null;
  }
  if (['indoor_location', 'reception', 'room', 'doctor_room'].includes(q.qr_type) && !bundle) {
    return { ok: false, errorCode: 'MAP_UNPUBLISHED', qrBranchId: q.branch_id };
  }

  if (['indoor_location', 'reception', 'room', 'doctor_room'].includes(q.qr_type) && !resolvedNodeId && !roomObj) {
    return { ok: false, errorCode: 'ROOM_NOT_MAPPED', qrBranchId: q.branch_id };
  }

  let doctorInfo: VerifiedQrDoctorInfo | null = null;
  if (q.qr_type === 'doctor_room' && q.doctor_id) {
    const doc = db.doctors.find((d) => d.id === q.doctor_id);
    if (!doc || !doc.is_active || doc.branch_id !== q.branch_id) {
      return { ok: false, errorCode: 'QR_REVOKED', qrBranchId: q.branch_id };
    }
    const prof = db.profiles.find((p) => p.id === doc.profile_id);
    const spec = db.specialties.find((s) => s.id === doc.specialty_id);
    // Strict privacy: ONLY return public doctor identity — never private phone, email, or patient records.
    doctorInfo = {
      id: doc.id,
      fullName: prof?.full_name ?? '',
      avatarUrl: prof?.avatar_url ?? '',
      specialtyName: spec?.name ?? '',
      roomCode: roomObj?.code || doc.room,
      yearsExperience: doc.years_experience,
    };
  }

  return {
    ok: true,
    qr: {
      id: q.id,
      qrType: q.qr_type,
      version: q.version,
      label: q.label,
      locationHint: q.location_hint,
    },
    location: {
      branchId: branch.id,
      branchName: branch.name,
      branchAddress: branch.address,
      buildingId: building?.id ?? q.building_id,
      buildingName: building?.name ?? '',
      floorId: floor?.id ?? q.floor_id,
      floorName: floor?.name ?? '',
      roomObjectId: roomObj?.id ?? q.room_object_id,
      roomCode: roomObj?.code || q.room_code,
      roomName: roomObj?.name || q.label,
      nodeId: resolvedNodeId,
      mapVersionId: bundle?.version.id ?? q.map_version_id,
    },
    doctor: doctorInfo,
  };
}
