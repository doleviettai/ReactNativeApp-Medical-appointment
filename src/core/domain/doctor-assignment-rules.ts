/**
 * Pure TypeScript domain rules for Doctor Location Assignment (R5: no React/RN/Expo imports).
 *
 * Enforces strict hierarchy:
 *   Active Branch -> Active Building -> Active Floor (with Published Indoor Map) -> Active Routable Room.
 * Also supports multi-location rotational assignments and closed-room impact detection without
 * ever auto-mutating existing patient appointments.
 */
import type {
  IndoorBuilding,
  IndoorFloor,
  IndoorMapBundle,
  IndoorMapObject,
} from './indoor-types';
import type {
  Appointment,
  Branch,
  Doctor,
  DoctorLocationAssignment,
  Profile,
  Specialty,
  TimeSlot,
} from './types';

function isAssignableMedicalRoomType(objectType: IndoorMapObject['object_type']): boolean {
  return objectType === 'room' || objectType === 'doctor_office';
}

function isEntityActive(e: { status?: string; is_active: boolean }): boolean {
  return e.status ? e.status === 'active' : e.is_active;
}

/** Computes the set of node IDs reachable from any active entrance via open, non-restricted edges. */
function computeReachableNodeIds(bundle: IndoorMapBundle): Set<string> {
  const activeBuildingIds = new Set(bundle.buildings.filter(isEntityActive).map((b) => b.id));
  const activeFloorIds = new Set(
    bundle.floors.filter((f) => isEntityActive(f) && activeBuildingIds.has(f.building_id)).map((f) => f.id),
  );
  const activeNodeIds = new Set(
    bundle.nodes
      .filter((n) => n.is_active && activeBuildingIds.has(n.building_id) && activeFloorIds.has(n.floor_id))
      .map((n) => n.id),
  );

  const adj = new Map<string, string[]>();
  for (const id of activeNodeIds) adj.set(id, []);
  for (const edge of bundle.edges) {
    if (!edge.is_open || edge.is_restricted) continue;
    if (!activeNodeIds.has(edge.from_node_id) || !activeNodeIds.has(edge.to_node_id)) continue;
    adj.get(edge.from_node_id)!.push(edge.to_node_id);
    if (edge.is_bidirectional) {
      adj.get(edge.to_node_id)!.push(edge.from_node_id);
    }
  }

  const starts = bundle.nodes.filter(
    (n) => activeNodeIds.has(n.id) && (n.node_type === 'entrance' || n.is_public_start),
  );
  const visited = new Set<string>();
  const queue: string[] = [];
  for (const s of starts) {
    visited.add(s.id);
    queue.push(s.id);
  }
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const nb of adj.get(curr) ?? []) {
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  return visited;
}

/** Step 1: Only active branches may be selected for doctor assignment. */
export function getAssignableBranches(branches: readonly Branch[]): Branch[] {
  return branches.filter(isEntityActive);
}

/** Step 2: Only active buildings belonging to the selected branch. */
export function getAssignableBuildings(
  bundle: IndoorMapBundle | null,
  branchId: string,
): IndoorBuilding[] {
  if (!bundle || !branchId || bundle.branchId !== branchId || bundle.version.status !== 'published') {
    return [];
  }
  return bundle.buildings.filter((b) => b.branch_id === branchId && isEntityActive(b));
}

/** Step 3 & 4: Only active floors belonging to the selected building on a PUBLISHED map. */
export function getAssignableFloors(
  bundle: IndoorMapBundle | null,
  branchId: string,
  buildingId: string,
): IndoorFloor[] {
  if (!bundle || !branchId || !buildingId || bundle.branchId !== branchId || bundle.version.status !== 'published') {
    return [];
  }
  const bldOk = bundle.buildings.some((b) => b.id === buildingId && b.branch_id === branchId && isEntityActive(b));
  if (!bldOk) return [];
  return bundle.floors
    .filter((f) => f.branch_id === branchId && f.building_id === buildingId && isEntityActive(f))
    .sort((a, b) => a.sort_order - b.sort_order || a.floor_number - b.floor_number);
}

