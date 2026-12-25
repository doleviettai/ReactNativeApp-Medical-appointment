import type { Coordinates } from '@/core/domain/geo-rules';
import type { GpsFix } from '@/core/domain/navigation-rules';

export type LocationErrorReason = 'denied' | 'unavailable' | 'timeout';

export type LocationResult =
  | { status: 'granted'; coords: Coordinates; fix: GpsFix }
  | { status: 'denied' }
  | { status: 'unavailable' };

interface GeoPositionLike {
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    heading?: number | null;
    speed?: number | null;
  };
  timestamp?: number;
}

interface GeoNavLike {
  navigator?: {
    geolocation?: {
      getCurrentPosition: (
        success: (pos: GeoPositionLike) => void,
        error: (err: { code: number }) => void,
        opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
      ) => void;
      watchPosition: (
        success: (pos: GeoPositionLike) => void,
        error: (err: { code: number }) => void,
        opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
      ) => number;
      clearWatch: (id: number) => void;
    };
  };
}

function toGpsFix(pos: GeoPositionLike): GpsFix | null {
  const lat = pos.coords?.latitude;
  const lng = pos.coords?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  const coords: Coordinates = {
    latitude: lat,
    longitude: lng,
  };
  return {
    coords,
    accuracyMeters:
      typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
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
    timestampMs: typeof pos.timestamp === 'number' && Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now(),
  };
}

function mapGeoError(err: { code: number }): LocationErrorReason {
  if (err.code === 1) return 'denied';
  if (err.code === 3) return 'timeout';
  return 'unavailable';
}

/** Web GPS adapter using standard Geolocation API on explicit user request only. */
export async function requestCurrentLocation(): Promise<LocationResult> {
  const geo = (globalThis as GeoNavLike).navigator?.geolocation;
  if (!geo) return { status: 'unavailable' };
  return new Promise<LocationResult>((resolve) => {
    try {
      geo.getCurrentPosition(
        (pos) => {
          const fix = toGpsFix(pos);
          if (!fix) {
            resolve({ status: 'unavailable' });
            return;
          }
          resolve({ status: 'granted', coords: fix.coords, fix });
        },
        (err) => resolve(err.code === 1 ? { status: 'denied' } : { status: 'unavailable' }),
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
      );
    } catch {
      resolve({ status: 'unavailable' });
    }
  });
}

/**
 * Live Web GPS watcher during active navigation.
 * Balanced options (maximumAge: 3000ms, timeout: 12000ms) to avoid excessive battery drain.
 * Returns a cleanup function that immediately calls `clearWatch`.
 */
export function watchLocation(
  onFix: (fix: GpsFix) => void,
  onError: (reason: LocationErrorReason) => void,
): () => void {
  const geo = (globalThis as GeoNavLike).navigator?.geolocation;
  if (!geo) {
    onError('unavailable');
    return () => {};
  }
  try {
    const watchId = geo.watchPosition(
      (pos) => {
        const fix = toGpsFix(pos);
        if (fix) onFix(fix);
      },
      (err) => onError(mapGeoError(err)),
      { enableHighAccuracy: true, maximumAge: 3_000, timeout: 12_000 },
    );
    return () => {
      try {
        geo.clearWatch(watchId);
      } catch {
        // ignore clearWatch cleanup errors
      }
    };
  } catch {
    onError('unavailable');
    return () => {};
  }
}
