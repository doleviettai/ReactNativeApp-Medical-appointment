/**
 * Automated Unit & Integration Tests for Geolocation Service, Permission State Machine,
 * GPS Noise/Stale/Jump Filtering, Watcher Cleanup, Routing Cancellation, and Indoor QR Versioning.
 *
 * NOTE: Mock GeolocationProvider is used strictly inside this automated test suite —
 * never used as a fake location in production app runtime.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { fetchNavigationRoute, searchAddresses } from '../src/core/data/branch-repository';
import {
  adminCreateDraftMap,
  adminCreateQrLocation,
  adminPublishMapVersion,
  adminSaveDraftContents,
  resolveIndoorQrCode,
} from '../src/core/data/indoor-repository';
import { resetDb } from '../src/core/data/store';
import {
  classifyPrecision,
  createGeolocationService,
  detectWebPlatformEnvironment,
  GpsFixFilter,
  mapFailureToLocationState,
  mapSuccessToLocationState,
  type GeolocationProvider,
  type LocationPermissionStatus,
  type RawGeoError,
  type RawGeoPosition,
} from '../src/core/domain/location-rules';

const HCMC_LAT = 10.776889;
const HCMC_LNG = 106.700806;

function createMockGeoProvider(overrides: Partial<GeolocationProvider> = {}) {
  let nextWatchId = 1;
  const activeWatches = new Map<
    number,
    { onSuccess: (pos: RawGeoPosition) => void; onError: (err: RawGeoError) => void }
  >();
  let clearedCount = 0;
  let getCurrentCalls: { enableHighAccuracy?: boolean }[] = [];

  const provider: GeolocationProvider = {
    isSupported: () => true,
    isSecureContext: () => true,
    queryPermission: async () => 'prompt',
    getCurrentPosition: (onSuccess, _onError, opts) => {
      getCurrentCalls.push({ enableHighAccuracy: opts?.enableHighAccuracy });
      onSuccess({
        coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 12 },
        timestamp: Date.now(),
      });
    },
    watchPosition: (onSuccess, onError) => {
      const id = nextWatchId++;
      activeWatches.set(id, { onSuccess, onError });
      return id;
    },
    clearWatch: (id) => {
      if (activeWatches.delete(id)) clearedCount++;
    },
    ...overrides,
  };

  return {
    provider,
    activeWatches,
    getClearedCount: () => clearedCount,
    getCurrentCalls: () => getCurrentCalls,
  };
}

describe('Geolocation Service & Permission State Machine', () => {
  it('classifies precise vs approximate location and maps all permission/error states', async () => {
    const now = 1_700_000_000_000;
    const { provider } = createMockGeoProvider({
      now: () => now,
      getCurrentPosition: (onSuccess) => {
        onSuccess({
          coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 18 },
          timestamp: now - 1000,
        });
      },
    });
    const svc = createGeolocationService(provider);
    const preciseRes = await svc.requestCurrentLocation();
    assert.equal(preciseRes.status, 'granted');
    if (preciseRes.status === 'granted') {
      assert.equal(preciseRes.precision, 'precise');
      assert.equal(preciseRes.isStale, false);
      assert.equal(mapSuccessToLocationState(preciseRes.fix, preciseRes.precision), 'located');
    }

    // Approximate location (>100m accuracy, e.g. iOS/Android Approximate Location)
    const approxMock = createMockGeoProvider({
      now: () => now,
      getCurrentPosition: (onSuccess) => {
        onSuccess({
          coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 350 },
          timestamp: now - 500,
        });
      },
    });
    const approxRes = await createGeolocationService(approxMock.provider).requestCurrentLocation();
    assert.equal(approxRes.status, 'granted');
    if (approxRes.status === 'granted') {
      assert.equal(approxRes.precision, 'approximate');
      assert.equal(classifyPrecision(350), 'approximate');
      assert.equal(mapSuccessToLocationState(approxRes.fix, approxRes.precision), 'granted_approximate');
    }
  });

  it('handles denied, blocked, unsupported, insecure_context, timeout, unavailable, and invalid coordinates distinctly', async () => {
    // 1. Blocked via Permissions API (never even invokes getCurrentPosition)
    let called = false;
    const blockedSvc = createGeolocationService(
      createMockGeoProvider({
        queryPermission: async (): Promise<LocationPermissionStatus> => 'blocked',
        getCurrentPosition: () => {
          called = true;
        },
      }).provider,
    );
    const blockedRes = await blockedSvc.requestCurrentLocation();
    assert.equal(called, false);
    assert.equal(blockedRes.status, 'denied');
    assert.equal('reason' in blockedRes && blockedRes.reason, 'blocked');
    assert.equal(mapFailureToLocationState('blocked'), 'blocked');

    // 2. Denied on prompt (code 1)
    const deniedSvc = createGeolocationService(
      createMockGeoProvider({
        getCurrentPosition: (_ok, err) => err({ code: 1 }),
      }).provider,
    );
    const deniedRes = await deniedSvc.requestCurrentLocation();
    assert.equal(deniedRes.status, 'denied');
    assert.equal('reason' in deniedRes && deniedRes.reason, 'denied');
    assert.equal(mapFailureToLocationState('denied'), 'denied');

    // 3. Unsupported browser
    const unsupportedSvc = createGeolocationService(
      createMockGeoProvider({ isSupported: () => false }).provider,
    );
    const unsupportedRes = await unsupportedSvc.requestCurrentLocation();
    assert.equal(unsupportedRes.status, 'unavailable');
    assert.equal('reason' in unsupportedRes && unsupportedRes.reason, 'unsupported');

    // 4. Insecure HTTP context on mobile web
    const insecureSvc = createGeolocationService(
      createMockGeoProvider({ isSecureContext: () => false }).provider,
    );
    const insecureRes = await insecureSvc.requestCurrentLocation();
    assert.equal(insecureRes.status, 'unavailable');
    assert.equal('reason' in insecureRes && insecureRes.reason, 'insecure_context');

    // 5. Timeout (code 3) with fallback retry also timing out
    const timeoutSvc = createGeolocationService(
      createMockGeoProvider({
        getCurrentPosition: (_ok, err) => err({ code: 3 }),
      }).provider,
    );
    const timeoutRes = await timeoutSvc.requestCurrentLocation();
    assert.equal(timeoutRes.status, 'unavailable');
    assert.equal('reason' in timeoutRes && timeoutRes.reason, 'timeout');
    assert.equal(mapFailureToLocationState('timeout'), 'timeout');

    // 6. Position unavailable (code 2)
    const unavailableSvc = createGeolocationService(
      createMockGeoProvider({
        getCurrentPosition: (_ok, err) => err({ code: 2 }),
      }).provider,
    );
    const unavailableRes = await unavailableSvc.requestCurrentLocation();
    assert.equal(unavailableRes.status, 'unavailable');
    assert.equal('reason' in unavailableRes && unavailableRes.reason, 'gps_unavailable');

    // 7. Invalid coordinates (Null Island 0,0 / NaN)
    const invalidSvc = createGeolocationService(
      createMockGeoProvider({
        getCurrentPosition: (ok) => ok({ coords: { latitude: 0, longitude: 0, accuracy: 10 }, timestamp: Date.now() }),
      }).provider,
    );
    const invalidRes = await invalidSvc.requestCurrentLocation();
    assert.equal(invalidRes.status, 'unavailable');
    assert.equal('reason' in invalidRes && invalidRes.reason, 'invalid_coordinates');
  });

  it('automatically falls back once from high-accuracy to balanced accuracy when high-accuracy times out', async () => {
    const attempts: boolean[] = [];
    const mock = createMockGeoProvider({
      getCurrentPosition: (ok, err, opts) => {
        attempts.push(Boolean(opts?.enableHighAccuracy));
        if (opts?.enableHighAccuracy) {
          err({ code: 3, message: 'High accuracy timeout indoors' });
        } else {
          ok({
            coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 45 },
            timestamp: Date.now(),
          });
        }
      },
    });
    const res = await createGeolocationService(mock.provider).requestCurrentLocation();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0], true);
    assert.equal(attempts[1], false);
    assert.equal(res.status, 'granted');
    if (res.status === 'granted') {
      assert.equal(res.usedFallbackAccuracy, true);
      assert.equal(res.fix.accuracyMeters, 45);
    }
  });
});

describe('GPS Noise Filter, Stale Data, Watcher Cleanup & Platform Detection', () => {
  it('filters invalid coords, stale fixes, out-of-order fixes, teleport jumps, and stationary spam', () => {
    const filter = new GpsFixFilter();
    const baseMs = 1_700_000_000_000;

    // 1. Rejects stale fix (>15s old in live nav)
    const stale = filter.evaluate(
      { coords: { latitude: HCMC_LAT, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: null, timestampMs: baseMs - 20_000 },
      { nowMs: baseMs, isLiveNavigation: true },
    );
    assert.equal(stale.accepted, false);
    assert.equal('reason' in stale && stale.reason, 'stale');

    // 2. Accepts valid fresh fix
    const first = filter.evaluate(
      { coords: { latitude: HCMC_LAT, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: baseMs },
      { nowMs: baseMs, isLiveNavigation: true },
    );
    assert.equal(first.accepted, true);

    // 3. Rejects out-of-order timestamp
    const outOfOrder = filter.evaluate(
      { coords: { latitude: HCMC_LAT + 0.0001, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: baseMs - 1_000 },
      { nowMs: baseMs + 1_000, isLiveNavigation: true },
    );
    assert.equal(outOfOrder.accepted, false);
    assert.equal('reason' in outOfOrder && outOfOrder.reason, 'out_of_order');

    // 4. Rejects impossible teleport jump (1.5km in 1s with poor accuracy)
    const jump = filter.evaluate(
      { coords: { latitude: HCMC_LAT + 0.015, longitude: HCMC_LNG }, accuracyMeters: 90, heading: null, speedMps: null, timestampMs: baseMs + 1_000 },
      { nowMs: baseMs + 1_000, isLiveNavigation: true },
    );
    assert.equal(jump.accepted, false);
    assert.equal('reason' in jump && jump.reason, 'teleport_jump');

    // 5. Throttles stationary spam (<5m within 1500ms)
    const spam = filter.evaluate(
      { coords: { latitude: HCMC_LAT + 0.00001, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 0, timestampMs: baseMs + 500 },
      { nowMs: baseMs + 500, isLiveNavigation: true },
    );
    assert.equal(spam.accepted, false);
    assert.equal('reason' in spam && spam.reason, 'throttled');

    // 6. Accepts real movement (>5m)
    const moved = filter.evaluate(
      { coords: { latitude: HCMC_LAT + 0.0002, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 8, timestampMs: baseMs + 2_000 },
      { nowMs: baseMs + 2_000, isLiveNavigation: true },
    );
    assert.equal(moved.accepted, true);
  });

  it('cleans up watcher on stop, on mid-session permission revocation, and after bounded consecutive timeouts', () => {
    const now = 1_700_000_000_000;
    const mock = createMockGeoProvider({ now: () => now });
    const svc = createGeolocationService(mock.provider);

    const receivedFixes: number[] = [];
    const receivedErrors: string[] = [];

    // Test 1: explicit stop() clears watch and ignores late callbacks
    const stop1 = svc.watchLocation(
      (fix) => receivedFixes.push(fix.coords.latitude),
      (err) => receivedErrors.push(err),
    );
    assert.equal(svc.getActiveWatchCount(), 1);
    const watcher1 = mock.activeWatches.get(1)!;
    watcher1.onSuccess({ coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 10 }, timestamp: now });
    assert.equal(receivedFixes.length, 1);

    stop1();
    assert.equal(svc.getActiveWatchCount(), 0);
    assert.equal(mock.getClearedCount(), 1);
    // Late callback after stop must be ignored
    watcher1.onSuccess({ coords: { latitude: HCMC_LAT + 0.001, longitude: HCMC_LNG, accuracy: 10 }, timestamp: now + 3_000 });
    assert.equal(receivedFixes.length, 1);

    // Test 2: permission revoked mid-session (code 1) stops watcher immediately
    svc.watchLocation(
      () => {},
      (err) => receivedErrors.push(err),
    );
    assert.equal(svc.getActiveWatchCount(), 1);
    mock.activeWatches.get(2)!.onError({ code: 1 });
    assert.equal(svc.getActiveWatchCount(), 0);
    assert.equal(receivedErrors.at(-1), 'blocked');

    // Test 3: bounded consecutive timeouts stop watcher (no infinite retry)
    svc.watchLocation(
      () => {},
      (err) => receivedErrors.push(err),
      { maxConsecutiveTimeouts: 2 },
    );
    assert.equal(svc.getActiveWatchCount(), 1);
    const watcher3 = mock.activeWatches.get(3)!;
    watcher3.onError({ code: 3 });
    assert.equal(svc.getActiveWatchCount(), 1);
    watcher3.onError({ code: 3 });
    assert.equal(svc.getActiveWatchCount(), 0);
  });

  it('detects mobile and desktop web environments for accurate permission recovery instructions', () => {
    assert.equal(
      detectWebPlatformEnvironment('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'),
      'ios_safari',
    );
    assert.equal(
      detectWebPlatformEnvironment('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'),
      'android_chrome',
    );
    assert.equal(
      detectWebPlatformEnvironment('Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36'),
      'android_samsung',
    );
    assert.equal(
      detectWebPlatformEnvironment('Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0'),
      'android_firefox',
    );
    assert.equal(
      detectWebPlatformEnvironment('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36'),
      'desktop_web',
    );
  });
});

describe('Routing Cancellation, Geocoding Timeout, and Indoor QR Version Expiry', () => {
  beforeEach(() => {
    resetDb(new Date('2026-12-26T08:00:00+07:00'));
  });

  it('cancels in-flight routing & geocoding requests cleanly via AbortSignal and reports TIMEOUT', async () => {
    const controller = new AbortController();
    controller.abort();

    const abortedRoute = await fetchNavigationRoute(
      { latitude: HCMC_LAT, longitude: HCMC_LNG },
      { latitude: 10.785, longitude: 106.695 },
      {
        signal: controller.signal,
        fetchImpl: (async (_url: unknown, init?: RequestInit) => {
          if (init?.signal?.aborted) throw new Error('AbortError');
          throw new Error('Should not reach');
        }) as unknown as typeof fetch,
      },
    );
    assert.equal(abortedRoute.ok, false);
    assert.equal('errorCode' in abortedRoute && abortedRoute.errorCode, 'ABORTED');

    const timedOutGeocode = await searchAddresses('Chợ Bến Thành', {
      timeoutMs: 25,
      fetchImpl: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('TimeoutAbort')));
        })) as unknown as typeof fetch,
    });
    assert.equal(timedOutGeocode.ok, false);
    assert.equal('errorCode' in timedOutGeocode && timedOutGeocode.errorCode, 'TIMEOUT');
  });

  it('detects QR_OUTDATED_VERSION when a patient scans a QR from an archived map version', async () => {
    // Create a new draft v2 for branch b1, add a new QR, and remove old QR before publishing
    const draft = await adminCreateDraftMap('u-admin', 'b1', { title: 'Bản đồ v2 mới' });
    const oldQr = draft.qrLocations[0];
    assert.ok(oldQr);
    const entranceNode = draft.nodes.find((n) => n.node_type === 'entrance') ?? draft.nodes[0];
    assert.ok(entranceNode);

    // Save draft without the old QR id (simulate QR replaced in v2)
    await adminSaveDraftContents('u-admin', draft.version.id, {
      objects: draft.objects,
      nodes: draft.nodes,
      edges: draft.edges,
      qrLocations: draft.qrLocations.filter((q) => q.id !== oldQr.id),
    });
    const newQr = await adminCreateQrLocation('u-admin', {
      map_version_id: draft.version.id,
      node_id: entranceNode.id,
      label: 'QR Sảnh Chính v2 mới',
    });

    const pub = await adminPublishMapVersion('u-admin', draft.version.id);
    assert.equal(pub.published, true);

    // Scanning the old v1 QR must explicitly report QR_OUTDATED_VERSION
    const oldRes = await resolveIndoorQrCode(oldQr.qr_code, 'b1');
    assert.equal(oldRes.ok, false);
    assert.equal('errorCode' in oldRes && oldRes.errorCode, 'QR_OUTDATED_VERSION');

    // Scanning the new v2 QR succeeds
    const newRes = await resolveIndoorQrCode(newQr.qr_code, 'b1');
    assert.equal(newRes.ok, true);
  });
});
