"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.INDOOR_HARDWARE_ADAPTERS = void 0;
exports.registerIndoorPersistListener = registerIndoorPersistListener;
exports.getIndoorSyncSnapshot = getIndoorSyncSnapshot;
exports.applySyncedIndoorSnapshot = applySyncedIndoorSnapshot;
exports.getPublishedIndoorMap = getPublishedIndoorMap;
exports.searchIndoorRooms = searchIndoorRooms;
exports.getAppointmentIndoorTarget = getAppointmentIndoorTarget;
exports.getDoctorIndoorWorkspace = getDoctorIndoorWorkspace;
exports.resolveIndoorQrCode = resolveIndoorQrCode;
exports.calculateIndoorRoute = calculateIndoorRoute;
exports.adminListIndoorVersions = adminListIndoorVersions;
exports.adminGetMapVersionBundle = adminGetMapVersionBundle;
exports.adminSaveBuilding = adminSaveBuilding;
exports.adminSaveFloor = adminSaveFloor;
exports.adminCreateDraftMap = adminCreateDraftMap;
exports.adminSaveDraftContents = adminSaveDraftContents;
exports.adminValidateMapVersion = adminValidateMapVersion;
exports.adminPublishMapVersion = adminPublishMapVersion;
exports.adminRollbackMapVersion = adminRollbackMapVersion;
exports.adminToggleEdgeOpenStatus = adminToggleEdgeOpenStatus;
exports.adminCreateQrLocation = adminCreateQrLocation;
/**
 * Hospital Indoor Navigation Repository (R5: pure TS, no React/RN/Expo imports).
 *
 * Enforces strict RBAC (`requireAdmin` on all mutations), branch isolation,
 * Draft/Published/Archived map versioning, pre-publish validation, QR verification,
 * real-time sync persistence hook, and patient/doctor read APIs.
 */
