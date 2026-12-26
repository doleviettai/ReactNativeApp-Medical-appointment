/**
 * Pure TypeScript Geolocation Permission State Machine, GPS Noise/Stale/Jump Filter,
 * and Platform-Agnostic Geolocation Service Controller (R5: no React/RN/Expo imports).
 */
import { haversineDistanceKm, isValidCoordinates, type Coordinates } from './geo-rules';
import type { GpsFix } from './navigation-rules';

/** All 15 explicit location & permission lifecycle states (never collapsed into a single error). */
export type LocationState =
  | 'not_requested'
  | 'requesting_permission'
  | 'granted_precise'
  | 'granted_approximate'
  | 'denied'
  | 'blocked'
  | 'gps_unavailable'
  | 'unsupported'
  | 'locating'
  | 'located'
  | 'low_accuracy'
  | 'signal_lost'
  | 'timeout'
  | 'network_error'
  | 'map_service_error';

export type LocationPermissionStatus =
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'blocked'
  | 'unsupported'
  | 'insecure_context';

export type LocationPrecision = 'precise' | 'approximate' | 'unknown';

export type LocationFailureReason =
  | 'denied'
  | 'blocked'
  | 'gps_unavailable'
  | 'timeout'
  | 'unsupported'
  | 'insecure_context'
  | 'invalid_coordinates';

export type PlatformEnvironment =
  | 'ios_safari'
  | 'android_chrome'
  | 'android_firefox'
  | 'android_samsung'
  | 'desktop_web'
  | 'ios_native'
  | 'android_native'
  | 'unknown';

export type LocationRequestResult =
  | {
      status: 'granted';
      coords: Coordinates;
      fix: GpsFix;
      precision: LocationPrecision;
      isStale: boolean;
      usedFallbackAccuracy: boolean;
    }
  | {
      status: 'denied';
      reason: 'denied' | 'blocked';
    }
  | {
      status: 'unavailable';
      reason: 'gps_unavailable' | 'timeout' | 'unsupported' | 'insecure_context' | 'invalid_coordinates';
    };

/** Accuracy threshold above which a fix is classified as Approximate Location (e.g. iOS 14+ / Android 12+ coarse). */
export const APPROXIMATE_ACCURACY_THRESHOLD_METERS = 100;
/** Accuracy threshold above which active navigation warns about low accuracy. */
export const LOW_ACCURACY_THRESHOLD_METERS = 80;
/** Maximum age (ms) for a single-shot GPS fix before it is flagged as stale. */
export const MAX_SINGLE_FIX_AGE_MS = 30_000;
/** Maximum age (ms) for a live navigation GPS fix before it is rejected as stale. */
export const MAX_LIVE_FIX_AGE_MS = 15_000;
/** Maximum plausible urban vehicle speed (m/s, ~234 km/h) used to filter Wi-Fi/cell teleport jumps. */
export const MAX_PLAUSIBLE_SPEED_MPS = 65;
/** Minimum interval (ms) between stationary UI updates to prevent excessive re-renders & battery drain. */
export const MIN_STATIONARY_UPDATE_INTERVAL_MS = 1_500;
/** Minimum displacement (meters) that bypasses the stationary throttle. */
export const MIN_MOVEMENT_METERS = 5;

export function classifyPrecision(accuracyMeters: number | null): LocationPrecision {
  if (accuracyMeters === null || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return 'unknown';
  }
  return accuracyMeters <= APPROXIMATE_ACCURACY_THRESHOLD_METERS ? 'precise' : 'approximate';
}

export function isFixStale(fix: Pick<GpsFix, 'timestampMs'>, nowMs: number = Date.now(), maxAgeMs: number = MAX_SINGLE_FIX_AGE_MS): boolean {
  if (!Number.isFinite(fix.timestampMs)) return true;
  return nowMs - fix.timestampMs > maxAgeMs;
}

export function mapFailureToLocationState(reason: LocationFailureReason): LocationState {
  switch (reason) {
    case 'denied':
      return 'denied';
    case 'blocked':
      return 'blocked';
    case 'timeout':
      return 'timeout';
    case 'unsupported':
    case 'insecure_context':
      return 'unsupported';
    case 'gps_unavailable':
    case 'invalid_coordinates':
    default:
      return 'gps_unavailable';
  }
}

export function mapSuccessToLocationState(fix: GpsFix, precision: LocationPrecision): LocationState {
  if (precision === 'approximate') return 'granted_approximate';
  if (fix.accuracyMeters !== null && fix.accuracyMeters > LOW_ACCURACY_THRESHOLD_METERS) {
    return 'low_accuracy';
  }
  return 'located';
}

