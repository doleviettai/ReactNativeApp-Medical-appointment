import { AppState, Linking, Platform } from 'react-native';

import {
  createGeolocationService,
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

interface NativeGeoGlobal {
  navigator?: {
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
  };
}

function getNativeGeo() {
  return (globalThis as unknown as NativeGeoGlobal).navigator?.geolocation ?? null;
}

const nativeFallbackProvider: GeolocationProvider = {
  isSupported: () => Boolean(getNativeGeo()),
  isSecureContext: () => true,
  queryPermission: async () => (getNativeGeo() ? 'prompt' : 'unsupported'),
  getCurrentPosition: (onSuccess, onError, opts) => {
    const geo = getNativeGeo();
    if (!geo) {
      onError({ code: 2, message: 'Native geolocation module unavailable' });
      return;
    }
    geo.getCurrentPosition(onSuccess, onError, opts);
  },
  watchPosition: (onSuccess, onError, opts) => {
    const geo = getNativeGeo();
    if (!geo) {
      onError({ code: 2, message: 'Native geolocation module unavailable' });
      return -1;
    }
    return geo.watchPosition(onSuccess, onError, opts);
  },
  clearWatch: (id) => {
    if (id < 0) return;
    getNativeGeo()?.clearWatch(id);
  },
};

const service = createGeolocationService(nativeFallbackProvider);

export function getPlatformEnvironment(): PlatformEnvironment {
  if (Platform.OS === 'ios') return 'ios_native';
  if (Platform.OS === 'android') return 'android_native';
  return 'unknown';
}

/** Native iOS and Android support opening the app's OS permission settings on explicit user tap. */
export function canOpenLocationSettings(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

export async function openLocationSettings(): Promise<boolean> {
  if (!canOpenLocationSettings()) return false;
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

export async function checkLocationPermission(): Promise<LocationPermissionStatus> {
  return service.checkPermissionStatus();
}

/**
 * Native GPS adapter.
 * Requests on-demand location only when user initiates (never background tracking, never fake coords).
 * Uses runtime geolocation if present; otherwise honestly reports `unsupported` so the UI offers
 * manual address search / map pin selection and notes `expo-location` native module readiness.
 */
export async function requestCurrentLocation(): Promise<LocationResult> {
  return service.requestCurrentLocation();
}

/**
 * Starts live GPS tracking during active in-app navigation and returns a stop/cleanup function.
 * Always stops immediately when the user exits navigation mode or revokes permission.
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

/** Subscribes to native AppState foreground resume to refresh permission status after visiting OS Settings. */
export function subscribeLocationLifecycle(
  onPermissionChange: (status: LocationPermissionStatus) => void,
  onForegroundResume?: () => void,
): () => void {
  const sub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      void checkLocationPermission().then(onPermissionChange);
      onForegroundResume?.();
    }
  });
  return () => sub.remove();
}