const indoor_routing_1 = require("../domain/indoor-routing");
const indoor_types_1 = require("../domain/indoor-types");
const indoor_validation_1 = require("../domain/indoor-validation");
const errors_1 = require("../errors");
const store_1 = require("./store");
let persistListener = null;
function registerIndoorPersistListener(listener) {
    persistListener = listener;
}
function getIndoorSyncSnapshot() {
    return {
        indoor: {
            buildings: store_1.db.indoor.buildings.map((x) => ({ ...x })),
            floors: store_1.db.indoor.floors.map((x) => ({ ...x })),
            mapVersions: store_1.db.indoor.mapVersions.map((x) => ({ ...x })),
            objects: store_1.db.indoor.objects.map((x) => ({ ...x, doctor_ids: [...x.doctor_ids], service_tags: [...x.service_tags] })),
            nodes: store_1.db.indoor.nodes.map((x) => ({ ...x })),
            edges: store_1.db.indoor.edges.map((x) => ({ ...x })),
            qrLocations: store_1.db.indoor.qrLocations.map((x) => ({ ...x })),
            changeHistory: store_1.db.indoor.changeHistory.map((x) => ({ ...x })),
        },
        syncedAt: (0, store_1.nowIso)(),
    };
}
function applySyncedIndoorSnapshot(snapshot) {
    if (!snapshot.indoor || !Array.isArray(snapshot.indoor.mapVersions))
        return false;
    // Only apply if incoming snapshot has at least as many or newer updates
    const currentMax = store_1.db.indoor.mapVersions.reduce((acc, v) => (v.updated_at > acc ? v.updated_at : acc), '');
    const incomingMax = snapshot.indoor.mapVersions.reduce((acc, v) => (v.updated_at > acc ? v.updated_at : acc), '');
    if (incomingMax && currentMax && incomingMax < currentMax) {
        return false;
    }
    store_1.db.indoor = {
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
    (0, store_1.emitChange)();
    return true;
}
async function persistAndEmit() {
    (0, store_1.emitChange)();
    if (persistListener) {
        await persistListener(getIndoorSyncSnapshot());
    }
}
function recordHistory(branchId, mapVersionId, action, actorId, actorName, summary) {
    store_1.db.indoor.changeHistory.unshift({
        id: 'ich-' + (0, store_1.uid)(),
        branch_id: branchId,
        map_version_id: mapVersionId,
        action,
        actor_id: actorId,
        actor_name: actorName,
        summary,
        created_at: (0, store_1.nowIso)(),
    });
}
function assembleBundle(branchId, version) {
    return {
        branchId,
        version: { ...version },
        buildings: store_1.db.indoor.buildings
            .filter((b) => b.branch_id === branchId && b.is_active)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((b) => ({ ...b })),
        floors: store_1.db.indoor.floors
            .filter((f) => f.branch_id === branchId && f.is_active)
            .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order)
            .map((f) => ({ ...f })),
        objects: store_1.db.indoor.objects
            .filter((o) => o.map_version_id === version.id && o.branch_id === branchId)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((o) => ({ ...o, doctor_ids: [...o.doctor_ids], service_tags: [...o.service_tags] })),
        nodes: store_1.db.indoor.nodes
            .filter((n) => n.map_version_id === version.id && n.branch_id === branchId)
            .map((n) => ({ ...n })),
        edges: store_1.db.indoor.edges
            .filter((e) => e.map_version_id === version.id && e.branch_id === branchId)
            .map((e) => ({ ...e })),
        qrLocations: store_1.db.indoor.qrLocations
            .filter((q) => q.map_version_id === version.id && q.branch_id === branchId)
            .map((q) => ({ ...q })),
    };
}
// ============================================================================
// PUBLIC / PATIENT / DOCTOR READ APIS (strictly published versions only!)
// ============================================================================
/** Returns the currently published indoor map bundle for a branch (never exposes drafts). */
async function getPublishedIndoorMap(branchId) {
    await (0, store_1.delay)(40);
    const published = store_1.db.indoor.mapVersions
        .filter((v) => v.branch_id === branchId && v.status === 'published')
        .sort((a, b) => b.version_number - a.version_number)[0];
    if (!published)
        return null;
    return assembleBundle(branchId, published);
}
/** Searches rooms & facilities in the published indoor map of a branch. */
async function searchIndoorRooms(branchId, options = {}) {
    await (0, store_1.delay)(40);
    const bundle = await getPublishedIndoorMap(branchId);
    if (!bundle)
        return [];
    const q = (options.query ?? '').trim().toLowerCase();
    const buildingById = new Map(bundle.buildings.map((b) => [b.id, b]));
    const floorById = new Map(bundle.floors.map((f) => [f.id, f]));
    const doctorById = new Map(store_1.db.doctors.map((d) => [d.id, d]));
    const profileById = new Map(store_1.db.profiles.map((p) => [p.id, p]));
    const specialtyById = new Map(store_1.db.specialties.map((s) => [s.id, s]));
    const results = [];
    for (const obj of bundle.objects) {
        if (!obj.is_active || !obj.is_visible)
            continue;
        if (obj.object_type === 'wall' || obj.object_type === 'corridor' || obj.object_type === 'restricted_area')
            continue;
        if (!obj.entry_node_id)
            continue;
        if (options.buildingId && obj.building_id !== options.buildingId)
            continue;
        if (options.floorId && obj.floor_id !== options.floorId)
            continue;
        if (options.objectType && options.objectType !== 'all' && obj.object_type !== options.objectType)
            continue;
        if (options.amenitiesOnly && !indoor_types_1.AMENITY_OBJECT_TYPES.has(obj.object_type))
            continue;
        const building = buildingById.get(obj.building_id);
        const floor = floorById.get(obj.floor_id);
        if (!building || !floor)
            continue;
        const matchedDoctors = obj.doctor_ids
            .map((docId) => {
            const doc = doctorById.get(docId);
            if (!doc)
                return null;
            const prof = profileById.get(doc.profile_id);
            const spec = specialtyById.get(doc.specialty_id);
            return {
                id: doc.id,
                name: prof?.full_name ?? '',
                specialtyName: spec?.name ?? '',
            };
        })
            .filter((x) => x !== null);
        let score = 1;
        if (q) {
            const codeLower = obj.code.toLowerCase();
            const nameLower = obj.name.toLowerCase();
            const deptLower = obj.department.toLowerCase();
            const descLower = obj.description.toLowerCase();
            const tagsLower = obj.service_tags.join(' ').toLowerCase();
            const docText = matchedDoctors.map((d) => `${d.name} ${d.specialtyName}`).join(' ').toLowerCase();
            const locText = `${building.name} ${floor.name}`.toLowerCase();
            if (codeLower === q)
                score = 100;
            else if (codeLower.includes(q))
                score = 80;
            else if (nameLower.includes(q))
                score = 70;
            else if (deptLower.includes(q))
                score = 60;
            else if (docText.includes(q))
                score = 55;
            else if (tagsLower.includes(q))
                score = 45;
            else if (locText.includes(q) || descLower.includes(q))
                score = 25;
            else
                continue;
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
/**
 * Resolves the latest published indoor room for an appointment (by doctor_id first, then room code).
 * Detects if the room moved to a different code/floor than the doctor's legacy text field.
 */
async function getAppointmentIndoorTarget(appointmentId) {
    await (0, store_1.delay)(40);
    const appt = store_1.db.appointments.find((a) => a.id === appointmentId);
    if (!appt)
        return null;
    const doc = store_1.db.doctors.find((d) => d.id === appt.doctor_id);
    if (!doc)
        return null;
    const prof = store_1.db.profiles.find((p) => p.id === doc.profile_id);
    const spec = store_1.db.specialties.find((s) => s.id === doc.specialty_id);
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
    const roomByDoctor = bundle.objects.find((o) => o.is_active && o.object_type === 'room' && o.doctor_ids.includes(doc.id));
    const roomByCode = bundle.objects.find((o) => o.is_active &&
        o.object_type === 'room' &&
        doc.room.trim() !== '' &&
        o.code.trim().toLowerCase() === doc.room.trim().toLowerCase());
    const room = roomByDoctor ?? roomByCode ?? null;
    const building = room ? bundle.buildings.find((b) => b.id === room.building_id) ?? null : null;
    const floor = room ? bundle.floors.find((f) => f.id === room.floor_id) ?? null : null;
    let roomChangedNotice = null;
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
async function getDoctorIndoorWorkspace(userId) {
    await (0, store_1.delay)(40);
    const doc = store_1.db.doctors.find((d) => d.profile_id === userId || d.id === userId);
    if (!doc)
        return null;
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
    const assignedRoom = bundle.objects.find((o) => o.is_active && o.object_type === 'room' && o.doctor_ids.includes(doc.id)) ??
        bundle.objects.find((o) => o.is_active &&
            o.object_type === 'room' &&
            doc.room.trim() !== '' &&
            o.code.trim().toLowerCase() === doc.room.trim().toLowerCase()) ??
        null;
    const building = assignedRoom ? bundle.buildings.find((b) => b.id === assignedRoom.building_id) ?? null : null;
    const floor = assignedRoom ? bundle.floors.find((f) => f.id === assignedRoom.floor_id) ?? null : null;
    const roomChangedNotice = assignedRoom && doc.room.trim() && assignedRoom.code.trim().toLowerCase() !== doc.room.trim().toLowerCase()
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
/**
 * Verifies a scanned indoor QR code against the server/repository record.
 * Checks version validity (rejects QR from archived/outdated map versions) and branch match.
 * Never trusts raw coordinates from the client.
 */
async function resolveIndoorQrCode(qrCode, expectedBranchId) {
    await (0, store_1.delay)(40);
    const trimmed = qrCode.trim();
    const parsed = (0, indoor_routing_1.verifyIndoorQrFormat)(trimmed);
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
        const archivedMatch = store_1.db.indoor.qrLocations.find((q) => q.branch_id === parsed.branchId &&
            q.id === parsed.qrId &&
            q.qr_code === trimmed &&
            q.map_version_id !== bundle.version.id);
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
            resolvedAtIso: (0, store_1.nowIso)(),
        },
    };
}
/** Computes a route on the latest published indoor map (or an explicit draft bundle for Admin preview). */
async function calculateIndoorRoute(params) {
    await (0, store_1.delay)(30);
    const bundle = params.previewBundle ?? (await getPublishedIndoorMap(params.branchId));
    if (!bundle) {
        return {
            ok: false,
            errorCode: 'NO_PUBLISHED_MAP',
            detail: 'Chi nhánh này chưa có sơ đồ nội viện được xuất bản.',
        };
    }
    return (0, indoor_routing_1.computeIndoorRoute)(bundle, {
        startNodeId: params.startNodeId,
        destinationRoomId: params.destinationRoomId,
        destinationNodeId: params.destinationNodeId,
        criteria: params.criteria,
    });
}
// ============================================================================
// OPEN HARDWARE POSITIONING ADAPTERS (honest capability reporting)
// ============================================================================
exports.INDOOR_HARDWARE_ADAPTERS = [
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
async function adminListIndoorVersions(adminId, branchId) {
    await (0, store_1.delay)(40);
    (0, store_1.requireAdmin)(adminId);
    return {
        versions: store_1.db.indoor.mapVersions
            .filter((v) => v.branch_id === branchId)
            .sort((a, b) => b.version_number - a.version_number)
            .map((v) => ({ ...v })),
        buildings: store_1.db.indoor.buildings
            .filter((b) => b.branch_id === branchId)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((b) => ({ ...b })),
        floors: store_1.db.indoor.floors
            .filter((f) => f.branch_id === branchId)
            .sort((a, b) => a.floor_number - b.floor_number || a.sort_order - b.sort_order)
            .map((f) => ({ ...f })),
        history: store_1.db.indoor.changeHistory
            .filter((h) => h.branch_id === branchId)
            .map((h) => ({ ...h })),
    };
}
async function adminGetMapVersionBundle(adminId, versionId) {
    await (0, store_1.delay)(40);
    (0, store_1.requireAdmin)(adminId);
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === versionId);
    if (!ver)
        return null;
    return assembleBundle(ver.branch_id, ver);
}
async function adminSaveBuilding(adminId, input) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    const branch = store_1.db.branches.find((b) => b.id === input.branch_id);
    if (!branch)
        throw new errors_1.AppError('NOT_FOUND');
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase();
    if (!name || !code)
        throw new errors_1.AppError('VALIDATION');
    const ts = (0, store_1.nowIso)();
    if (input.id) {
        const existing = store_1.db.indoor.buildings.find((b) => b.id === input.id && b.branch_id === input.branch_id);
        if (!existing)
            throw new errors_1.AppError('NOT_FOUND');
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
    const created = {
        id: 'bld-' + (0, store_1.uid)(),
        branch_id: input.branch_id,
        code,
        name,
        zone_name: (input.zone_name ?? '').trim(),
        description: (input.description ?? '').trim(),
        sort_order: input.sort_order ?? store_1.db.indoor.buildings.filter((b) => b.branch_id === input.branch_id).length + 1,
        is_active: input.is_active ?? true,
        created_at: ts,
        updated_at: ts,
    };
    store_1.db.indoor.buildings.push(created);
    recordHistory(input.branch_id, null, 'create_building', adminId, admin.full_name, `Tạo tòa nhà ${name} (${code})`);
    await persistAndEmit();
    return { ...created };
}
async function adminSaveFloor(adminId, input) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    const building = store_1.db.indoor.buildings.find((b) => b.id === input.building_id && b.branch_id === input.branch_id);
    if (!building)
        throw new errors_1.AppError('NOT_FOUND');
    const name = input.name.trim();
    if (!name || !Number.isFinite(input.width_meters) || input.width_meters <= 0 || !Number.isFinite(input.height_meters) || input.height_meters <= 0) {
        throw new errors_1.AppError('VALIDATION');
    }
    const ts = (0, store_1.nowIso)();
    if (input.id) {
        const existing = store_1.db.indoor.floors.find((f) => f.id === input.id && f.branch_id === input.branch_id);
        if (!existing)
            throw new errors_1.AppError('NOT_FOUND');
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
    const created = {
        id: 'fl-' + (0, store_1.uid)(),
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
    store_1.db.indoor.floors.push(created);
    recordHistory(input.branch_id, null, 'create_floor', adminId, admin.full_name, `Tạo ${name} tại ${building.name}`);
    await persistAndEmit();
    return { ...created };
}
/**
 * Creates a new editable Draft map version for a branch.
 * If `cloneFromVersionId` is provided (or a published version exists), deep-clones all objects,
 * nodes, edges, and QR locations so editing NEVER mutates the live published map!
 */
async function adminCreateDraftMap(adminId, branchId, options = {}) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    if (!store_1.db.branches.some((b) => b.id === branchId))
        throw new errors_1.AppError('NOT_FOUND');
    const branchVersions = store_1.db.indoor.mapVersions.filter((v) => v.branch_id === branchId);
    const nextNumber = branchVersions.reduce((m, v) => Math.max(m, v.version_number), 0) + 1;
    const sourceVersion = options.empty
        ? null
        : options.cloneFromVersionId
            ? branchVersions.find((v) => v.id === options.cloneFromVersionId) ?? null
            : branchVersions.find((v) => v.status === 'published') ?? null;
    const ts = (0, store_1.nowIso)();
    const newVerId = `mv-${branchId}-v${nextNumber}-${(0, store_1.uid)().slice(0, 4)}`;
    const createdVersion = {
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
    store_1.db.indoor.mapVersions.push(createdVersion);
    if (sourceVersion) {
        // Deep-clone objects, nodes, edges, QR locations with preserved intra-version IDs or remapped IDs
        const srcObjects = store_1.db.indoor.objects.filter((o) => o.map_version_id === sourceVersion.id);
        const srcNodes = store_1.db.indoor.nodes.filter((n) => n.map_version_id === sourceVersion.id);
        const srcEdges = store_1.db.indoor.edges.filter((e) => e.map_version_id === sourceVersion.id);
        const srcQrs = store_1.db.indoor.qrLocations.filter((q) => q.map_version_id === sourceVersion.id);
        const objIdMap = new Map();
        const nodeIdMap = new Map();
        for (const o of srcObjects)
            objIdMap.set(o.id, 'obj-' + (0, store_1.uid)());
        for (const n of srcNodes)
            nodeIdMap.set(n.id, 'n-' + (0, store_1.uid)());
        for (const o of srcObjects) {
            store_1.db.indoor.objects.push({
                ...o,
                id: objIdMap.get(o.id),
                map_version_id: newVerId,
                entry_node_id: o.entry_node_id ? (nodeIdMap.get(o.entry_node_id) ?? null) : null,
                doctor_ids: [...o.doctor_ids],
                service_tags: [...o.service_tags],
            });
        }
        for (const n of srcNodes) {
            store_1.db.indoor.nodes.push({
                ...n,
                id: nodeIdMap.get(n.id),
                map_version_id: newVerId,
                room_id: n.room_id ? (objIdMap.get(n.room_id) ?? null) : null,
            });
        }
        for (const e of srcEdges) {
            const fromId = nodeIdMap.get(e.from_node_id);
            const toId = nodeIdMap.get(e.to_node_id);
            if (!fromId || !toId)
                continue;
            store_1.db.indoor.edges.push({
                ...e,
                id: 'e-' + (0, store_1.uid)(),
                map_version_id: newVerId,
                from_node_id: fromId,
                to_node_id: toId,
            });
        }
        for (const q of srcQrs) {
            const mappedNode = nodeIdMap.get(q.node_id);
            if (!mappedNode)
                continue;
            // Preserve qr_code and id prefix across versions so physical printed QR stickers keep working!
            store_1.db.indoor.qrLocations.push({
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
async function adminSaveDraftContents(adminId, versionId, payload) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === versionId);
    if (!ver)
        throw new errors_1.AppError('NOT_FOUND');
    if (ver.status !== 'draft')
        throw new errors_1.AppError('INDOOR_VERSION_LOCKED');
    if (payload.title !== undefined)
        ver.title = payload.title.trim() || ver.title;
    if (payload.notes !== undefined)
        ver.notes = payload.notes.trim();
    ver.updated_at = (0, store_1.nowIso)();
    store_1.db.indoor.objects = store_1.db.indoor.objects.filter((o) => o.map_version_id !== versionId);
    store_1.db.indoor.nodes = store_1.db.indoor.nodes.filter((n) => n.map_version_id !== versionId);
    store_1.db.indoor.edges = store_1.db.indoor.edges.filter((e) => e.map_version_id !== versionId);
    for (const o of payload.objects) {
        store_1.db.indoor.objects.push({
            ...o,
            map_version_id: versionId,
            branch_id: ver.branch_id,
            doctor_ids: [...o.doctor_ids],
            service_tags: [...o.service_tags],
        });
    }
    for (const n of payload.nodes) {
        store_1.db.indoor.nodes.push({ ...n, map_version_id: versionId, branch_id: ver.branch_id });
    }
    for (const e of payload.edges) {
        store_1.db.indoor.edges.push({ ...e, map_version_id: versionId, branch_id: ver.branch_id });
    }
    if (payload.qrLocations) {
        store_1.db.indoor.qrLocations = store_1.db.indoor.qrLocations.filter((q) => q.map_version_id !== versionId);
        for (const q of payload.qrLocations) {
            store_1.db.indoor.qrLocations.push({ ...q, map_version_id: versionId, branch_id: ver.branch_id });
        }
    }
    recordHistory(ver.branch_id, versionId, 'save_draft', adminId, admin.full_name, `Lưu bản nháp v${ver.version_number}`);
    await persistAndEmit();
    return assembleBundle(ver.branch_id, ver);
}
/** Validates a draft or published map version without modifying it. */
async function adminValidateMapVersion(adminId, versionId) {
    await (0, store_1.delay)(30);
    (0, store_1.requireAdmin)(adminId);
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === versionId);
    if (!ver)
        throw new errors_1.AppError('NOT_FOUND');
    const bundle = assembleBundle(ver.branch_id, ver);
    return (0, indoor_validation_1.validateIndoorMapBundle)(bundle);
}
/**
 * Validates and publishes a DRAFT map version.
 * - Blocks publication if any severity='error' validation issue exists.
 * - Archives the previously published version of the same branch.
 * - Records immutable history & audit log.
 */
async function adminPublishMapVersion(adminId, versionId) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === versionId);
    if (!ver)
        throw new errors_1.AppError('NOT_FOUND');
    if (ver.status !== 'draft')
        throw new errors_1.AppError('INDOOR_VERSION_LOCKED');
    const bundle = assembleBundle(ver.branch_id, ver);
    const report = (0, indoor_validation_1.validateIndoorMapBundle)(bundle);
    if (!report.isValid) {
        return { published: false, report, version: { ...ver } };
    }
    const ts = (0, store_1.nowIso)();
    // Archive previous published versions for this branch ONLY
    for (const existing of store_1.db.indoor.mapVersions) {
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
    (0, store_1.writeAuditLog)({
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
async function adminRollbackMapVersion(adminId, targetVersionId) {
    await (0, store_1.delay)(60);
    const admin = (0, store_1.requireAdmin)(adminId);
    const target = store_1.db.indoor.mapVersions.find((v) => v.id === targetVersionId);
    if (!target)
        throw new errors_1.AppError('NOT_FOUND');
    if (target.status !== 'archived')
        throw new errors_1.AppError('ACTION_NOT_ALLOWED');
    const report = (0, indoor_validation_1.validateIndoorMapBundle)(assembleBundle(target.branch_id, target));
    if (!report.isValid)
        throw new errors_1.AppError('INDOOR_MAP_INVALID');
    const ts = (0, store_1.nowIso)();
    for (const existing of store_1.db.indoor.mapVersions) {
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
    recordHistory(target.branch_id, target.id, 'rollback_map', adminId, admin.full_name, `Khôi phục sơ đồ về phiên bản v${target.version_number}`);
    (0, store_1.writeAuditLog)({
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
async function adminToggleEdgeOpenStatus(adminId, edgeId, isOpen, closedReason = '') {
    await (0, store_1.delay)(50);
    const admin = (0, store_1.requireAdmin)(adminId);
    const edge = store_1.db.indoor.edges.find((e) => e.id === edgeId);
    if (!edge)
        throw new errors_1.AppError('NOT_FOUND');
    edge.is_open = isOpen;
    edge.closed_reason = isOpen ? '' : closedReason.trim() || 'Đang sửa chữa / tạm đóng';
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === edge.map_version_id);
    if (ver)
        ver.updated_at = (0, store_1.nowIso)();
    recordHistory(edge.branch_id, edge.map_version_id, 'toggle_edge_status', adminId, admin.full_name, isOpen ? `Mở lại đoạn đường ${edge.id}` : `Đóng đoạn đường ${edge.id}: ${edge.closed_reason}`);
    (0, store_1.writeAuditLog)({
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
async function adminCreateQrLocation(adminId, input) {
    await (0, store_1.delay)(50);
    const admin = (0, store_1.requireAdmin)(adminId);
    const ver = store_1.db.indoor.mapVersions.find((v) => v.id === input.map_version_id);
    if (!ver)
        throw new errors_1.AppError('NOT_FOUND');
    const node = store_1.db.indoor.nodes.find((n) => n.id === input.node_id && n.map_version_id === input.map_version_id);
    if (!node)
        throw new errors_1.AppError('NOT_FOUND');
    const label = input.label.trim();
    if (!label)
        throw new errors_1.AppError('VALIDATION');
    const qrId = `qr-${ver.branch_id}-${(0, store_1.uid)().slice(0, 6)}`;
    const created = {
        id: qrId,
        map_version_id: ver.id,
        branch_id: ver.branch_id,
        building_id: node.building_id,
        floor_id: node.floor_id,
        node_id: node.id,
        qr_code: (0, indoor_routing_1.buildIndoorQrCode)(ver.branch_id, qrId),
        label,
        location_hint: (input.location_hint ?? '').trim(),
        is_active: true,
        created_at: (0, store_1.nowIso)(),
    };
    store_1.db.indoor.qrLocations.push(created);
    ver.updated_at = (0, store_1.nowIso)();
    recordHistory(ver.branch_id, ver.id, 'create_qr', adminId, admin.full_name, `Tạo mã QR "${label}"`);
    await persistAndEmit();
    return { ...created };
}
