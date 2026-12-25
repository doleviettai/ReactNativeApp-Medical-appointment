/**
 * Pure TypeScript In-App GPS Navigation, Web Mercator Map Math, OSRM Turn-by-Turn Parser,
 * Off-Route Detection (with debounce & rate limit), and Arrival Detection (R5: no React/RN/Expo).
 */
import { haversineDistanceKm, isValidCoordinates, type Coordinates } from './geo-rules';

export const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';

/** Off-route & GPS thresholds balanced for urban accuracy and battery efficiency. */
export const OFF_ROUTE_DISTANCE_METERS = 45;
export const OFF_ROUTE_MAX_ACCURACY_METERS = 50;
export const OFF_ROUTE_CONFIRM_COUNT = 3;
export const REROUTE_COOLDOWN_MS = 10_000;
export const REROUTE_WINDOW_MS = 5 * 60_000;
export const REROUTE_MAX_PER_WINDOW = 6;
export const ARRIVAL_RADIUS_METERS = 60;
export const GPS_WEAK_ACCURACY_METERS = 35;
export const GPS_POOR_ACCURACY_METERS = 80;
export const GPS_SIGNAL_LOST_MS = 15_000;

export type GpsSignalQuality = 'good' | 'weak' | 'poor' | 'lost';

export interface GpsFix {
  coords: Coordinates;
  accuracyMeters: number | null;
  heading: number | null;
  speedMps: number | null;
  timestampMs: number;
}

export type ManeuverType =
  | 'depart'
  | 'arrive'
  | 'turn'
  | 'new name'
  | 'merge'
  | 'on ramp'
  | 'off ramp'
  | 'fork'
  | 'end of road'
  | 'continue'
  | 'roundabout'
  | 'rotary'
  | 'roundabout turn'
  | 'notification'
  | 'exit roundabout'
  | 'exit rotary';

export type ManeuverModifier =
  | 'uturn'
  | 'sharp right'
  | 'right'
  | 'slight right'
  | 'straight'
  | 'slight left'
  | 'left'
  | 'sharp left';

export interface NavigationStep {
  index: number;
  instruction: string;
  roadName: string;
  distanceMeters: number;
  durationSeconds: number;
  maneuverType: string;
  maneuverModifier: string;
  location: Coordinates;
}

export interface NavigationRoute {
  provider: 'osrm';
  origin: Coordinates;
  destination: Coordinates;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  etaMinutes: number;
  /** Honest traffic flag — OSRM does not supply live traffic data. */
  isLiveTraffic: false;
  geometry: Coordinates[];
  steps: NavigationStep[];
  fetchedAtIso: string;
}

export interface OsrmStepRaw {
  distance?: number;
  duration?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
    exit?: number;
  };
}

export interface OsrmResponseRaw {
  code?: string;
  routes?: {
    distance?: number;
    duration?: number;
    geometry?: {
      type?: string;
      coordinates?: [number, number][];
    };
    legs?: {
      steps?: OsrmStepRaw[];
    }[];
  }[];
}

// ============================================================================
// 1. OSRM Turn-by-Turn Vietnamese Formatting & Parsing
// ============================================================================

export function formatDistanceVi(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe < 1000) return `${safe} m`;
  return `${(safe / 1000).toFixed(1)} km`;
}

