"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_MAP_ZOOM = exports.MIN_MAP_ZOOM = exports.TILE_SIZE = exports.GPS_SIGNAL_LOST_MS = exports.GPS_POOR_ACCURACY_METERS = exports.GPS_WEAK_ACCURACY_METERS = exports.ARRIVAL_RADIUS_METERS = exports.REROUTE_MAX_PER_WINDOW = exports.REROUTE_WINDOW_MS = exports.REROUTE_COOLDOWN_MS = exports.OFF_ROUTE_CONFIRM_COUNT = exports.OFF_ROUTE_MAX_ACCURACY_METERS = exports.OFF_ROUTE_DISTANCE_METERS = exports.DEFAULT_OSRM_BASE_URL = void 0;
exports.formatDistanceVi = formatDistanceVi;
exports.formatVietnameseManeuver = formatVietnameseManeuver;
exports.parseOsrmRoute = parseOsrmRoute;
exports.pointToSegmentDistanceMeters = pointToSegmentDistanceMeters;
exports.distanceToPolylineMeters = distanceToPolylineMeters;
exports.evaluateGpsQuality = evaluateGpsQuality;
exports.createInitialNavState = createInitialNavState;
exports.evaluateNavigationProgress = evaluateNavigationProgress;
exports.clampZoom = clampZoom;
exports.latLngToWorldPx = latLngToWorldPx;
exports.worldPxToLatLng = worldPxToLatLng;
exports.latLngToViewportPx = latLngToViewportPx;
exports.computeFitViewport = computeFitViewport;
exports.computeVisibleTiles = computeVisibleTiles;
exports.projectPolylineSegments = projectPolylineSegments;
/**
 * Pure TypeScript In-App GPS Navigation, Web Mercator Map Math, OSRM Turn-by-Turn Parser,
 * Off-Route Detection (with debounce & rate limit), and Arrival Detection (R5: no React/RN/Expo).
 */
