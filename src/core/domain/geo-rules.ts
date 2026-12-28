/**
 * Pure TypeScript geographic, routing, deep-link, and travel reminder rules (R5).
 */
import { slotInstant } from './appointment-rules';
import type {
  Appointment,
  Branch,
  GpsDistanceUnit,
  GpsRoutingProfile,
  GpsSettings,
  GpsVisibilityPolicy,
  TimeSlot,
} from './types';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function isValidCoordinates(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/** Normalizes Vietnamese/Unicode text for diacritic-insensitive search. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export interface BranchSearchCriteria {
  query?: string;
  city?: string;
  district?: string;
  userCoords?: Coordinates | null;
  maxDistanceKm?: number | null;
}

export interface BranchSearchItem {
  branch: Branch;
  distanceKm: number | null;
}

/**
 * Filters and sorts clinic branches by search text (name, address, city, district),
 * area filters (city, district), and optional max distance from patient GPS.
 */
export function filterAndSortBranches(
  branches: readonly Branch[],
  criteria: BranchSearchCriteria = {},
): BranchSearchItem[] {
  const q = normalizeSearchText(criteria.query ?? '');
  const cityNorm = normalizeSearchText(criteria.city ?? '');
  const districtNorm = normalizeSearchText(criteria.district ?? '');
  const userCoords =
    criteria.userCoords && isValidCoordinates(criteria.userCoords.latitude, criteria.userCoords.longitude)
      ? criteria.userCoords
      : null;
  const maxKm =
    typeof criteria.maxDistanceKm === 'number' && Number.isFinite(criteria.maxDistanceKm) && criteria.maxDistanceKm > 0
      ? criteria.maxDistanceKm
      : null;

  const matched: BranchSearchItem[] = [];
  for (const branch of branches) {
    if (cityNorm && normalizeSearchText(branch.city) !== cityNorm) continue;
    if (districtNorm && normalizeSearchText(branch.district) !== districtNorm) continue;
    if (q) {
      const haystack = normalizeSearchText(`${branch.name} ${branch.address} ${branch.district} ${branch.city}`);
      if (!haystack.includes(q)) continue;
    }

    const distanceKm =
      userCoords && isValidCoordinates(branch.latitude, branch.longitude)
        ? haversineDistanceKm(userCoords, { latitude: branch.latitude!, longitude: branch.longitude! })
        : null;

    if (maxKm !== null && userCoords && (distanceKm === null || distanceKm > maxKm)) {
      continue;
    }

    matched.push({ branch, distanceKm });
  }

  return matched.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
    if (a.distanceKm !== null) return -1;
    if (b.distanceKm !== null) return 1;
    return a.branch.name.localeCompare(b.branch.name);
  });
}

/** Extracts distinct cities and districts from live branches (never hardcoded). */
export function extractBranchAreas(branches: readonly Branch[]): { cities: string[]; districtsByCity: Record<string, string[]> } {
  const citySet = new Set<string>();
  const distMap = new Map<string, Set<string>>();
  for (const b of branches) {
    const city = b.city.trim();
    const district = b.district.trim();
    if (city) {
      citySet.add(city);
      if (!distMap.has(city)) distMap.set(city, new Set<string>());
      if (district) distMap.get(city)!.add(district);
    }
  }
  const cities = [...citySet].sort((a, b) => a.localeCompare(b));
  const districtsByCity: Record<string, string[]> = {};
  for (const [city, set] of distMap.entries()) {
    districtsByCity[city] = [...set].sort((a, b) => a.localeCompare(b));
  }
  return { cities, districtsByCity };
}

/**
 * Returns true if `incoming` is newer than `current` based on `location_version`
 * and `updated_at` timestamp, preventing stale caches from overwriting newer clinic locations.
 */
