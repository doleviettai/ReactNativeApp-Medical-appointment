"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_NOMINATIM_BASE_URL = void 0;
exports.registerBranchPersistListener = registerBranchPersistListener;
exports.getBranchSyncSnapshot = getBranchSyncSnapshot;
exports.applySyncedBranchSnapshot = applySyncedBranchSnapshot;
exports.listBranches = listBranches;
exports.getBranchById = getBranchById;
exports.getBranchForDoctor = getBranchForDoctor;
exports.getBranchForAppointment = getBranchForAppointment;
exports.adminSaveBranch = adminSaveBranch;
exports.adminListBranchLocationHistory = adminListBranchLocationHistory;
exports.searchAddresses = searchAddresses;
exports.reverseGeocode = reverseGeocode;
exports.fetchRouteEstimate = fetchRouteEstimate;
exports.fetchNavigationRoute = fetchNavigationRoute;
exports.scheduleTravelReminder = scheduleTravelReminder;
/**
 * Centralized Clinic Branch Catalog, Dynamic Location Management, Versioning, Audit History,
 * Geocoding, Routing Provider Adapter, and Travel Reminders (R5: pure TS).
 */
const env_1 = require("../config/env");
const geo_rules_1 = require("../domain/geo-rules");
const navigation_rules_1 = require("../domain/navigation-rules");
const errors_1 = require("../errors");
const store_1 = require("./store");
exports.DEFAULT_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';
let persistListener = null;
/**
 * Registers a platform persistence & realtime broadcast hook (e.g. IndexedDB + BroadcastChannel on Web,
 * persistent storage on Native, or Supabase Realtime) without coupling pure `src/core` to platform APIs.
 */
function registerBranchPersistListener(listener) {
    persistListener = listener;
}
function getBranchSyncSnapshot() {
    return {
        branches: store_1.db.branches.map((b) => ({ ...b })),
        history: store_1.db.branchLocationHistory.map((h) => ({ ...h })),
        syncedAt: (0, store_1.nowIso)(),
    };
}
/**
 * Merges incoming centralized branch records using `location_version` and `updated_at`
 * so stale cache data NEVER overwrites newer clinic coordinates.
 * Immediately emits change notifications so active Admin/Doctor/Patient views update in real time.
 */
