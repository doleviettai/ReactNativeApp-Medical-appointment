"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isValidCoordinates = isValidCoordinates;
exports.normalizeSearchText = normalizeSearchText;
exports.filterAndSortBranches = filterAndSortBranches;
exports.extractBranchAreas = extractBranchAreas;
exports.isNewerBranchVersion = isNewerBranchVersion;
exports.parseNominatimItem = parseNominatimItem;
exports.parseNominatimSearchResults = parseNominatimSearchResults;
exports.haversineDistanceKm = haversineDistanceKm;
exports.estimateTravelFallback = estimateTravelFallback;
exports.buildMapDeepLinks = buildMapDeepLinks;
exports.projectMarkers = projectMarkers;
exports.buildTravelReminderPlan = buildTravelReminderPlan;
/**
 * Pure TypeScript geographic, routing, deep-link, and travel reminder rules (R5).
 */
const appointment_rules_1 = require("./appointment-rules");
function isValidCoordinates(lat, lng) {
    return (typeof lat === 'number' &&
        typeof lng === 'number' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180 &&
        !(lat === 0 && lng === 0));
}
/** Normalizes Vietnamese/Unicode text for diacritic-insensitive search. */
function normalizeSearchText(value) {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase()
        .trim();
}
/**
 * Filters and sorts clinic branches by search text (name, address, city, district),
 * area filters (city, district), and optional max distance from patient GPS.
 */
function filterAndSortBranches(branches, criteria = {}) {
    const q = normalizeSearchText(criteria.query ?? '');
    const cityNorm = normalizeSearchText(criteria.city ?? '');
    const districtNorm = normalizeSearchText(criteria.district ?? '');
    const userCoords = criteria.userCoords && isValidCoordinates(criteria.userCoords.latitude, criteria.userCoords.longitude)
        ? criteria.userCoords
        : null;
    const maxKm = typeof criteria.maxDistanceKm === 'number' && Number.isFinite(criteria.maxDistanceKm) && criteria.maxDistanceKm > 0
        ? criteria.maxDistanceKm
        : null;
    const matched = [];
    for (const branch of branches) {
        if (cityNorm && normalizeSearchText(branch.city) !== cityNorm)
            continue;
        if (districtNorm && normalizeSearchText(branch.district) !== districtNorm)
            continue;
        if (q) {
            const haystack = normalizeSearchText(`${branch.name} ${branch.address} ${branch.district} ${branch.city}`);
            if (!haystack.includes(q))
                continue;
        }
        const distanceKm = userCoords && isValidCoordinates(branch.latitude, branch.longitude)
            ? haversineDistanceKm(userCoords, { latitude: branch.latitude, longitude: branch.longitude })
            : null;
        if (maxKm !== null && userCoords && (distanceKm === null || distanceKm > maxKm)) {
            continue;
        }
        matched.push({ branch, distanceKm });
    }
    return matched.sort((a, b) => {
        if (a.distanceKm !== null && b.distanceKm !== null)
            return a.distanceKm - b.distanceKm;
        if (a.distanceKm !== null)
            return -1;
        if (b.distanceKm !== null)
            return 1;
        return a.branch.name.localeCompare(b.branch.name);
    });
}
/** Extracts distinct cities and districts from live branches (never hardcoded). */
function extractBranchAreas(branches) {
    const citySet = new Set();
    const distMap = new Map();
    for (const b of branches) {
        const city = b.city.trim();
        const district = b.district.trim();
        if (city) {
            citySet.add(city);
            if (!distMap.has(city))
                distMap.set(city, new Set());
            if (district)
                distMap.get(city).add(district);
        }
    }
    const cities = [...citySet].sort((a, b) => a.localeCompare(b));
    const districtsByCity = {};
    for (const [city, set] of distMap.entries()) {
        districtsByCity[city] = [...set].sort((a, b) => a.localeCompare(b));
    }
    return { cities, districtsByCity };
}
/**
 * Returns true if `incoming` is newer than `current` based on `location_version`
 * and `updated_at` timestamp, preventing stale caches from overwriting newer clinic locations.
 */