/**
 * Step 5 & 6: Only rooms satisfying ALL 7 strict conditions:
 * 1. Belongs to floorId
 * 2. Floor belongs to buildingId
 * 3. Building belongs to branchId
 * 4. Published map version
 * 5. Valid map room object (`object_type === 'room'`, non-empty code, valid `entry_node_id`)
 * 6. Active & visible
 * 7. Reachable via valid open navigation route
 */
export function getAssignableRooms(
  bundle: IndoorMapBundle | null,
  branchId: string,
  buildingId: string,
  floorId: string,
): IndoorMapObject[] {
  if (
    !bundle ||
    !branchId ||
    !buildingId ||
    !floorId ||
    bundle.branchId !== branchId ||
    bundle.version.status !== 'published'
  ) {
    return [];
  }
  const bldOk = bundle.buildings.some((b) => b.id === buildingId && b.branch_id === branchId && isEntityActive(b));
  const flOk = bundle.floors.some(
    (f) => f.id === floorId && f.building_id === buildingId && f.branch_id === branchId && isEntityActive(f),
  );
  if (!bldOk || !flOk) return [];

  const reachable = computeReachableNodeIds(bundle);

  return bundle.objects
    .filter(
      (o) =>
        o.branch_id === branchId &&
        o.building_id === buildingId &&
        o.floor_id === floorId &&
        isAssignableMedicalRoomType(o.object_type) &&
        o.is_active &&
        o.is_visible &&
        !o.is_restricted &&
        o.code.trim().length > 0 &&
        Boolean(o.entry_node_id) &&
        reachable.has(o.entry_node_id!),
    )
    .sort((a, b) => a.code.localeCompare(b.code));
}

export type DoctorLocationValidationError =
  | 'NO_PUBLISHED_MAP'
  | 'INVALID_BRANCH'
  | 'INVALID_BUILDING'
  | 'INVALID_FLOOR'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_INACTIVE'
  | 'ROOM_UNREACHABLE';

export type DoctorLocationValidationResult =
  | {
      ok: true;
      room: IndoorMapObject;
      floor: IndoorFloor;
      building: IndoorBuilding;
    }
  | {
      ok: false;
      errorCode: DoctorLocationValidationError;
      detail: string;
    };

/** Validates a full Branch -> Building -> Floor -> Room selection against the published indoor map. */
export function validateDoctorLocationHierarchy(
  selection: {
    branchId: string;
    buildingId: string;
    floorId: string;
    roomObjectId: string;
  },
  bundle: IndoorMapBundle | null,
): DoctorLocationValidationResult {
  if (!selection.branchId) {
    return { ok: false, errorCode: 'INVALID_BRANCH', detail: 'Vui lòng chọn chi nhánh làm việc.' };
  }
  if (!bundle || bundle.branchId !== selection.branchId || bundle.version.status !== 'published') {
    return {
      ok: false,
      errorCode: 'NO_PUBLISHED_MAP',
      detail: 'Chi nhánh chưa có bản đồ nội viện chính thức (đã xuất bản).',
    };
  }
  const building = bundle.buildings.find(
    (b) => b.id === selection.buildingId && b.branch_id === selection.branchId && isEntityActive(b),
  );
  if (!building) {
    return {
      ok: false,
      errorCode: 'INVALID_BUILDING',
      detail: 'Tòa nhà không hợp lệ hoặc không thuộc chi nhánh đã chọn.',
    };
  }
  const floor = bundle.floors.find(
    (f) => f.id === selection.floorId && f.building_id === building.id && f.branch_id === selection.branchId && isEntityActive(f),
  );
  if (!floor) {
    return {
      ok: false,
      errorCode: 'INVALID_FLOOR',
      detail: 'Tầng không hợp lệ hoặc không thuộc tòa nhà đã chọn.',
    };
  }
  const room = bundle.objects.find(
    (o) =>
      o.id === selection.roomObjectId &&
      o.branch_id === selection.branchId &&
      o.building_id === building.id &&
      o.floor_id === floor.id &&
      isAssignableMedicalRoomType(o.object_type),
  );
  if (!room) {
    return {
      ok: false,
      errorCode: 'ROOM_NOT_FOUND',
      detail: 'Phòng khám không tồn tại trên bản đồ tầng đã chọn.',
    };
  }
  if (!room.is_active || !room.is_visible || room.is_restricted) {
    return {
      ok: false,
      errorCode: 'ROOM_INACTIVE',
      detail: `Phòng ${room.code || room.name} đang tạm ngưng hoặc bị hạn chế.`,
    };
  }
  const reachable = computeReachableNodeIds(bundle);
  if (!room.entry_node_id || !reachable.has(room.entry_node_id)) {
    return {
      ok: false,
      errorCode: 'ROOM_UNREACHABLE',
      detail: `Phòng ${room.code || room.name} chưa có tuyến đường tiếp cận hợp lệ trên bản đồ.`,
    };
  }
  return { ok: true, room, floor, building };
}