const geo_rules_1 = require("./geo-rules");
exports.DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';
/** Off-route & GPS thresholds balanced for urban accuracy and battery efficiency. */
exports.OFF_ROUTE_DISTANCE_METERS = 45;
exports.OFF_ROUTE_MAX_ACCURACY_METERS = 50;
exports.OFF_ROUTE_CONFIRM_COUNT = 3;
exports.REROUTE_COOLDOWN_MS = 10_000;
exports.REROUTE_WINDOW_MS = 5 * 60_000;
exports.REROUTE_MAX_PER_WINDOW = 6;
exports.ARRIVAL_RADIUS_METERS = 60;
exports.GPS_WEAK_ACCURACY_METERS = 35;
exports.GPS_POOR_ACCURACY_METERS = 80;
exports.GPS_SIGNAL_LOST_MS = 15_000;
// ============================================================================
// 1. OSRM Turn-by-Turn Vietnamese Formatting & Parsing
// ============================================================================
function formatDistanceVi(meters) {
    const safe = Math.max(0, Math.round(meters));
    if (safe < 1000)
        return `${safe} m`;
    return `${(safe / 1000).toFixed(1)} km`;
}
function modifierVi(modifier) {
    switch (modifier) {
        case 'left':
            return 'rẽ trái';
        case 'right':
            return 'rẽ phải';
        case 'slight left':
            return 'chếch sang trái';
        case 'slight right':
            return 'chếch sang phải';
        case 'sharp left':
            return 'rẽ ngoặt trái';
        case 'sharp right':
            return 'rẽ ngoặt phải';
        case 'uturn':
            return 'quay đầu';
        default:
            return 'đi thẳng';
    }
}
function formatVietnameseManeuver(step) {
    const type = step.maneuver?.type ?? 'continue';
    const modifier = step.maneuver?.modifier ?? 'straight';
    const road = (step.name ?? '').trim();
    const roadSuffix = road ? ` vào ${road}` : '';
    const onRoadSuffix = road ? ` trên ${road}` : '';
    if (type === 'depart') {
        return road ? `Bắt đầu di chuyển theo ${road}` : 'Bắt đầu di chuyển theo tuyến đường';
    }
    if (type === 'arrive') {
        if (modifier === 'left')
            return 'Điểm đến nằm bên trái';
        if (modifier === 'right')
            return 'Điểm đến nằm bên phải';
        return 'Bạn đã đến gần điểm đến';
    }
    if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
        const exit = step.maneuver?.exit;
        const exitText = exit ? ` và ra ở lối thứ ${exit}` : '';
        return `Đi vào vòng xuyến${exitText}${roadSuffix}`;
    }
    if (type === 'merge') {
        return `Nhập làn (${modifierVi(modifier)})${roadSuffix}`;
    }
    if (type === 'fork') {
        return `Tại ngã rẽ, đi theo hướng ${modifierVi(modifier)}${roadSuffix}`;
    }
    if (type === 'end of road') {
        return `Cuối đường, ${modifierVi(modifier)}${roadSuffix}`;
    }
    if (type === 'on ramp' || type === 'off ramp') {
        return `Đi vào nhánh rẽ (${modifierVi(modifier)})${roadSuffix}`;
    }
    if (type === 'turn') {
        const action = modifierVi(modifier);
        const capitalized = action.charAt(0).toUpperCase() + action.slice(1);
        return `${capitalized}${roadSuffix}`;
    }
    if (modifier === 'straight' || type === 'continue' || type === 'new name') {
        const dist = typeof step.distance === 'number' && step.distance >= 20 ? ` ${formatDistanceVi(step.distance)}` : '';
        return `Đi thẳng${dist}${onRoadSuffix}`;
    }
    const action = modifierVi(modifier);
    return `${action.charAt(0).toUpperCase() + action.slice(1)}${roadSuffix}`;
}
function parseOsrmRoute(raw, origin, destination, now = new Date()) {
    const route = raw.routes?.[0];
    if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
        return null;
    }
    const rawCoords = route.geometry?.coordinates ?? [];
    const geometry = rawCoords
        .filter((pt) => Array.isArray(pt) && pt.length >= 2 && (0, geo_rules_1.isValidCoordinates)(pt[1], pt[0]))
        .map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
    if (geometry.length < 2) {
        return null;
    }
    const rawSteps = route.legs?.[0]?.steps ?? [];
    const steps = rawSteps.map((s, idx) => {
        const loc = s.maneuver?.location;
        const location = Array.isArray(loc) && loc.length >= 2 && (0, geo_rules_1.isValidCoordinates)(loc[1], loc[0])
            ? { latitude: loc[1], longitude: loc[0] }
            : idx === 0
                ? origin
                : destination;
        return {
            index: idx,
            instruction: formatVietnameseManeuver(s),
            roadName: (s.name ?? '').trim(),
            distanceMeters: Math.max(0, Math.round(s.distance ?? 0)),
            durationSeconds: Math.max(0, Math.round(s.duration ?? 0)),
            maneuverType: s.maneuver?.type ?? 'continue',
            maneuverModifier: s.maneuver?.modifier ?? 'straight',
            location,
        };
    });
    const distanceMeters = Math.max(0, Math.round(route.distance));
    const durationSeconds = Math.max(0, Math.round(route.duration));
    return {
        provider: 'osrm',
        origin,
        destination,
        distanceMeters,
        distanceKm: Math.round((distanceMeters / 1000) * 100) / 100,
        durationSeconds,
        etaMinutes: Math.max(1, Math.round(durationSeconds / 60)),
        isLiveTraffic: false,
        geometry,
        steps,
        fetchedAtIso: now.toISOString(),
    };
}
// ============================================================================
// 2. Geometry Distance & Off-Route / Progress / Arrival Evaluation
// ============================================================================
const METERS_PER_DEG_LAT = 111_320;
/** Perpendicular distance (meters) from point P to segment AB using local equirectangular projection. */
function pointToSegmentDistanceMeters(p, a, b) {
    const cosLat = Math.cos((p.latitude * Math.PI) / 180);
    const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(0.1, cosLat);
    const ax = (a.longitude - p.longitude) * metersPerDegLng;
    const ay = (a.latitude - p.latitude) * METERS_PER_DEG_LAT;
    const bx = (b.longitude - p.longitude) * metersPerDegLng;
    const by = (b.latitude - p.latitude) * METERS_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0)
        return Math.hypot(ax, ay);
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    return Math.hypot(cx, cy);
}
/** Minimum distance (meters) from a GPS point to a polyline, plus index of closest vertex. */
function distanceToPolylineMeters(point, polyline) {
    if (polyline.length === 0)
        return { distanceMeters: Infinity, nearestSegmentIndex: 0 };
    if (polyline.length === 1) {
        return {
            distanceMeters: (0, geo_rules_1.haversineDistanceKm)(point, polyline[0]) * 1000,
            nearestSegmentIndex: 0,
        };
    }
    let best = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < polyline.length - 1; i++) {
        const d = pointToSegmentDistanceMeters(point, polyline[i], polyline[i + 1]);
        if (d < best) {
            best = d;
            bestIdx = i;
        }
    }
    return { distanceMeters: Math.round(best), nearestSegmentIndex: bestIdx };
}
function evaluateGpsQuality(accuracyMeters, lastFixAtMs, nowMs = Date.now()) {
    if (lastFixAtMs === null || nowMs - lastFixAtMs > exports.GPS_SIGNAL_LOST_MS)
        return 'lost';
    if (accuracyMeters === null || !Number.isFinite(accuracyMeters))
        return 'good';
    if (accuracyMeters <= exports.GPS_WEAK_ACCURACY_METERS)
        return 'good';
    if (accuracyMeters <= exports.GPS_POOR_ACCURACY_METERS)
        return 'weak';
    return 'poor';
}
function createInitialNavState() {
    return {
        currentStepIndex: 0,
        consecutiveOffRouteCount: 0,
        lastRerouteAtMs: null,
        rerouteTimestampsMs: [],
        arrived: false,
    };
}
/**
 * Evaluates a live GPS fix against an active NavigationRoute:
 * - Advances current step as the user progresses along the route.
 * - Updates remaining distance & ETA.
 * - Detects off-route ONLY when GPS accuracy is trustworthy (`<= 50m`) and confirmed
 *   over `OFF_ROUTE_CONFIRM_COUNT` consecutive updates, respecting cooldown & rate limit.
 * - Detects arrival within `ARRIVAL_RADIUS_METERS` (never triggers check-in automatically).
 */