function isNewerBranchVersion(incoming, current) {
    if (!current)
        return true;
    if (incoming.location_version !== current.location_version) {
        return incoming.location_version > current.location_version;
    }
    const inTs = Date.parse(incoming.updated_at);
    const curTs = Date.parse(current.updated_at);
    if (Number.isFinite(inTs) && Number.isFinite(curTs)) {
        return inTs > curTs;
    }
    return false;
}
function parseNominatimItem(item) {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!isValidCoordinates(lat, lng))
        return null;
    const addr = item.address ?? {};
    const city = (addr.city || addr.state || addr.province || addr.town || '').trim();
    const district = (addr.city_district || addr.district || addr.county || addr.suburb || addr.quarter || '').trim();
    const street = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
    const displayName = (item.display_name ?? '').trim();
    const address = displayName || [street, district, city].filter(Boolean).join(', ');
    if (!address)
        return null;
    return {
        displayName: displayName || address,
        address,
        city,
        district,
        latitude: Math.round(lat * 1_000_000) / 1_000_000,
        longitude: Math.round(lng * 1_000_000) / 1_000_000,
    };
}
function parseNominatimSearchResults(raw) {
    if (!Array.isArray(raw))
        return [];
    const results = [];
    for (const entry of raw) {
        const parsed = parseNominatimItem(entry);
        if (parsed)
            results.push(parsed);
    }
    return results;
}
const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;
/** Great-circle distance in kilometers (Haversine formula). */
function haversineDistanceKm(a, b) {
    const dLat = toRad(b.latitude - a.latitude);
    const dLon = toRad(b.longitude - a.longitude);
    const lat1 = toRad(a.latitude);
    const lat2 = toRad(b.latitude);
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}
/**
 * Honest fallback ETA when no live routing provider is configured or when the provider fails.
 * Assumes ~25 km/h urban road speed + 5 min parking/check-in buffer. Never claims live traffic.
 */
function estimateTravelFallback(distanceKm, providerError = null) {
    const roadDistanceKm = Math.round(distanceKm * 1.25 * 100) / 100;
    const etaMinutes = Math.max(5, Math.round((roadDistanceKm / 25) * 60 + 5));
    return {
        distanceKm: roadDistanceKm,
        etaMinutes,
        source: 'haversine_estimate',
        isLiveTraffic: false,
        providerError,
    };
}
/** Builds platform-standard deep links for Google Maps, Apple Maps, and generic geo URI. */
function buildMapDeepLinks(branch) {
    if (!isValidCoordinates(branch.latitude, branch.longitude))
        return null;
    const lat = branch.latitude;
    const lng = branch.longitude;
    const label = encodeURIComponent(branch.name);
    return {
        googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`,
        appleMapsUrl: `https://maps.apple.com/?daddr=${lat},${lng}&q=${label}&dirflg=d`,
        defaultGeoUrl: `geo:${lat},${lng}?q=${lat},${lng}(${label})`,
    };
}
/** Projects branches (with valid coordinates) and optional user location into [12%..88%] viewport coords. */
function projectMarkers(branches, userCoords) {
    const validBranches = branches.filter((b) => isValidCoordinates(b.latitude, b.longitude));
    const points = validBranches.map((b) => ({
        id: b.id,
        label: b.name,
        lat: b.latitude,
        lng: b.longitude,
        isUser: false,
    }));
    if (userCoords && isValidCoordinates(userCoords.latitude, userCoords.longitude)) {
        points.push({
            id: '__user__',
            label: 'Vị trí của bạn',
            lat: userCoords.latitude,
            lng: userCoords.longitude,
            isUser: true,
        });
    }
    if (points.length === 0)
        return [];
    const minLat = Math.min(...points.map((p) => p.lat));
    const maxLat = Math.max(...points.map((p) => p.lat));
    const minLng = Math.min(...points.map((p) => p.lng));
    const maxLng = Math.max(...points.map((p) => p.lng));
    const latSpan = Math.max(0.01, maxLat - minLat);
    const lngSpan = Math.max(0.01, maxLng - minLng);
    return points.map((p) => ({
        id: p.id,
        label: p.label,
        xPct: 14 + ((p.lng - minLng) / lngSpan) * 72,
        yPct: 86 - ((p.lat - minLat) / latSpan) * 72,
        isUser: p.isUser,
    }));
}
/**
 * Computes when to remind a patient to leave for their appointment based on ETA.
 * Example: appointment at 09:00, ETA 20 min → reminds 45 min before (08:15).
 */
function buildTravelReminderPlan(appointment, slot, etaMinutes, now = new Date()) {
    const startMs = (0, appointment_rules_1.slotInstant)(slot, false);
    if (startMs <= now.getTime())
        return null;
    const safeEta = Math.max(5, Math.round(etaMinutes));
    const minutesBeforeAppointment = Math.min(90, Math.max(30, safeEta + 25));
    const triggerMs = Math.max(now.getTime(), startMs - minutesBeforeAppointment * 60_000);
    return {
        triggerAtIso: new Date(triggerMs).toISOString(),
        minutesBeforeAppointment,
        etaMinutes: safeEta,
        dedupeKey: `travel-reminder-${appointment.id}-${slot.slot_date}-${slot.start_time}`,
        title: 'Nhắc giờ di chuyển đến phòng khám',
        body: `Bạn còn ${minutesBeforeAppointment} phút đến giờ khám. Thời gian di chuyển dự kiến khoảng ${safeEta} phút. Hãy chuẩn bị đến phòng khám.`,
    };
}