export function isNewerBranchVersion(
  incoming: Pick<Branch, 'location_version' | 'updated_at'>,
  current: Pick<Branch, 'location_version' | 'updated_at'> | null | undefined,
): boolean {
  if (!current) return true;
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

export interface GeocodedPlace {
  displayName: string;
  address: string;
  city: string;
  district: string;
  latitude: number;
  longitude: number;
}

export interface NominatimRawItem {
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: {
    house_number?: string;
    road?: string;
    suburb?: string;
    quarter?: string;
    city_district?: string;
    county?: string;
    district?: string;
    town?: string;
    city?: string;
    state?: string;
    province?: string;
  };
}

export function parseNominatimItem(item: NominatimRawItem): GeocodedPlace | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!isValidCoordinates(lat, lng)) return null;
  const addr = item.address ?? {};
  const city = (addr.city || addr.state || addr.province || addr.town || '').trim();
  const district = (addr.city_district || addr.district || addr.county || addr.suburb || addr.quarter || '').trim();
  const street = [addr.house_number, addr.road].filter(Boolean).join(' ').trim();
  const displayName = (item.display_name ?? '').trim();
  const address = displayName || [street, district, city].filter(Boolean).join(', ');
  if (!address) return null;
  return {
    displayName: displayName || address,
    address,
    city,
    district,
    latitude: Math.round(lat * 1_000_000) / 1_000_000,
    longitude: Math.round(lng * 1_000_000) / 1_000_000,
  };
}

export function parseNominatimSearchResults(raw: unknown): GeocodedPlace[] {
  if (!Array.isArray(raw)) return [];
  const results: GeocodedPlace[] = [];
  for (const entry of raw) {
    const parsed = parseNominatimItem(entry as NominatimRawItem);
    if (parsed) results.push(parsed);
  }
  return results;
}

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in kilometers (Haversine formula). */
export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export interface RouteEstimate {
  distanceKm: number;
  etaMinutes: number;
  source: 'provider' | 'haversine_estimate';
  isLiveTraffic: boolean;
  providerError: string | null;
}

/**
 * Honest fallback ETA when no live routing provider is configured or when the provider fails.
 * Assumes ~25 km/h urban road speed + 5 min parking/check-in buffer. Never claims live traffic.
 */