function evaluateNavigationProgress(route, prev, fix, nowMs = fix.timestampMs) {
    const gpsQuality = evaluateGpsQuality(fix.accuracyMeters, fix.timestampMs, nowMs);
    const { distanceMeters: distanceFromRouteMeters, nearestSegmentIndex } = distanceToPolylineMeters(fix.coords, route.geometry);
    const distanceToDestinationMeters = Math.round((0, geo_rules_1.haversineDistanceKm)(fix.coords, route.destination) * 1000);
    // Compute remaining distance along polyline from nearest segment to destination
    let remainingMeters = 0;
    if (nearestSegmentIndex < route.geometry.length - 1) {
        remainingMeters +=
            (0, geo_rules_1.haversineDistanceKm)(fix.coords, route.geometry[nearestSegmentIndex + 1]) * 1000;
        for (let i = nearestSegmentIndex + 1; i < route.geometry.length - 1; i++) {
            remainingMeters +=
                (0, geo_rules_1.haversineDistanceKm)(route.geometry[i], route.geometry[i + 1]) * 1000;
        }
    }
    else {
        remainingMeters = distanceToDestinationMeters;
    }
    remainingMeters = Math.max(distanceToDestinationMeters, Math.round(remainingMeters));
    // Advance step index when within 30m of the next maneuver OR clearly past it along the route
    let stepIdx = Math.min(prev.currentStepIndex, Math.max(0, route.steps.length - 1));
    while (stepIdx < route.steps.length - 1) {
        const curLoc = route.steps[stepIdx].location;
        const nextLoc = route.steps[stepIdx + 1].location;
        const distToNext = (0, geo_rules_1.haversineDistanceKm)(fix.coords, nextLoc) * 1000;
        if (distToNext <= 30) {
            stepIdx++;
            continue;
        }
        // If user passed an intersection between GPS updates while staying on-route, advance when closer to a future step
        if (distanceFromRouteMeters <= exports.OFF_ROUTE_DISTANCE_METERS && stepIdx + 2 < route.steps.length) {
            const distToCur = (0, geo_rules_1.haversineDistanceKm)(fix.coords, curLoc) * 1000;
            const distToAfterNext = (0, geo_rules_1.haversineDistanceKm)(fix.coords, route.steps[stepIdx + 2].location) * 1000;
            const legDist = (0, geo_rules_1.haversineDistanceKm)(curLoc, nextLoc) * 1000;
            if (distToCur > legDist + 20 && distToAfterNext < distToNext) {
                stepIdx++;
                continue;
            }
        }
        break;
    }
    const activeStep = route.steps[stepIdx] ?? null;
    const nextStep = route.steps[stepIdx + 1] ?? null;
    const distanceToNextStepMeters = nextStep
        ? Math.round((0, geo_rules_1.haversineDistanceKm)(fix.coords, nextStep.location) * 1000)
        : distanceToDestinationMeters;
    // Estimate remaining ETA proportionally from OSRM route speed (or fallback 25 km/h)
    const avgSpeedMps = route.durationSeconds > 0 && route.distanceMeters > 0
        ? Math.max(2, route.distanceMeters / route.durationSeconds)
        : 6.94; // ~25 km/h
    const remainingSeconds = Math.round(remainingMeters / avgSpeedMps);
    const remainingEtaMinutes = remainingMeters <= exports.ARRIVAL_RADIUS_METERS ? 0 : Math.max(1, Math.round(remainingSeconds / 60));
    const estimatedArrivalIso = new Date(nowMs + remainingSeconds * 1000).toISOString();
    // Arrival detection (require acceptable accuracy so GPS jump doesn't falsely mark arrived)
    const accuracyTrustworthy = fix.accuracyMeters === null || fix.accuracyMeters <= exports.OFF_ROUTE_MAX_ACCURACY_METERS;
    const arrived = prev.arrived || (accuracyTrustworthy && distanceToDestinationMeters <= exports.ARRIVAL_RADIUS_METERS);
    // Off-route detection with accuracy gate, consecutive confirmation, cooldown, and rate limit
    let consecutiveOffRouteCount = prev.consecutiveOffRouteCount;
    if (!arrived && accuracyTrustworthy && distanceFromRouteMeters > exports.OFF_ROUTE_DISTANCE_METERS) {
        consecutiveOffRouteCount++;
    }
    else if (distanceFromRouteMeters <= exports.OFF_ROUTE_DISTANCE_METERS) {
        consecutiveOffRouteCount = 0;
    }
    const isOffRoute = !arrived && consecutiveOffRouteCount >= exports.OFF_ROUTE_CONFIRM_COUNT;
    const recentReroutes = prev.rerouteTimestampsMs.filter((ts) => nowMs - ts < exports.REROUTE_WINDOW_MS);
    const cooldownPassed = prev.lastRerouteAtMs === null || nowMs - prev.lastRerouteAtMs >= exports.REROUTE_COOLDOWN_MS;
    const underRateLimit = recentReroutes.length < exports.REROUTE_MAX_PER_WINDOW;
    const shouldReroute = isOffRoute && cooldownPassed && underRateLimit;
    const nextState = {
        currentStepIndex: stepIdx,
        consecutiveOffRouteCount: shouldReroute ? 0 : consecutiveOffRouteCount,
        lastRerouteAtMs: shouldReroute ? nowMs : prev.lastRerouteAtMs,
        rerouteTimestampsMs: shouldReroute ? [...recentReroutes, nowMs] : recentReroutes,
        arrived,
    };
    return {
        nextState,
        distanceFromRouteMeters,
        distanceToDestinationMeters,
        distanceToNextStepMeters,
        remainingDistanceKm: Math.round((remainingMeters / 1000) * 100) / 100,
        remainingEtaMinutes,
        estimatedArrivalIso,
        gpsQuality,
        isOffRoute,
        shouldReroute,
        arrived,
        activeStep,
        nextStep,
    };
}
// ============================================================================
// 3. Web Mercator Slippy-Tile & Viewport Math (Cross-Platform Map Renderer)
// ============================================================================
exports.TILE_SIZE = 256;
exports.MIN_MAP_ZOOM = 5;
exports.MAX_MAP_ZOOM = 18;
function clampZoom(zoom) {
    return Math.max(exports.MIN_MAP_ZOOM, Math.min(exports.MAX_MAP_ZOOM, Math.round(zoom)));
}
/** Projects (lat, lng) into global Web Mercator pixel coordinates at `zoom`. */
function latLngToWorldPx(coords, zoom) {
    const scale = exports.TILE_SIZE * Math.pow(2, zoom);
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, coords.latitude));
    const sinLat = Math.sin((clampedLat * Math.PI) / 180);
    const x = ((coords.longitude + 180) / 360) * scale;
    const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
    return { x, y };
}
/** Inverse Web Mercator projection from global pixel coordinates to (lat, lng). */
function worldPxToLatLng(x, y, zoom) {
    const scale = exports.TILE_SIZE * Math.pow(2, zoom);
    const longitude = (x / scale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / scale;
    const latitude = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { latitude, longitude };
}
/** Projects a geographic coordinate into local viewport pixels (0..width, 0..height). */
function latLngToViewportPx(point, center, zoom, width, height) {
    const cPx = latLngToWorldPx(center, zoom);
    const pPx = latLngToWorldPx(point, zoom);
    return {
        x: pPx.x - cPx.x + width / 2,
        y: pPx.y - cPx.y + height / 2,
    };
}
/** Computes center & zoom so all `points` fit comfortably inside a viewport of `width x height`. */
function computeFitViewport(points, width, height, paddingPx = 48) {
    const valid = points.filter((p) => (0, geo_rules_1.isValidCoordinates)(p.latitude, p.longitude));
    if (valid.length === 0) {
        // Neutral Vietnam overview center used ONLY when zero clinic/user points exist.
        return { center: { latitude: 16.0471, longitude: 108.2068 }, zoom: 6 };
    }
    if (valid.length === 1) {
        return { center: valid[0], zoom: 16 };
    }
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of valid) {
        if (p.latitude < minLat)
            minLat = p.latitude;
        if (p.latitude > maxLat)
            maxLat = p.latitude;
        if (p.longitude < minLng)
            minLng = p.longitude;
        if (p.longitude > maxLng)
            maxLng = p.longitude;
    }
    const center = {
        latitude: (minLat + maxLat) / 2,
        longitude: (minLng + maxLng) / 2,
    };
    const usableW = Math.max(64, width - paddingPx * 2);
    const usableH = Math.max(64, height - paddingPx * 2);
    for (let z = exports.MAX_MAP_ZOOM; z >= exports.MIN_MAP_ZOOM; z--) {
        const nw = latLngToWorldPx({ latitude: maxLat, longitude: minLng }, z);
        const se = latLngToWorldPx({ latitude: minLat, longitude: maxLng }, z);
        if (Math.abs(se.x - nw.x) <= usableW && Math.abs(se.y - nw.y) <= usableH) {
            return { center, zoom: z };
        }
    }
    return { center, zoom: exports.MIN_MAP_ZOOM };
}
/** Computes the visible slippy-map tile URLs and pixel offsets for a viewport. */
function computeVisibleTiles(center, zoom, width, height, style = 'osm') {
    const z = clampZoom(zoom);
    const maxTile = Math.pow(2, z);
    const cPx = latLngToWorldPx(center, z);
    const minX = cPx.x - width / 2;
    const minY = cPx.y - height / 2;
    const startTx = Math.floor(minX / exports.TILE_SIZE);
    const endTx = Math.floor((minX + width) / exports.TILE_SIZE);
    const startTy = Math.floor(minY / exports.TILE_SIZE);
    const endTy = Math.floor((minY + height) / exports.TILE_SIZE);
    const tiles = [];
    for (let tx = startTx; tx <= endTx; tx++) {
        for (let ty = startTy; ty <= endTy; ty++) {
            if (ty < 0 || ty >= maxTile)
                continue;
            const wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
            const url = style === 'carto_light'
                ? `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${wrappedTx}/${ty}.png`
                : `https://tile.openstreetmap.org/${z}/${wrappedTx}/${ty}.png`;
            tiles.push({
                key: `${style}-${z}-${tx}-${ty}`,
                url,
                left: Math.round(tx * exports.TILE_SIZE - minX),
                top: Math.round(ty * exports.TILE_SIZE - minY),
            });
        }
    }
    return tiles;
}
/**
 * Downsamples & projects a route polyline into viewport line segments for pure RN rendering.
 * Keeps segment count smooth and performant (<= 140 segments) at any zoom level.
 */