function applySyncedBranchSnapshot(snapshot) {
    let changed = false;
    if (Array.isArray(snapshot.branches)) {
        for (const incoming of snapshot.branches) {
            if (!incoming || typeof incoming.id !== 'string' || !incoming.name?.trim() || !incoming.address?.trim()) {
                continue;
            }
            if (incoming.latitude !== null || incoming.longitude !== null) {
                if (!(0, geo_rules_1.isValidCoordinates)(incoming.latitude, incoming.longitude))
                    continue;
            }
            const idx = store_1.db.branches.findIndex((b) => b.id === incoming.id);
            if (idx === -1) {
                store_1.db.branches.push({
                    ...incoming,
                    city: incoming.city ?? '',
                    district: incoming.district ?? '',
                    location_version: Math.max(1, Number(incoming.location_version) || 1),
                    updated_by: incoming.updated_by ?? null,
                });
                changed = true;
            }
            else if ((0, geo_rules_1.isNewerBranchVersion)(incoming, store_1.db.branches[idx])) {
                store_1.db.branches[idx] = {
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
        const existingIds = new Set(store_1.db.branchLocationHistory.map((h) => h.id));
        for (const h of snapshot.history) {
            if (h && typeof h.id === 'string' && !existingIds.has(h.id)) {
                store_1.db.branchLocationHistory.push({ ...h });
                existingIds.add(h.id);
                changed = true;
            }
        }
        if (changed) {
            store_1.db.branchLocationHistory.sort((a, b) => b.changed_at.localeCompare(a.changed_at));
        }
    }
    if (changed) {
        (0, store_1.emitChange)();
    }
    return changed;
}
async function listBranches(filter = {}) {
    await (0, store_1.delay)(60);
    let allowedBranchIds = null;
    if (filter.doctorId) {
        const doc = store_1.db.doctors.find((d) => d.id === filter.doctorId);
        allowedBranchIds = new Set(doc?.branch_id ? [doc.branch_id] : []);
    }
    else if (filter.specialtyId) {
        allowedBranchIds = new Set(store_1.db.doctors
            .filter((d) => d.is_active && d.specialty_id === filter.specialtyId && d.branch_id)
            .map((d) => d.branch_id));
    }
    const scoped = store_1.db.branches
        .filter((b) => (filter.includeInactive ? true : b.is_active))
        .filter((b) => (allowedBranchIds ? allowedBranchIds.has(b.id) : true));
    const filtered = (0, geo_rules_1.filterAndSortBranches)(scoped, {
        query: filter.query,
        city: filter.city,
        district: filter.district,
        userCoords: filter.userCoords,
        maxDistanceKm: filter.maxDistanceKm,
    });
    return filtered.map((item) => ({ ...item.branch }));
}
async function getBranchById(branchId) {
    await (0, store_1.delay)(40);
    const found = store_1.db.branches.find((b) => b.id === branchId);
    return found ? { ...found } : null;
}
/** Returns the centralized branch assigned to a doctor (always reflects Admin's latest coordinates). */
async function getBranchForDoctor(userId) {
    await (0, store_1.delay)(40);
    const doc = store_1.db.doctors.find((d) => d.profile_id === userId || d.id === userId);
    if (!doc?.branch_id)
        return null;
    const found = store_1.db.branches.find((b) => b.id === doc.branch_id);
    return found ? { ...found } : null;
}
/** Returns the centralized branch linked to a specific appointment. */
async function getBranchForAppointment(appointmentId) {
    await (0, store_1.delay)(40);
    const appt = store_1.db.appointments.find((a) => a.id === appointmentId);
    if (!appt)
        return null;
    const doc = store_1.db.doctors.find((d) => d.id === appt.doctor_id);
    const branchId = appt.branch_id ?? doc?.branch_id;
    if (!branchId)
        return null;
    const found = store_1.db.branches.find((b) => b.id === branchId);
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
async function adminSaveBranch(adminId, input) {
    await (0, store_1.delay)(120);
    const adminProfile = (0, store_1.requireAdmin)(adminId);
    const name = input.name.trim();
    const address = input.address.trim();
    const city = (input.city ?? '').trim();
    const district = (input.district ?? '').trim();
    const reason = (input.reason ?? '').trim();
    if (!name || !address)
        throw new errors_1.AppError('VALIDATION');
    if (input.latitude === null || input.longitude === null || !(0, geo_rules_1.isValidCoordinates)(input.latitude, input.longitude)) {
        throw new errors_1.AppError('INVALID_COORDINATES');
    }
    const lat = Math.round(input.latitude * 1_000_000) / 1_000_000;
    const lng = Math.round(input.longitude * 1_000_000) / 1_000_000;
    const ts = (0, store_1.nowIso)();
    if (input.id) {
        const existing = store_1.db.branches.find((b) => b.id === input.id);
        if (!existing)
            throw new errors_1.AppError('NOT_FOUND');
        const before = { ...existing };
        const nextVersion = (existing.location_version || 1) + 1;
        Object.assign(existing, {
            name,
            address,
            city,
            district,
            latitude: lat,
            longitude: lng,
            phone: input.phone.trim(),
            emergency_phone: input.emergency_phone.trim(),
            operating_hours: input.operating_hours.trim(),
            contact_email: input.contact_email.trim(),
            is_active: input.is_active,
            location_version: nextVersion,
            updated_by: adminId,
            updated_at: ts,
        });
        const historyEntry = {
            id: 'blh-' + (0, store_1.uid)(),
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
        store_1.db.branchLocationHistory.unshift(historyEntry);
        (0, store_1.writeAuditLog)({
            actorId: adminId,
            actorRole: 'admin',
            action: 'update_branch',
            entityType: 'branch',
            entityId: existing.id,
            beforeData: before,
            afterData: { ...existing },
            reason: historyEntry.reason,
        });
        (0, store_1.emitChange)();
        if (persistListener) {
            await persistListener(getBranchSyncSnapshot());
        }
        return { ...existing };
    }
    const created = {
        id: 'b-' + (0, store_1.uid)(),
        name,
        address,
        city,
        district,
        latitude: lat,
        longitude: lng,
        phone: input.phone.trim(),
        emergency_phone: input.emergency_phone.trim(),
        operating_hours: input.operating_hours.trim(),
        contact_email: input.contact_email.trim(),
        is_active: input.is_active,
        location_version: 1,
        updated_by: adminId,
        created_at: ts,
        updated_at: ts,
    };
    store_1.db.branches.push(created);
    const historyEntry = {
        id: 'blh-' + (0, store_1.uid)(),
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
    store_1.db.branchLocationHistory.unshift(historyEntry);
    (0, store_1.writeAuditLog)({
        actorId: adminId,
        actorRole: 'admin',
        action: 'update_branch',
        entityType: 'branch',
        entityId: created.id,
        beforeData: null,
        afterData: { ...created },
        reason: historyEntry.reason,
    });
    (0, store_1.emitChange)();
    if (persistListener) {
        await persistListener(getBranchSyncSnapshot());
    }
    return { ...created };
}
/** Admin-only audit history of clinic location updates. */
async function adminListBranchLocationHistory(adminId, branchId) {
    await (0, store_1.delay)(60);
    (0, store_1.requireAdmin)(adminId);
    return store_1.db.branchLocationHistory
        .filter((h) => (branchId ? h.branch_id === branchId : true))
        .map((h) => ({ ...h }));
}
/** Creates a combined timeout + external AbortSignal controller (pure TS, works on Web/RN/Node). */
function createLinkedAbortController(externalSignal, timeoutMs = 10_000) {
    if (typeof AbortController === 'undefined') {
        return { signal: externalSignal, didTimeout: () => false, cleanup: () => { } };
    }
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
        if (externalSignal.aborted) {
            controller.abort();
        }
        else {
            externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
    }
    const timer = timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs)
        : null;
    return {
        signal: controller.signal,
        didTimeout: () => timedOut,
        cleanup: () => {
            if (timer)
                clearTimeout(timer);
            if (externalSignal)
                externalSignal.removeEventListener('abort', onExternalAbort);
        },
    };
}
/**
 * Searches real addresses using OpenStreetMap Nominatim (or backend geocoding proxy if configured).
 * Never exposes provider API keys on the client and never fabricates results on error.
 */
async function searchAddresses(query, options = {}) {
    const q = query.trim();
    if (!q)
        return { ok: false, errorCode: 'EMPTY_QUERY' };
    if (options.isOnline === false)
        return { ok: false, errorCode: 'OFFLINE' };
    const baseUrl = ((options.baseUrl ?? env_1.env.geocodingApiUrl) || exports.DEFAULT_NOMINATIM_BASE_URL).trim().replace(/\/$/, '');
    const limit = Math.max(1, Math.min(8, options.limit ?? 5));
    const url = `${baseUrl}/search?format=json&addressdetails=1&countrycodes=vn&accept-language=vi&limit=${limit}&q=${encodeURIComponent(q)}`;
    const fetcher = options.fetchImpl ?? fetch;
    const linked = createLinkedAbortController(options.signal, options.timeoutMs ?? 10_000);
    try {
        const res = await fetcher(url, { headers: { Accept: 'application/json' }, signal: linked.signal });
        if (!res.ok)
            return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
        const raw = (await res.json());
        return { ok: true, places: (0, geo_rules_1.parseNominatimSearchResults)(raw) };
    }
    catch {
        if (options.signal?.aborted)
            return { ok: false, errorCode: 'ABORTED' };
        if (linked.didTimeout())
            return { ok: false, errorCode: 'TIMEOUT' };
        return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    }
    finally {
        linked.cleanup();
    }
}
/** Reverse-geocodes exact coordinates to a human-readable address via Nominatim or backend proxy. */
async function reverseGeocode(coords, options = {}) {
    if (!(0, geo_rules_1.isValidCoordinates)(coords.latitude, coords.longitude)) {
        return { ok: false, errorCode: 'INVALID_COORDINATES' };
    }
    if (options.isOnline === false)
        return { ok: false, errorCode: 'OFFLINE' };
    const baseUrl = ((options.baseUrl ?? env_1.env.geocodingApiUrl) || exports.DEFAULT_NOMINATIM_BASE_URL).trim().replace(/\/$/, '');
    const url = `${baseUrl}/reverse?format=json&addressdetails=1&accept-language=vi&lat=${coords.latitude}&lon=${coords.longitude}`;
    const fetcher = options.fetchImpl ?? fetch;
    const linked = createLinkedAbortController(options.signal, options.timeoutMs ?? 10_000);
    try {
        const res = await fetcher(url, { headers: { Accept: 'application/json' }, signal: linked.signal });
        if (!res.ok)
            return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
        const raw = (await res.json());
        return { ok: true, place: (0, geo_rules_1.parseNominatimItem)(raw) };
    }
    catch {
        if (options.signal?.aborted)
            return { ok: false, errorCode: 'ABORTED' };
        if (linked.didTimeout())
            return { ok: false, errorCode: 'TIMEOUT' };
        return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    }
    finally {
        linked.cleanup();
    }
}
/**
 * Fetches route distance & ETA from an external routing provider when `EXPO_PUBLIC_ROUTING_API_URL`
 * is configured. Otherwise (or on provider/quota failure), cleanly falls back to Haversine estimate
 * and marks `isLiveTraffic: false` — never pretends to have live traffic data.
 */
async function fetchRouteEstimate(origin, destination, options = {}) {
    if (!(0, geo_rules_1.isValidCoordinates)(origin.latitude, origin.longitude) || !(0, geo_rules_1.isValidCoordinates)(destination.latitude, destination.longitude)) {
        throw new errors_1.AppError('INVALID_COORDINATES');
    }
    const straightKm = (0, geo_rules_1.haversineDistanceKm)(origin, destination);
    const baseUrl = (options.providerUrl ?? env_1.env.routingApiUrl).trim();
    if (!baseUrl) {
        return (0, geo_rules_1.estimateTravelFallback)(straightKm, null);
    }
    try {
        const fetcher = options.fetchImpl ?? fetch;
        const url = `${baseUrl.replace(/\/$/, '')}/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=false`;
        const res = await fetcher(url);
        if (!res.ok) {
            return (0, geo_rules_1.estimateTravelFallback)(straightKm, `HTTP_${res.status}`);
        }
        const json = (await res.json());
        const route = json.routes?.[0];
        if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
            return (0, geo_rules_1.estimateTravelFallback)(straightKm, 'INVALID_PROVIDER_RESPONSE');
        }
        return {
            distanceKm: Math.round((route.distance / 1000) * 100) / 100,
            etaMinutes: Math.max(1, Math.round(route.duration / 60)),
            source: 'provider',
            isLiveTraffic: false,
            providerError: null,
        };
    }
    catch {
        return (0, geo_rules_1.estimateTravelFallback)(straightKm, 'PROVIDER_UNAVAILABLE');
    }
}
/**
 * Fetches a full turn-by-turn driving route (GeoJSON polyline + real maneuver steps)
 * from an OSRM-compatible routing engine (`EXPO_PUBLIC_ROUTING_API_URL` backend proxy or public OSRM).
 * Supports external `AbortSignal` so destination changes immediately cancel superseded requests.
 * Never exposes routing API keys in the client and never fabricates fake turn-by-turn steps on failure.
 */
async function fetchNavigationRoute(origin, destination, options = {}) {
    if (!(0, geo_rules_1.isValidCoordinates)(origin.latitude, origin.longitude) ||
        !(0, geo_rules_1.isValidCoordinates)(destination.latitude, destination.longitude)) {
        return { ok: false, errorCode: 'INVALID_COORDINATES' };
    }
    if (options.isOnline === false) {
        return { ok: false, errorCode: 'OFFLINE' };
    }
    const baseUrl = ((options.providerUrl ?? env_1.env.routingApiUrl) || navigation_rules_1.DEFAULT_OSRM_BASE_URL).trim().replace(/\/$/, '');
    const url = `${baseUrl}/route/v1/driving/` +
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
        const raw = (await res.json());
        if (raw.code && raw.code !== 'Ok') {
            return { ok: false, errorCode: 'NO_ROUTE' };
        }
        const route = (0, navigation_rules_1.parseOsrmRoute)(raw, origin, destination);
        if (!route) {
            return { ok: false, errorCode: 'NO_ROUTE' };
        }
        return { ok: true, route };
    }
    catch {
        if (options.signal?.aborted)
            return { ok: false, errorCode: 'ABORTED' };
        if (linked.didTimeout())
            return { ok: false, errorCode: 'TIMEOUT' };
        return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    }
    finally {
        linked.cleanup();
    }
}
/** Creates a deduplicated travel reminder notification for a patient's upcoming appointment. */
async function scheduleTravelReminder(userId, appointmentId, etaMinutes, now = new Date()) {
    const appt = store_1.db.appointments.find((a) => a.id === appointmentId && a.patient_id === userId);
    if (!appt)
        throw new errors_1.AppError('NOT_FOUND');
    const slot = store_1.db.slots.find((s) => s.id === appt.slot_id);
    if (!slot)
        throw new errors_1.AppError('NOT_FOUND');
    const plan = (0, geo_rules_1.buildTravelReminderPlan)(appt, slot, etaMinutes, now);
    if (!plan)
        return null;
    const notification = (0, store_1.enqueueNotification)({
        userId,
        channel: 'local',
        category: 'travel_reminder',
        title: plan.title,
        body: plan.body,
        deepLink: '/client/appointments',
        dedupeKey: plan.dedupeKey,
    });
    if (notification)
        (0, store_1.emitChange)();
    return notification;
}