function modifierVi(modifier: string): string {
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

export function formatVietnameseManeuver(step: OsrmStepRaw): string {
  const type = step.maneuver?.type ?? 'continue';
  const modifier = step.maneuver?.modifier ?? 'straight';
  const road = (step.name ?? '').trim();
  const roadSuffix = road ? ` vào ${road}` : '';
  const onRoadSuffix = road ? ` trên ${road}` : '';

  if (type === 'depart') {
    return road ? `Bắt đầu di chuyển theo ${road}` : 'Bắt đầu di chuyển theo tuyến đường';
  }
  if (type === 'arrive') {
    if (modifier === 'left') return 'Điểm đến nằm bên trái';
    if (modifier === 'right') return 'Điểm đến nằm bên phải';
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

export function parseOsrmRoute(
  raw: OsrmResponseRaw,
  origin: Coordinates,
  destination: Coordinates,
  now: Date = new Date(),
): NavigationRoute | null {
  const route = raw.routes?.[0];
  if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
    return null;
  }

  const rawCoords = route.geometry?.coordinates ?? [];
  const geometry: Coordinates[] = rawCoords
    .filter((pt) => Array.isArray(pt) && pt.length >= 2 && isValidCoordinates(pt[1], pt[0]))
    .map(([lng, lat]) => ({ latitude: lat, longitude: lng }));

  if (geometry.length < 2) {
    return null;
  }

  const rawSteps = route.legs?.[0]?.steps ?? [];
  const steps: NavigationStep[] = rawSteps.map((s, idx) => {
    const loc = s.maneuver?.location;
    const location: Coordinates =
      Array.isArray(loc) && loc.length >= 2 && isValidCoordinates(loc[1], loc[0])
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
export function pointToSegmentDistanceMeters(p: Coordinates, a: Coordinates, b: Coordinates): number {
  const cosLat = Math.cos((p.latitude * Math.PI) / 180);
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.max(0.1, cosLat);

  const ax = (a.longitude - p.longitude) * metersPerDegLng;
  const ay = (a.latitude - p.latitude) * METERS_PER_DEG_LAT;
  const bx = (b.longitude - p.longitude) * metersPerDegLng;
  const by = (b.latitude - p.latitude) * METERS_PER_DEG_LAT;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(ax, ay);

  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(cx, cy);
}

/** Minimum distance (meters) from a GPS point to a polyline, plus index of closest vertex. */
export function distanceToPolylineMeters(
  point: Coordinates,
  polyline: readonly Coordinates[],
): { distanceMeters: number; nearestSegmentIndex: number } {
  if (polyline.length === 0) return { distanceMeters: Infinity, nearestSegmentIndex: 0 };
  if (polyline.length === 1) {
    return {
      distanceMeters: haversineDistanceKm(point, polyline[0]) * 1000,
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

export function evaluateGpsQuality(
  accuracyMeters: number | null,
  lastFixAtMs: number | null,
  nowMs: number = Date.now(),
): GpsSignalQuality {
  if (lastFixAtMs === null || nowMs - lastFixAtMs > GPS_SIGNAL_LOST_MS) return 'lost';
  if (accuracyMeters === null || !Number.isFinite(accuracyMeters)) return 'good';
  if (accuracyMeters <= GPS_WEAK_ACCURACY_METERS) return 'good';
  if (accuracyMeters <= GPS_POOR_ACCURACY_METERS) return 'weak';
  return 'poor';
}

export interface NavigationTrackerState {
  currentStepIndex: number;
  consecutiveOffRouteCount: number;
  lastRerouteAtMs: number | null;
  rerouteTimestampsMs: number[];
  arrived: boolean;
}

export function createInitialNavState(): NavigationTrackerState {
  return {
    currentStepIndex: 0,
    consecutiveOffRouteCount: 0,
    lastRerouteAtMs: null,
    rerouteTimestampsMs: [],
    arrived: false,
  };
}

export interface NavigationProgressUpdate {
  nextState: NavigationTrackerState;
  distanceFromRouteMeters: number;
  distanceToDestinationMeters: number;
  distanceToNextStepMeters: number;
  remainingDistanceKm: number;
  remainingEtaMinutes: number;
  estimatedArrivalIso: string;
  gpsQuality: GpsSignalQuality;
  isOffRoute: boolean;
  shouldReroute: boolean;
  arrived: boolean;
  activeStep: NavigationStep | null;
  nextStep: NavigationStep | null;
}

/**
 * Evaluates a live GPS fix against an active NavigationRoute:
 * - Advances current step as the user progresses along the route.
 * - Updates remaining distance & ETA.
 * - Detects off-route ONLY when GPS accuracy is trustworthy (`<= 50m`) and confirmed
 *   over `OFF_ROUTE_CONFIRM_COUNT` consecutive updates, respecting cooldown & rate limit.
 * - Detects arrival within `ARRIVAL_RADIUS_METERS` (never triggers check-in automatically).
 */
export function evaluateNavigationProgress(
  route: NavigationRoute,
  prev: NavigationTrackerState,
  fix: GpsFix,
  nowMs: number = fix.timestampMs,
): NavigationProgressUpdate {
  const gpsQuality = evaluateGpsQuality(fix.accuracyMeters, fix.timestampMs, nowMs);
  const { distanceMeters: distanceFromRouteMeters, nearestSegmentIndex } = distanceToPolylineMeters(
    fix.coords,
    route.geometry,
  );
  const distanceToDestinationMeters = Math.round(
    haversineDistanceKm(fix.coords, route.destination) * 1000,
  );

  // Compute remaining distance along polyline from nearest segment to destination
  let remainingMeters = 0;
  if (nearestSegmentIndex < route.geometry.length - 1) {
    remainingMeters +=
      haversineDistanceKm(fix.coords, route.geometry[nearestSegmentIndex + 1]) * 1000;
    for (let i = nearestSegmentIndex + 1; i < route.geometry.length - 1; i++) {
      remainingMeters +=
        haversineDistanceKm(route.geometry[i], route.geometry[i + 1]) * 1000;
    }
  } else {
    remainingMeters = distanceToDestinationMeters;
  }
  remainingMeters = Math.max(distanceToDestinationMeters, Math.round(remainingMeters));

  // Advance step index when within 30m of the next maneuver OR clearly past it along the route
  let stepIdx = Math.min(prev.currentStepIndex, Math.max(0, route.steps.length - 1));
  while (stepIdx < route.steps.length - 1) {
    const curLoc = route.steps[stepIdx].location;
    const nextLoc = route.steps[stepIdx + 1].location;
    const distToNext = haversineDistanceKm(fix.coords, nextLoc) * 1000;
    if (distToNext <= 30) {
      stepIdx++;
      continue;
    }
    // If user passed an intersection between GPS updates while staying on-route, advance when closer to a future step
    if (distanceFromRouteMeters <= OFF_ROUTE_DISTANCE_METERS && stepIdx + 2 < route.steps.length) {
      const distToCur = haversineDistanceKm(fix.coords, curLoc) * 1000;
      const distToAfterNext = haversineDistanceKm(fix.coords, route.steps[stepIdx + 2].location) * 1000;
      const legDist = haversineDistanceKm(curLoc, nextLoc) * 1000;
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
    ? Math.round(haversineDistanceKm(fix.coords, nextStep.location) * 1000)
    : distanceToDestinationMeters;

  // Estimate remaining ETA proportionally from OSRM route speed (or fallback 25 km/h)
  const avgSpeedMps =
    route.durationSeconds > 0 && route.distanceMeters > 0
      ? Math.max(2, route.distanceMeters / route.durationSeconds)
      : 6.94; // ~25 km/h
  const remainingSeconds = Math.round(remainingMeters / avgSpeedMps);
  const remainingEtaMinutes = remainingMeters <= ARRIVAL_RADIUS_METERS ? 0 : Math.max(1, Math.round(remainingSeconds / 60));
  const estimatedArrivalIso = new Date(nowMs + remainingSeconds * 1000).toISOString();

  // Arrival detection (require acceptable accuracy so GPS jump doesn't falsely mark arrived)
  const accuracyTrustworthy =
    fix.accuracyMeters === null || fix.accuracyMeters <= OFF_ROUTE_MAX_ACCURACY_METERS;
  const arrived =
    prev.arrived || (accuracyTrustworthy && distanceToDestinationMeters <= ARRIVAL_RADIUS_METERS);

  // Off-route detection with accuracy gate, consecutive confirmation, cooldown, and rate limit
  let consecutiveOffRouteCount = prev.consecutiveOffRouteCount;
  if (!arrived && accuracyTrustworthy && distanceFromRouteMeters > OFF_ROUTE_DISTANCE_METERS) {
    consecutiveOffRouteCount++;
  } else if (distanceFromRouteMeters <= OFF_ROUTE_DISTANCE_METERS) {
    consecutiveOffRouteCount = 0;
  }

  const isOffRoute = !arrived && consecutiveOffRouteCount >= OFF_ROUTE_CONFIRM_COUNT;
  const recentReroutes = prev.rerouteTimestampsMs.filter((ts) => nowMs - ts < REROUTE_WINDOW_MS);
  const cooldownPassed =
    prev.lastRerouteAtMs === null || nowMs - prev.lastRerouteAtMs >= REROUTE_COOLDOWN_MS;
  const underRateLimit = recentReroutes.length < REROUTE_MAX_PER_WINDOW;
  const shouldReroute = isOffRoute && cooldownPassed && underRateLimit;

  const nextState: NavigationTrackerState = {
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

export const TILE_SIZE = 256;
export const MIN_MAP_ZOOM = 5;
export const MAX_MAP_ZOOM = 18;

export function clampZoom(zoom: number): number {
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, Math.round(zoom)));
}

/** Projects (lat, lng) into global Web Mercator pixel coordinates at `zoom`. */
export function latLngToWorldPx(coords: Coordinates, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, coords.latitude));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((coords.longitude + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

/** Inverse Web Mercator projection from global pixel coordinates to (lat, lng). */
export function worldPxToLatLng(x: number, y: number, zoom: number): Coordinates {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const longitude = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const latitude = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { latitude, longitude };
}

/** Projects a geographic coordinate into local viewport pixels (0..width, 0..height). */
export function latLngToViewportPx(
  point: Coordinates,
  center: Coordinates,
  zoom: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const cPx = latLngToWorldPx(center, zoom);
  const pPx = latLngToWorldPx(point, zoom);
  return {
    x: pPx.x - cPx.x + width / 2,
    y: pPx.y - cPx.y + height / 2,
  };
}

/** Computes center & zoom so all `points` fit comfortably inside a viewport of `width x height`. */
export function computeFitViewport(
  points: readonly Coordinates[],
  width: number,
  height: number,
  paddingPx = 48,
): { center: Coordinates; zoom: number } {
  const valid = points.filter((p) => isValidCoordinates(p.latitude, p.longitude));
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
    if (p.latitude < minLat) minLat = p.latitude;
    if (p.latitude > maxLat) maxLat = p.latitude;
    if (p.longitude < minLng) minLng = p.longitude;
    if (p.longitude > maxLng) maxLng = p.longitude;
  }
  const center: Coordinates = {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
  };

  const usableW = Math.max(64, width - paddingPx * 2);
  const usableH = Math.max(64, height - paddingPx * 2);

  for (let z = MAX_MAP_ZOOM; z >= MIN_MAP_ZOOM; z--) {
    const nw = latLngToWorldPx({ latitude: maxLat, longitude: minLng }, z);
    const se = latLngToWorldPx({ latitude: minLat, longitude: maxLng }, z);
    if (Math.abs(se.x - nw.x) <= usableW && Math.abs(se.y - nw.y) <= usableH) {
      return { center, zoom: z };
    }
  }
  return { center, zoom: MIN_MAP_ZOOM };
}

export type MapStyleMode = 'osm' | 'carto_light';

export interface VisibleTile {
  key: string;
  url: string;
  left: number;
  top: number;
}

/** Computes the visible slippy-map tile URLs and pixel offsets for a viewport. */
export function computeVisibleTiles(
  center: Coordinates,
  zoom: number,
  width: number,
  height: number,
  style: MapStyleMode = 'osm',
): VisibleTile[] {
  const z = clampZoom(zoom);
  const maxTile = Math.pow(2, z);
  const cPx = latLngToWorldPx(center, z);
  const minX = cPx.x - width / 2;
  const minY = cPx.y - height / 2;

  const startTx = Math.floor(minX / TILE_SIZE);
  const endTx = Math.floor((minX + width) / TILE_SIZE);
  const startTy = Math.floor(minY / TILE_SIZE);
  const endTy = Math.floor((minY + height) / TILE_SIZE);

  const tiles: VisibleTile[] = [];
  for (let tx = startTx; tx <= endTx; tx++) {
    for (let ty = startTy; ty <= endTy; ty++) {
      if (ty < 0 || ty >= maxTile) continue;
      const wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
      const url =
        style === 'carto_light'
          ? `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${wrappedTx}/${ty}.png`
          : `https://tile.openstreetmap.org/${z}/${wrappedTx}/${ty}.png`;
      tiles.push({
        key: `${style}-${z}-${tx}-${ty}`,
        url,
        left: Math.round(tx * TILE_SIZE - minX),
        top: Math.round(ty * TILE_SIZE - minY),
      });
    }
  }
  return tiles;
}

export interface PolylineSegmentPx {
  key: string;
  cx: number;
  cy: number;
  length: number;
  angleRad: number;
}

/**
 * Downsamples & projects a route polyline into viewport line segments for pure RN rendering.
 * Keeps segment count smooth and performant (<= 140 segments) at any zoom level.
 */
export function projectPolylineSegments(
  geometry: readonly Coordinates[],
  center: Coordinates,
  zoom: number,
  width: number,
  height: number,
): PolylineSegmentPx[] {
  if (geometry.length < 2) return [];
  const stride = Math.max(1, Math.ceil(geometry.length / 140));
  const sampled: Coordinates[] = [];
  for (let i = 0; i < geometry.length; i += stride) {
    sampled.push(geometry[i]);
  }
  if (sampled[sampled.length - 1] !== geometry[geometry.length - 1]) {
    sampled.push(geometry[geometry.length - 1]);
  }

  const pts = sampled.map((c) => latLngToViewportPx(c, center, zoom, width, height));
  const segments: PolylineSegmentPx[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const length = Math.hypot(dx, dy);
    if (length < 1.5) continue;
    // Skip segments completely outside viewport bounds (with 80px margin)
    const minX = Math.min(p1.x, p2.x);
    const maxX = Math.max(p1.x, p2.x);
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    if (maxX < -80 || minX > width + 80 || maxY < -80 || minY > height + 80) continue;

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