export interface ClosedRoomImpact {
  assignment: DoctorLocationAssignment;
  reason: 'ROOM_CLOSED' | 'ROOM_REMOVED' | 'FLOOR_INACTIVE' | 'BUILDING_INACTIVE' | 'MAP_UNPUBLISHED';
  affectedAppointmentsCount: number;
  replacementRooms: IndoorMapObject[];
}

/**
 * Checks whether any active doctor assignment points to a closed/removed room and counts affected
 * upcoming appointments — NEVER mutates appointments automatically.
 */
export function detectClosedAssignedRooms(
  assignments: readonly DoctorLocationAssignment[],
  bundleByBranch: ReadonlyMap<string, IndoorMapBundle | null>,
  appointments: readonly Appointment[],
  slots: readonly TimeSlot[],
  todayIsoDate: string,
): ClosedRoomImpact[] {
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const impacts: ClosedRoomImpact[] = [];

  for (const a of assignments) {
    if (a.status !== 'active') continue;
    const bundle = bundleByBranch.get(a.branch_id) ?? null;

    const futureAppts = appointments.filter((ap) => {
      if (ap.doctor_id !== a.doctor_id) return false;
      if (ap.status !== 'pending' && ap.status !== 'confirmed') return false;
      const sl = slotById.get(ap.slot_id);
      return Boolean(sl && sl.slot_date >= todayIsoDate);
    }).length;

    if (!bundle || bundle.version.status !== 'published') {
      impacts.push({ assignment: a, reason: 'MAP_UNPUBLISHED', affectedAppointmentsCount: futureAppts, replacementRooms: [] });
      continue;
    }
    const bld = bundle.buildings.find((b) => b.id === a.building_id && isEntityActive(b));
    if (!bld) {
      impacts.push({ assignment: a, reason: 'BUILDING_INACTIVE', affectedAppointmentsCount: futureAppts, replacementRooms: [] });
      continue;
    }
    const fl = bundle.floors.find((f) => f.id === a.floor_id && f.building_id === a.building_id && isEntityActive(f));
    if (!fl) {
      impacts.push({ assignment: a, reason: 'FLOOR_INACTIVE', affectedAppointmentsCount: futureAppts, replacementRooms: [] });
      continue;
    }
    const room = bundle.objects.find((o) => o.id === a.room_object_id && isAssignableMedicalRoomType(o.object_type));
    const replacements = getAssignableRooms(bundle, a.branch_id, a.building_id, a.floor_id).filter(
      (r) => r.id !== a.room_object_id,
    );
    if (!room) {
      impacts.push({ assignment: a, reason: 'ROOM_REMOVED', affectedAppointmentsCount: futureAppts, replacementRooms: replacements });
    } else if (!room.is_active || !room.is_visible || room.is_restricted) {
      impacts.push({ assignment: a, reason: 'ROOM_CLOSED', affectedAppointmentsCount: futureAppts, replacementRooms: replacements });
    }
  }

  return impacts;
}

