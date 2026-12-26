import {
  createGeolocationService,
  detectWebPlatformEnvironment,
  type GeolocationProvider,
  type LocationFailureReason,
  type LocationPermissionStatus,
  type LocationPrecision,
  type LocationRequestResult,
  type PlatformEnvironment,
  type RawGeoError,
  type RawGeoPosition,
} from '@/core/domain/location-rules';
import type { GpsFix } from '@/core/domain/navigation-rules';

export type LocationErrorReason = LocationFailureReason;
export type LocationResult = LocationRequestResult;

interface PermissionStatusLike {
  state: 'granted' | 'denied' | 'prompt';
  onchange: (() => void) | null;
}

interface WebGlobalLike {
  isSecureContext?: boolean;
  navigator?: {
    userAgent?: string;
    geolocation?: {
      getCurrentPosition: (
        success: (pos: RawGeoPosition) => void,
        error: (err: RawGeoError) => void,
        opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
      ) => void;
      watchPosition: (
        success: (pos: RawGeoPosition) => void,
        error: (err: RawGeoError) => void,
        opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
      ) => number;
      clearWatch: (id: number) => void;
    };
    permissions?: {
      query: (descriptor: { name: 'geolocation' }) => Promise<PermissionStatusLike>;
    };
  };
  addEventListener?: (type: string, cb: () => void) => void;
  removeEventListener?: (type: string, cb: () => void) => void;
}

function getWebGlobal(): WebGlobalLike {
  return globalThis as unknown as WebGlobalLike;
}

function mapBrowserPermissionState(state: string | undefined): LocationPermissionStatus {
  if (state === 'granted') return 'granted';
  if (state === 'denied') return 'blocked';
  return 'prompt';
}

const webProvider: GeolocationProvider = {
  isSupported: () => Boolean(getWebGlobal().navigator?.geolocation),
  isSecureContext: () => {
    const g = getWebGlobal();
    // If isSecureContext is explicitly false (e.g. HTTP on mobile LAN IP), report insecure context.
    return g.isSecureContext !== false;
  },
  queryPermission: async () => {
    const perms = getWebGlobal().navigator?.permissions;
    if (!perms || typeof perms.query !== 'function') return 'prompt';
    try {
      const status = await perms.query({ name: 'geolocation' });
      return mapBrowserPermissionState(status?.state);
    } catch {
      // Safari iOS & older browsers may reject permissions.query({ name: 'geolocation' })
      return 'prompt';
    }
  },
  getCurrentPosition: (onSuccess, onError, opts) => {
    const geo = getWebGlobal().navigator?.geolocation;
    if (!geo) {
      onError({ code: 2, message: 'Geolocation unsupported' });
      return;
    }
    geo.getCurrentPosition(onSuccess, onError, opts);
  },
  watchPosition: (onSuccess, onError, opts) => {
    const geo = getWebGlobal().navigator?.geolocation;
    if (!geo) {
      onError({ code: 2, message: 'Geolocation unsupported' });
      return -1;
    }
    return geo.watchPosition(onSuccess, onError, opts);
  },
  clearWatch: (id) => {
    if (id < 0) return;
    getWebGlobal().navigator?.geolocation?.clearWatch(id);
  },
};

const service = createGeolocationService(webProvider);

export function getPlatformEnvironment(): PlatformEnvironment {
  return detectWebPlatformEnvironment(getWebGlobal().navigator?.userAgent ?? '');
}

/** Web browsers do not expose an API to open OS/browser site settings directly. */
export function canOpenLocationSettings(): boolean {
  return false;
}

export async function openLocationSettings(): Promise<boolean> {
  return false;
}

export async function checkLocationPermission(): Promise<LocationPermissionStatus> {
  return service.checkPermissionStatus();
}

/**
 * Web GPS adapter using standard Geolocation API on explicit user request only.
 * Automatically falls back once from high accuracy to balanced accuracy on timeout/unavailable
 * so indoor / low-end Android Chrome and Safari iOS users still get a valid fix when possible.
 */
export async function requestCurrentLocation(): Promise<LocationResult> {
  return service.requestCurrentLocation();
}

/**
 * Live Web GPS watcher during active navigation.
 * Filters stale fixes, out-of-order timestamps, teleport jumps, and stationary jitter.
 * Always stops immediately on permission revocation or cleanup.
 */
export function watchLocation(
  onFix: (fix: GpsFix, meta?: { precision: LocationPrecision; isLowAccuracy: boolean }) => void,
  onError: (reason: LocationErrorReason) => void,
): () => void {
  return service.watchLocation(
    (fix, meta) => onFix(fix, meta),
    (reason) => onError(reason),
  );
}

/**
 * Subscribes to browser permission changes (`navigator.permissions`) and tab focus resume
 * so revoking or re-enabling GPS in browser settings is reflected immediately.
 */
export function subscribeLocationLifecycle(
  onPermissionChange: (status: LocationPermissionStatus) => void,
  onForegroundResume?: () => void,
): () => void {
  const g = getWebGlobal();
  let disposed = false;
  let permStatus: PermissionStatusLike | null = null;

  const perms = g.navigator?.permissions;
  if (perms && typeof perms.query === 'function') {
    perms
      .query({ name: 'geolocation' })
      .then((status) => {
        if (disposed || !status) return;
        permStatus = status;
        status.onchange = () => {
          if (!disposed) {
            onPermissionChange(mapBrowserPermissionState(status.state));
          }
        };
      })
      .catch(() => {
        // Safari / Firefox fallback handled via focus listener below
      });
  }

  const handleFocus = () => {
    if (disposed) return;
    void checkLocationPermission().then((st) => {
      if (!disposed) onPermissionChange(st);
    });
    onForegroundResume?.();
  };

  g.addEventListener?.('focus', handleFocus);

  return () => {
    disposed = true;
    if (permStatus) {
      permStatus.onchange = null;
      permStatus = null;
    }
    g.removeEventListener?.('focus', handleFocus);
  };
}