export type GpsFilterRejectionReason =
  | 'invalid_coordinates'
  | 'out_of_order'
  | 'stale'
  | 'teleport_jump'
  | 'throttled';

export type GpsFilterDecision =
  | { accepted: true; fix: GpsFix; precision: LocationPrecision; isLowAccuracy: boolean }
  | { accepted: false; reason: GpsFilterRejectionReason };

/**
 * Stateful GPS noise, stale-fix, teleport-jump, and stationary-throttle filter.
 * Used for outdoor navigation ONLY — never fabricates precision or coordinates.
 */
export class GpsFixFilter {
  private lastAcceptedFix: GpsFix | null = null;
  private lastAcceptedWallMs = 0;

  reset(): void {
    this.lastAcceptedFix = null;
    this.lastAcceptedWallMs = 0;
  }

  evaluate(
    rawFix: GpsFix,
    options: { nowMs?: number; maxAgeMs?: number; isLiveNavigation?: boolean } = {},
  ): GpsFilterDecision {
    const nowMs = options.nowMs ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? (options.isLiveNavigation ? MAX_LIVE_FIX_AGE_MS : MAX_SINGLE_FIX_AGE_MS);

    if (!isValidCoordinates(rawFix.coords.latitude, rawFix.coords.longitude)) {
      return { accepted: false, reason: 'invalid_coordinates' };
    }

    const fix: GpsFix = {
      ...rawFix,
      accuracyMeters:
        typeof rawFix.accuracyMeters === 'number' && Number.isFinite(rawFix.accuracyMeters) && rawFix.accuracyMeters >= 0
          ? Math.round(rawFix.accuracyMeters)
          : null,
      timestampMs: Number.isFinite(rawFix.timestampMs) ? rawFix.timestampMs : nowMs,
    };

    if (nowMs - fix.timestampMs > maxAgeMs) {
      return { accepted: false, reason: 'stale' };
    }

    const prev = this.lastAcceptedFix;
    if (prev) {
      if (fix.timestampMs < prev.timestampMs) {
        return { accepted: false, reason: 'out_of_order' };
      }

      const distMeters = haversineDistanceKm(prev.coords, fix.coords) * 1000;
      const dtSeconds = (fix.timestampMs - prev.timestampMs) / 1000;

      // Filter impossible teleport jumps caused by Wi-Fi ↔ 4G/5G handoff or indoor multipath
      if (dtSeconds > 0 && dtSeconds < 10) {
        const impliedSpeed = distMeters / dtSeconds;
        const poorAccuracy = fix.accuracyMeters !== null && fix.accuracyMeters > 40;
        if ((impliedSpeed > MAX_PLAUSIBLE_SPEED_MPS && poorAccuracy) || (dtSeconds <= 2 && distMeters > 500)) {
          return { accepted: false, reason: 'teleport_jump' };
        }
      }

      // Throttle rapid stationary updates to reduce UI re-renders and battery usage
      const wallElapsed = nowMs - this.lastAcceptedWallMs;
      if (
        options.isLiveNavigation &&
        distMeters < MIN_MOVEMENT_METERS &&
        wallElapsed < MIN_STATIONARY_UPDATE_INTERVAL_MS &&
        (fix.accuracyMeters === null ||
          prev.accuracyMeters === null ||
          Math.abs(fix.accuracyMeters - prev.accuracyMeters) < 10)
      ) {
        return { accepted: false, reason: 'throttled' };
      }
    }

    this.lastAcceptedFix = fix;
    this.lastAcceptedWallMs = nowMs;
    const precision = classifyPrecision(fix.accuracyMeters);
    const isLowAccuracy =
      precision === 'approximate' ||
      (fix.accuracyMeters !== null && fix.accuracyMeters > LOW_ACCURACY_THRESHOLD_METERS);

    return { accepted: true, fix, precision, isLowAccuracy };
  }
}

/** Detects browser / OS platform family from user-agent string (pure TS, safe on all runtimes). */
export function detectWebPlatformEnvironment(userAgent: string): PlatformEnvironment {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios_safari';
  if (/samsungbrowser/.test(ua)) return 'android_samsung';
  if (/android/.test(ua) && /firefox|fxios/.test(ua)) return 'android_firefox';
  if (/android/.test(ua)) return 'android_chrome';
  if (ua.length > 0) return 'desktop_web';
  return 'unknown';
}