export function estimateTravelFallback(distanceKm: number, providerError: string | null = null): RouteEstimate {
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

export interface MapDeepLinks {
  googleMapsUrl: string;
  appleMapsUrl: string;
  defaultGeoUrl: string;
}

/** Builds platform-standard deep links for Google Maps, Apple Maps, and generic geo URI. */
export function buildMapDeepLinks(branch: Pick<Branch, 'name' | 'address' | 'latitude' | 'longitude'>): MapDeepLinks | null {
  if (!isValidCoordinates(branch.latitude, branch.longitude)) return null;
  const lat = branch.latitude!;
  const lng = branch.longitude!;
  const label = encodeURIComponent(branch.name);
  return {
    googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`,
    appleMapsUrl: `https://maps.apple.com/?daddr=${lat},${lng}&q=${label}&dirflg=d`,
    defaultGeoUrl: `geo:${lat},${lng}?q=${lat},${lng}(${label})`,
  };
}

export interface ProjectedMarker {
  id: string;
  label: string;
  xPct: number;
  yPct: number;
  isUser: boolean;
}

/** Projects branches (with valid coordinates) and optional user location into [12%..88%] viewport coords. */
export function projectMarkers(branches: readonly Branch[], userCoords: Coordinates | null): ProjectedMarker[] {
  const validBranches = branches.filter((b) => isValidCoordinates(b.latitude, b.longitude));
  const points: { id: string; label: string; lat: number; lng: number; isUser: boolean }[] = validBranches.map((b) => ({
    id: b.id,
    label: b.name,
    lat: b.latitude!,
    lng: b.longitude!,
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
  if (points.length === 0) return [];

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

export interface TravelReminderPlan {
  triggerAtIso: string;
  minutesBeforeAppointment: number;
  etaMinutes: number;
  dedupeKey: string;
  title: string;
  body: string;
}

/**
 * Computes when to remind a patient to leave for their appointment based on ETA.
 * Example: appointment at 09:00, ETA 20 min → reminds 45 min before (08:15).
 */
export function buildTravelReminderPlan(
  appointment: Pick<Appointment, 'id'>,
  slot: Pick<TimeSlot, 'slot_date' | 'start_time' | 'end_time'>,
  etaMinutes: number,
  now: Date = new Date(),
): TravelReminderPlan | null {
  const startMs = slotInstant(slot, false);
  if (startMs <= now.getTime()) return null;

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

// ============================================================================
// Admin-managed GPS Business Settings & Safe Bounds
// ============================================================================

export const GPS_SETTINGS_BOUNDS = {
  searchRadiusKm: { min: 1, max: 200 },
  accuracyThresholdMeters: { min: 10, max: 500 },
  updateIntervalSeconds: { min: 2, max: 60 },
} as const;

export const DEFAULT_GPS_SETTINGS: GpsSettings = {
  id: 'default',
  distance_unit: 'km',
  search_radius_km: 25,
  accuracy_threshold_meters: 100,
  update_interval_seconds: 5,
  visibility_policy: 'active_only',
  routing_profile: 'driving',
  updated_by: null,
  updated_at: '',
};

const VALID_UNITS: ReadonlySet<GpsDistanceUnit> = new Set(['km', 'm']);
const VALID_VISIBILITY: ReadonlySet<GpsVisibilityPolicy> = new Set(['always_show', 'active_only', 'on_request']);
const VALID_PROFILES: ReadonlySet<GpsRoutingProfile> = new Set(['driving', 'walking', 'cycling']);

/** Validates an Admin GPS configuration patch against safe operational bounds. */
export function validateGpsSettingsPatch(patch: Partial<GpsSettings>): { ok: true } | { ok: false; field: string } {
  if (patch.distance_unit !== undefined && !VALID_UNITS.has(patch.distance_unit)) {
    return { ok: false, field: 'distance_unit' };
  }
  if (patch.search_radius_km !== undefined) {
    if (
      typeof patch.search_radius_km !== 'number' ||
      !Number.isFinite(patch.search_radius_km) ||
      patch.search_radius_km < GPS_SETTINGS_BOUNDS.searchRadiusKm.min ||
      patch.search_radius_km > GPS_SETTINGS_BOUNDS.searchRadiusKm.max
    ) {
      return { ok: false, field: 'search_radius_km' };
    }
  }
  if (patch.accuracy_threshold_meters !== undefined) {
    if (
      typeof patch.accuracy_threshold_meters !== 'number' ||
      !Number.isFinite(patch.accuracy_threshold_meters) ||
      !Number.isInteger(patch.accuracy_threshold_meters) ||
      patch.accuracy_threshold_meters < GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.min ||
      patch.accuracy_threshold_meters > GPS_SETTINGS_BOUNDS.accuracyThresholdMeters.max
    ) {
      return { ok: false, field: 'accuracy_threshold_meters' };
    }
  }
  if (patch.update_interval_seconds !== undefined) {
    if (
      typeof patch.update_interval_seconds !== 'number' ||
      !Number.isFinite(patch.update_interval_seconds) ||
      !Number.isInteger(patch.update_interval_seconds) ||
      patch.update_interval_seconds < GPS_SETTINGS_BOUNDS.updateIntervalSeconds.min ||
      patch.update_interval_seconds > GPS_SETTINGS_BOUNDS.updateIntervalSeconds.max
    ) {
      return { ok: false, field: 'update_interval_seconds' };
    }
  }
  if (patch.visibility_policy !== undefined && !VALID_VISIBILITY.has(patch.visibility_policy)) {
    return { ok: false, field: 'visibility_policy' };
  }
  if (patch.routing_profile !== undefined && !VALID_PROFILES.has(patch.routing_profile)) {
    return { ok: false, field: 'routing_profile' };
  }
  return { ok: true };
}

/** Formats a distance in km using the Admin-configured unit (`km` or `m`). */
export function formatDistanceWithUnit(distanceKm: number, unit: GpsDistanceUnit = 'km'): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '—';
  if (unit === 'm' || distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}