export interface RoomAssignedDoctorInfo {
  doctorId: string;
  fullName: string;
  specialtyName: string;
  avatarUrl: string;
  isActive: boolean;
  yearsExperience: number;
  consultationFee: number;
  isPrimary: boolean;
  scheduleNote: string;
}

/**
 * Resolves the exact list of doctors currently assigned to a specific published map room.
 * Uses active `doctor_location_assignments` + `doctor.room_object_id` as the authoritative source
 * and falls back to `room.doctor_ids` ONLY when the doctor is not actively assigned to another room,
 * ensuring a moved doctor NEVER appears in two rooms at once.
 *
 * Returns ONLY public, non-sensitive fields (never email or personal phone).
 */
export function getRoomAssignedDoctors(
  room: IndoorMapObject,
  doctors: readonly Doctor[],
  profiles: readonly Profile[],
  specialties: readonly Specialty[],
  assignments: readonly DoctorLocationAssignment[],
): RoomAssignedDoctorInfo[] {
  const doctorById = new Map(doctors.map((d) => [d.id, d]));
  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const specialtyById = new Map(specialties.map((s) => [s.id, s]));

  const activeAssignments = assignments.filter((a) => a.status === 'active');
  const activeAssignsByDoctor = new Map<string, DoctorLocationAssignment[]>();
  for (const a of activeAssignments) {
    const list = activeAssignsByDoctor.get(a.doctor_id) ?? [];
    list.push(a);
    activeAssignsByDoctor.set(a.doctor_id, list);
  }

  const matched = new Map<string, { isPrimary: boolean; scheduleNote: string }>();

  // 1. Authoritative active doctor_location_assignments targeting this room
  for (const a of activeAssignments) {
    if (a.room_object_id === room.id) {
      const prev = matched.get(a.doctor_id);
      matched.set(a.doctor_id, {
        isPrimary: Boolean(prev?.isPrimary || a.is_primary),
        scheduleNote: a.schedule_note || prev?.scheduleNote || '',
      });
    }
  }

  // 2. Doctors whose primary structured room_object_id points directly to this room
  for (const d of doctors) {
    if (d.room_object_id === room.id && !matched.has(d.id)) {
      matched.set(d.id, { isPrimary: true, scheduleNote: '' });
    }
  }

  // 3. Legacy room.doctor_ids fallback ONLY if doctor has no authoritative room_object_id / active assignment elsewhere
  for (const docId of room.doctor_ids) {
    if (matched.has(docId)) continue;
    const d = doctorById.get(docId);
    if (!d) continue;
    if (d.room_object_id && d.room_object_id !== room.id) continue;
    const docAssigns = activeAssignsByDoctor.get(docId);
    if (docAssigns && docAssigns.length > 0 && !docAssigns.some((a) => a.room_object_id === room.id)) continue;
    matched.set(docId, { isPrimary: true, scheduleNote: '' });
  }

  const results: RoomAssignedDoctorInfo[] = [];
  for (const [docId, meta] of matched.entries()) {
    const d = doctorById.get(docId);
    if (!d) continue;
    const prof = profileById.get(d.profile_id);
    const spec = specialtyById.get(d.specialty_id);
    results.push({
      doctorId: d.id,
      fullName: prof?.full_name ?? '',
      specialtyName: spec?.name ?? '',
      avatarUrl: prof?.avatar_url ?? '',
      isActive: d.is_active,
      yearsExperience: d.years_experience,
      consultationFee: d.consultation_fee,
      isPrimary: meta.isPrimary,
      scheduleNote: meta.scheduleNote,
    });
  }

  return results.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.fullName.localeCompare(b.fullName, 'vi');
  });
}