function projectPolylineSegments(geometry, center, zoom, width, height) {
    if (geometry.length < 2)
        return [];
    const stride = Math.max(1, Math.ceil(geometry.length / 140));
    const sampled = [];
    for (let i = 0; i < geometry.length; i += stride) {
        sampled.push(geometry[i]);
    }
    if (sampled[sampled.length - 1] !== geometry[geometry.length - 1]) {
        sampled.push(geometry[geometry.length - 1]);
    }
    const pts = sampled.map((c) => latLngToViewportPx(c, center, zoom, width, height));
    const segments = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const length = Math.hypot(dx, dy);
        if (length < 1.5)
            continue;
        // Skip segments completely outside viewport bounds (with 80px margin)
        const minX = Math.min(p1.x, p2.x);
        const maxX = Math.max(p1.x, p2.x);
        const minY = Math.min(p1.y, p2.y);
        const maxY = Math.max(p1.y, p2.y);
        if (maxX < -80 || minX > width + 80 || maxY < -80 || minY > height + 80)
            continue;
        segments.push({
            key: `seg-${i}`,
            cx: (p1.x + p2.x) / 2,
            cy: (p1.y + p2.y) / 2,
            length: length + 2,
            angleRad: Math.atan2(dy, dx),
        });
    }
    return segments;
}