// ============================================================================
// Injectable Geolocation Provider & Service Driver (100% unit-testable in Node)
// ============================================================================

export interface RawGeoPosition {
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    heading?: number | null;
    speed?: number | null;
  };
  timestamp?: number;
}

export interface RawGeoError {
  /** Standard W3C GeolocationPositionError codes: 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT */
  code: number;
  message?: string;
}

export interface GeoRequestOptions {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
}

export interface GeolocationProvider {
  isSupported: () => boolean;
  isSecureContext: () => boolean;
  queryPermission?: () => Promise<LocationPermissionStatus>;
  getCurrentPosition: (
    onSuccess: (pos: RawGeoPosition) => void,
    onError: (err: RawGeoError) => void,
    options?: GeoRequestOptions,
  ) => void;
  watchPosition: (
    onSuccess: (pos: RawGeoPosition) => void,
    onError: (err: RawGeoError) => void,
    options?: GeoRequestOptions,
  ) => number;
  clearWatch: (watchId: number) => void;
  now?: () => number;
}

export function rawPositionToGpsFix(pos: RawGeoPosition, nowMs: number = Date.now()): GpsFix | null {
  const lat = pos.coords?.latitude;
  const lng = pos.coords?.longitude;
  if (!isValidCoordinates(lat, lng)) return null;
  return {
    coords: { latitude: lat, longitude: lng },
    accuracyMeters:
      typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy >= 0
        ? Math.round(pos.coords.accuracy)
        : null,
    heading:
      typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
        ? pos.coords.heading
        : null,
    speedMps:
      typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed)
        ? pos.coords.speed
        : null,
    timestampMs: typeof pos.timestamp === 'number' && Number.isFinite(pos.timestamp) ? pos.timestamp : nowMs,
  };
}

export interface GeolocationService {
  checkPermissionStatus: () => Promise<LocationPermissionStatus>;
  requestCurrentLocation: (options?: {
    highAccuracyTimeoutMs?: number;
    fallbackTimeoutMs?: number;
    allowBalancedFallback?: boolean;
  }) => Promise<LocationRequestResult>;
  watchLocation: (
    onFix: (fix: GpsFix, meta: { precision: LocationPrecision; isLowAccuracy: boolean }) => void,
    onError: (reason: LocationFailureReason) => void,
    options?: { enableHighAccuracy?: boolean; timeoutMs?: number; maximumAgeMs?: number; maxConsecutiveTimeouts?: number },
  ) => () => void;
  getActiveWatchCount: () => number;
}

/**
 * Creates a resilient, cross-platform geolocation service with:
 * - Secure context & capability checks (HTTPS check on mobile web).
 * - Permissions API inspection (distinguishes `prompt`, `granted`, `denied`, `blocked`).
 * - High-accuracy request with bounded automatic single fallback to balanced accuracy on timeout/unavailable.
 * - GPS noise, stale-fix, and teleport-jump filtering during live watch.
 * - Duplicate watcher guard and guaranteed cleanup (no orphan watchers, no callbacks after stop).
 */
