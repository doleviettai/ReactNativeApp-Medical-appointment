"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listBranches = listBranches;
exports.adminSaveBranch = adminSaveBranch;
exports.fetchRouteEstimate = fetchRouteEstimate;
exports.fetchNavigationRoute = fetchNavigationRoute;
exports.scheduleTravelReminder = scheduleTravelReminder;
/**
 * Branch catalog, coordinate management, routing provider adapter, and travel reminders (R5: pure TS).
 */
const env_1 = require("../config/env");
const geo_rules_1 = require("../domain/geo-rules");
const navigation_rules_1 = require("../domain/navigation-rules");
const errors_1 = require("../errors");
const store_1 = require("./store");
async function listBranches(filter = {}) {
    await (0, store_1.delay)(100);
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
    return store_1.db.branches
        .filter((b) => (filter.includeInactive ? true : b.is_active))
        .filter((b) => (allowedBranchIds ? allowedBranchIds.has(b.id) : true))
        .map((b) => ({ ...b }));
}
async function adminSaveBranch(adminId, input) {
    await (0, store_1.delay)(200);
    (0, store_1.requireAdmin)(adminId);
    if (!input.name.trim() || !input.address.trim())
        throw new errors_1.AppError('VALIDATION');
    if (input.latitude !== null || input.longitude !== null) {
        if (!(0, geo_rules_1.isValidCoordinates)(input.latitude, input.longitude)) {
            throw new errors_1.AppError('INVALID_COORDINATES');
        }
    }
    const ts = (0, store_1.nowIso)();
    if (input.id) {
        const existing = store_1.db.branches.find((b) => b.id === input.id);
        if (!existing)
            throw new errors_1.AppError('NOT_FOUND');
        const before = { ...existing };
        Object.assign(existing, {
            name: input.name.trim(),
            address: input.address.trim(),
            latitude: input.latitude,
            longitude: input.longitude,
            phone: input.phone.trim(),
            emergency_phone: input.emergency_phone.trim(),
            operating_hours: input.operating_hours.trim(),
            contact_email: input.contact_email.trim(),
            is_active: input.is_active,
            updated_at: ts,
        });
        (0, store_1.writeAuditLog)({
            actorId: adminId,
            actorRole: 'admin',
            action: 'update_branch',
            entityType: 'branch',
            entityId: existing.id,
            beforeData: before,
            afterData: { ...existing },
        });
        (0, store_1.emitChange)();
        return { ...existing };
    }
    const created = {
        id: 'b-' + (0, store_1.uid)(),
        name: input.name.trim(),
        address: input.address.trim(),
        latitude: input.latitude,
        longitude: input.longitude,
        phone: input.phone.trim(),
        emergency_phone: input.emergency_phone.trim(),
        operating_hours: input.operating_hours.trim(),
        contact_email: input.contact_email.trim(),
        is_active: input.is_active,
        created_at: ts,
        updated_at: ts,
    };
    store_1.db.branches.push(created);
    (0, store_1.writeAuditLog)({
        actorId: adminId,
        actorRole: 'admin',
        action: 'update_branch',
        entityType: 'branch',
        entityId: created.id,
        beforeData: null,
        afterData: { ...created },
    });
    (0, store_1.emitChange)();
    return { ...created };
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
 * from an OSRM-compatible routing engine (`EXPO_PUBLIC_ROUTING_API_URL` or public OSRM).
 * Never fabricates fake turn-by-turn steps on network/provider/quota failure.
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
    const apiKey = env_1.env.routingApiKey.trim();
    const keyParam = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : '';
    const url = `${baseUrl}/route/v1/driving/` +
        `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
        `?overview=full&geometries=geojson&steps=true&alternatives=false${keyParam}`;
    const fetcher = options.fetchImpl ?? fetch;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller && (options.timeoutMs ?? 12_000) > 0
        ? setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000)
        : null;
    try {
        const res = await fetcher(url, controller ? { signal: controller.signal } : undefined);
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
        return { ok: false, errorCode: 'PROVIDER_UNAVAILABLE' };
    }
    finally {
        if (timeoutId)
            clearTimeout(timeoutId);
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
