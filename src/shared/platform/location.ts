import * as Location from 'expo-location';
import { AppState, Linking, Platform } from 'react-native';

import {
  createGeolocationService,
  type GeoRequestOptions,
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

/** Accuracy (metres) a remembered fix must have to stand in for a fresh high-accuracy one. */
const REUSABLE_FIX_ACCURACY_METERS = 50;
/** Live tracking asks for a fix about once a second, even when the user stands still. */
const WATCH_INTERVAL_MS = 1_000;
/** Pause before tracking restarts after the OS ended it (e.g. location was switched off). */
const WATCH_RETRY_MS = 5_000;

/** Failure with a W3C geolocation code, which is what the shared service understands. */
class GeoFailure extends Error {
  constructor(readonly code: 1 | 2 | 3) {
    super(`Geolocation failure ${code}`);
  }
}

/**
 * How many times in a row Android refused and also said it will not ask again.
 * One refusal proves nothing: an expired "Only this time" grant or a dismissed dialog looks the same,
 * although the dialog can still appear. A second one means the OS no longer shows it.
 */
let androidRefusals = 0;

async function queryPermission(): Promise<LocationPermissionStatus> {
  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.granted) {
    androidRefusals = 0;
    return 'granted';
  }
  if (permission.canAskAgain) return 'prompt';
  if (Platform.OS === 'android') return androidRefusals >= 2 ? 'blocked' : 'prompt';
  // iOS also reports "denied" while Location Services are off for the whole phone.
  return (await Location.hasServicesEnabledAsync()) ? 'blocked' : 'prompt';
}

async function ensurePermission(): Promise<boolean> {
  if ((await Location.getForegroundPermissionsAsync()).granted) return true;
  const answer = await Location.requestForegroundPermissionsAsync();
  androidRefusals = answer.granted || answer.canAskAgain ? 0 : androidRefusals + 1;
  return answer.granted;
}

/** Android can offer to switch location on without leaving the app; iOS has no such dialog. */
async function ensureLocationServices(mayAskUser: boolean): Promise<boolean> {
  if (await Location.hasServicesEnabledAsync()) return true;
  if (Platform.OS !== 'android' || !mayAskUser) return false;
  try {
    await Location.enableNetworkProviderAsync();
    return true;
  } catch {
    return false;
  }
}

function toRawPosition({ coords, timestamp }: Location.LocationObject): RawGeoPosition {
  // iOS uses negative numbers for "unknown" heading and speed.
  const known = (value: number | null) => (value !== null && value >= 0 ? value : null);
  return {
    coords: {
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: known(coords.accuracy),
      heading: known(coords.heading),
      speed: known(coords.speed),
    },
    timestamp,
  };
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new GeoFailure(3)), timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function locateOnce(options: GeoRequestOptions): Promise<RawGeoPosition> {
  const highAccuracy = options.enableHighAccuracy ?? false;
  const maxAge = options.maximumAge ?? 0;

  if (Platform.OS === 'ios' && !(await Location.hasServicesEnabledAsync())) throw new GeoFailure(2);
  if (!(await ensurePermission())) throw new GeoFailure(1);
  // The service retries once with balanced accuracy; do not show the same dialog twice.
  if (!(await ensureLocationServices(highAccuracy))) throw new GeoFailure(2);

  if (maxAge > 0) {
    const recent = await Location.getLastKnownPositionAsync({
      maxAge,
      ...(highAccuracy ? { requiredAccuracy: REUSABLE_FIX_ACCURACY_METERS } : null),
    }).catch(() => null);
    if (recent) return toRawPosition(recent);
  }

  // Only the search for a fix is timed, never the time the user spends reading a dialog.
  const fix = await withTimeout(
    Location.getCurrentPositionAsync({
      accuracy: highAccuracy ? Location.Accuracy.High : Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }),
    options.timeout ?? 10_000,
  );
  return toRawPosition(fix);
}

interface LiveWatch {
  subscription: Location.LocationSubscription | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

const liveWatches = new Map<number, LiveWatch>();
let nextWatchId = 1;

/**
 * Streams fixes until `clearWatch`. Reports code 1 (permission gone) or 2 (location unavailable, retried
 * by itself). It never reports a timeout: that would end tracking in a tunnel, and the navigation screen
 * already warns about a lost signal from the age of the last fix.
 */
function startWatch(
  onSuccess: (pos: RawGeoPosition) => void,
  onError: (err: RawGeoError) => void,
  options: GeoRequestOptions = {},
): number {
  const id = nextWatchId++;
  const watch: LiveWatch = { subscription: null, retryTimer: null };
  liveWatches.set(id, watch);
  const isLive = () => liveWatches.has(id);

  const retryLater = () => {
    if (!isLive()) return;
    watch.subscription?.remove();
    watch.subscription = null;
    onError({ code: 2 });
    if (isLive()) watch.retryTimer = setTimeout(() => void start(), WATCH_RETRY_MS);
  };

  const start = async () => {
    try {
      const { granted } = await Location.getForegroundPermissionsAsync();
      if (!isLive()) return;
      if (!granted) {
        onError({ code: 1 });
        return;
      }
      if (!(await Location.hasServicesEnabledAsync())) {
        retryLater();
        return;
      }
      const subscription = await Location.watchPositionAsync(
        {
          accuracy: options.enableHighAccuracy ? Location.Accuracy.Highest : Location.Accuracy.Balanced,
          timeInterval: WATCH_INTERVAL_MS,
          distanceInterval: 0,
          mayShowUserSettingsDialog: false,
        },
        (fix) => {
          if (isLive()) onSuccess(toRawPosition(fix));
        },
        retryLater,
      );
      // The user may have left the screen while the OS was starting the stream.
      if (isLive()) watch.subscription = subscription;
      else subscription.remove();
    } catch {
      retryLater();
    }
  };

  void start();
  return id;
}

function clearWatch(id: number): void {
  const watch = liveWatches.get(id);
  if (!watch) return;
  liveWatches.delete(id);
  if (watch.retryTimer !== null) clearTimeout(watch.retryTimer);
  watch.subscription?.remove();
}

const expoLocationProvider: GeolocationProvider = {
  isSupported: () => true,
  isSecureContext: () => true,
  queryPermission,
  getCurrentPosition: (onSuccess, onError, options) => {
    locateOnce(options ?? {}).then(onSuccess, (error: unknown) =>
      onError({ code: error instanceof GeoFailure ? error.code : 2 }),
    );
  },
  watchPosition: startWatch,
  clearWatch,
};

const service = createGeolocationService(expoLocationProvider);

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
    // The user may change the permission there, so the next refusal has to be proven again.
    androidRefusals = Math.min(androidRefusals, 1);
    return true;
  } catch {
    return false;
  }
}

export async function checkLocationPermission(): Promise<LocationPermissionStatus> {
  return service.checkPermissionStatus();
}

/**
 * Native GPS adapter (`expo-location`, foreground only).
 * Requests on-demand location only when user initiates (never background tracking, never fake coords).
 * Every failure comes back as a reason, so the UI can offer manual address search / map pin selection.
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