export function createGeolocationService(provider: GeolocationProvider): GeolocationService {
  const now = () => (provider.now ? provider.now() : Date.now());
  const activeWatchIds = new Set<number>();

  async function checkPermissionStatus(): Promise<LocationPermissionStatus> {
    if (!provider.isSupported()) return 'unsupported';
    if (!provider.isSecureContext()) return 'insecure_context';
    if (!provider.queryPermission) return 'prompt';
    try {
      return await provider.queryPermission();
    } catch {
      return 'prompt';
    }
  }

  function singleShot(opts: GeoRequestOptions): Promise<{ ok: true; pos: RawGeoPosition } | { ok: false; err: RawGeoError }> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (result: { ok: true; pos: RawGeoPosition } | { ok: false; err: RawGeoError }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      try {
        provider.getCurrentPosition(
          (pos) => done({ ok: true, pos }),
          (err) => done({ ok: false, err }),
          opts,
        );
      } catch {
        done({ ok: false, err: { code: 2 } });
      }
    });
  }

  async function requestCurrentLocation(
    options: {
      highAccuracyTimeoutMs?: number;
      fallbackTimeoutMs?: number;
      allowBalancedFallback?: boolean;
    } = {},
  ): Promise<LocationRequestResult> {
    if (!provider.isSupported()) {
      return { status: 'unavailable', reason: 'unsupported' };
    }
    if (!provider.isSecureContext()) {
      return { status: 'unavailable', reason: 'insecure_context' };
    }

    const prePerm = await checkPermissionStatus();
    if (prePerm === 'blocked') {
      return { status: 'denied', reason: 'blocked' };
    }

    const highTimeout = options.highAccuracyTimeoutMs ?? 10_000;
    const fallbackTimeout = options.fallbackTimeoutMs ?? 12_000;
    const allowFallback = options.allowBalancedFallback ?? true;

    // Attempt 1: High-accuracy GPS
    let attempt = await singleShot({
      enableHighAccuracy: true,
      timeout: highTimeout,
      maximumAge: 10_000,
    });
    let usedFallbackAccuracy = false;

    // Attempt 2 (bounded to 1 retry): If high-accuracy timed out or GPS unavailable indoors, try balanced/network accuracy
    if (attempt.ok === false && 'err' in attempt && attempt.err.code !== 1 && allowFallback) {
      usedFallbackAccuracy = true;
      attempt = await singleShot({
        enableHighAccuracy: false,
        timeout: fallbackTimeout,
        maximumAge: 30_000,
      });
    }

    if (attempt.ok === false) {
      const errCode = 'err' in attempt ? attempt.err.code : 2;
      if (errCode === 1) {
        const postPerm = await checkPermissionStatus();
        return { status: 'denied', reason: postPerm === 'blocked' || postPerm === 'denied' ? 'blocked' : 'denied' };
      }
      if (errCode === 3) {
        return { status: 'unavailable', reason: 'timeout' };
      }
      return { status: 'unavailable', reason: 'gps_unavailable' };
    }

    const nowMs = now();
    const pos = 'pos' in attempt ? attempt.pos : null;
    const fix = pos ? rawPositionToGpsFix(pos, nowMs) : null;
    if (!fix) {
      return { status: 'unavailable', reason: 'invalid_coordinates' };
    }

    const precision = classifyPrecision(fix.accuracyMeters);
    const stale = isFixStale(fix, nowMs, MAX_SINGLE_FIX_AGE_MS);
    return {
      status: 'granted',
      coords: fix.coords,
      fix,
      precision,
      isStale: stale,
      usedFallbackAccuracy,
    };
  }

  function watchLocation(
    onFix: (fix: GpsFix, meta: { precision: LocationPrecision; isLowAccuracy: boolean }) => void,
    onError: (reason: LocationFailureReason) => void,
    options: { enableHighAccuracy?: boolean; timeoutMs?: number; maximumAgeMs?: number; maxConsecutiveTimeouts?: number } = {},
  ): () => void {
    if (!provider.isSupported()) {
      onError('unsupported');
      return () => {};
    }
    if (!provider.isSecureContext()) {
      onError('insecure_context');
      return () => {};
    }

    const filter = new GpsFixFilter();
    const maxTimeouts = options.maxConsecutiveTimeouts ?? 3;
    let consecutiveTimeouts = 0;
    let stopped = false;
    let watchId: number | null = null;

    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      if (watchId !== null) {
        activeWatchIds.delete(watchId);
        try {
          provider.clearWatch(watchId);
        } catch {
          // ignore cleanup errors
        }
        watchId = null;
      }
    };

    try {
      watchId = provider.watchPosition(
        (pos) => {
          if (stopped) return;
          const nowMs = now();
          const rawFix = rawPositionToGpsFix(pos, nowMs);
          if (!rawFix) return;
          consecutiveTimeouts = 0;
          const decision = filter.evaluate(rawFix, { nowMs, isLiveNavigation: true });
          if (decision.accepted) {
            onFix(decision.fix, { precision: decision.precision, isLowAccuracy: decision.isLowAccuracy });
          }
        },
        (err) => {
          if (stopped) return;
          if (err.code === 1) {
            // Permission revoked mid-session: immediately stop watcher!
            cleanup();
            onError('blocked');
            return;
          }
          if (err.code === 3) {
            consecutiveTimeouts++;
            onError('timeout');
            if (consecutiveTimeouts >= maxTimeouts) {
              cleanup();
            }
            return;
          }
          onError('gps_unavailable');
        },
        {
          enableHighAccuracy: options.enableHighAccuracy ?? true,
          maximumAge: options.maximumAgeMs ?? 3_000,
          timeout: options.timeoutMs ?? 12_000,
        },
      );
      activeWatchIds.add(watchId);
    } catch {
      onError('gps_unavailable');
      return () => {};
    }

    return cleanup;
  }

  return {
    checkPermissionStatus,
    requestCurrentLocation,
    watchLocation,
    getActiveWatchCount: () => activeWatchIds.size,
  };
}
