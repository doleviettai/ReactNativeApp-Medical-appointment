"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Automated Unit & Integration Tests for Geolocation Service, Permission State Machine,
 * GPS Noise/Stale/Jump Filtering, Watcher Cleanup, Routing Cancellation, and Indoor QR Versioning.
 *
 * NOTE: Mock GeolocationProvider is used strictly inside this automated test suite —
 * never used as a fake location in production app runtime.
 */
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const branch_repository_1 = require("../src/core/data/branch-repository");
const indoor_repository_1 = require("../src/core/data/indoor-repository");
const store_1 = require("../src/core/data/store");
const location_rules_1 = require("../src/core/domain/location-rules");
const HCMC_LAT = 10.776889;
const HCMC_LNG = 106.700806;
function createMockGeoProvider(overrides = {}) {
    let nextWatchId = 1;
    const activeWatches = new Map();
    let clearedCount = 0;
    let getCurrentCalls = [];
    const provider = {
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
            if (activeWatches.delete(id))
                clearedCount++;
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
(0, node_test_1.describe)('Geolocation Service & Permission State Machine', () => {
    (0, node_test_1.it)('classifies precise vs approximate location and maps all permission/error states', async () => {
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
        const svc = (0, location_rules_1.createGeolocationService)(provider);
        const preciseRes = await svc.requestCurrentLocation();
        strict_1.default.equal(preciseRes.status, 'granted');
        if (preciseRes.status === 'granted') {
            strict_1.default.equal(preciseRes.precision, 'precise');
            strict_1.default.equal(preciseRes.isStale, false);
            strict_1.default.equal((0, location_rules_1.mapSuccessToLocationState)(preciseRes.fix, preciseRes.precision), 'located');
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
        const approxRes = await (0, location_rules_1.createGeolocationService)(approxMock.provider).requestCurrentLocation();
        strict_1.default.equal(approxRes.status, 'granted');
        if (approxRes.status === 'granted') {
            strict_1.default.equal(approxRes.precision, 'approximate');
            strict_1.default.equal((0, location_rules_1.classifyPrecision)(350), 'approximate');
            strict_1.default.equal((0, location_rules_1.mapSuccessToLocationState)(approxRes.fix, approxRes.precision), 'granted_approximate');
        }
    });
    (0, node_test_1.it)('handles denied, blocked, unsupported, insecure_context, timeout, unavailable, and invalid coordinates distinctly', async () => {
        // 1. Blocked via Permissions API (never even invokes getCurrentPosition)
        let called = false;
        const blockedSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({
            queryPermission: async () => 'blocked',
            getCurrentPosition: () => {
                called = true;
            },
        }).provider);
        const blockedRes = await blockedSvc.requestCurrentLocation();
        strict_1.default.equal(called, false);
        strict_1.default.equal(blockedRes.status, 'denied');
        strict_1.default.equal('reason' in blockedRes && blockedRes.reason, 'blocked');
        strict_1.default.equal((0, location_rules_1.mapFailureToLocationState)('blocked'), 'blocked');
        // 2. Denied on prompt (code 1)
        const deniedSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({
            getCurrentPosition: (_ok, err) => err({ code: 1 }),
        }).provider);
        const deniedRes = await deniedSvc.requestCurrentLocation();
        strict_1.default.equal(deniedRes.status, 'denied');
        strict_1.default.equal('reason' in deniedRes && deniedRes.reason, 'denied');
        strict_1.default.equal((0, location_rules_1.mapFailureToLocationState)('denied'), 'denied');
        // 3. Unsupported browser
        const unsupportedSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({ isSupported: () => false }).provider);
        const unsupportedRes = await unsupportedSvc.requestCurrentLocation();
        strict_1.default.equal(unsupportedRes.status, 'unavailable');
        strict_1.default.equal('reason' in unsupportedRes && unsupportedRes.reason, 'unsupported');
        // 4. Insecure HTTP context on mobile web
        const insecureSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({ isSecureContext: () => false }).provider);
        const insecureRes = await insecureSvc.requestCurrentLocation();
        strict_1.default.equal(insecureRes.status, 'unavailable');
        strict_1.default.equal('reason' in insecureRes && insecureRes.reason, 'insecure_context');
        // 5. Timeout (code 3) with fallback retry also timing out
        const timeoutSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({
            getCurrentPosition: (_ok, err) => err({ code: 3 }),
        }).provider);
        const timeoutRes = await timeoutSvc.requestCurrentLocation();
        strict_1.default.equal(timeoutRes.status, 'unavailable');
        strict_1.default.equal('reason' in timeoutRes && timeoutRes.reason, 'timeout');
        strict_1.default.equal((0, location_rules_1.mapFailureToLocationState)('timeout'), 'timeout');
        // 6. Position unavailable (code 2)
        const unavailableSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({
            getCurrentPosition: (_ok, err) => err({ code: 2 }),
        }).provider);
        const unavailableRes = await unavailableSvc.requestCurrentLocation();
        strict_1.default.equal(unavailableRes.status, 'unavailable');
        strict_1.default.equal('reason' in unavailableRes && unavailableRes.reason, 'gps_unavailable');
        // 7. Invalid coordinates (Null Island 0,0 / NaN)
        const invalidSvc = (0, location_rules_1.createGeolocationService)(createMockGeoProvider({
            getCurrentPosition: (ok) => ok({ coords: { latitude: 0, longitude: 0, accuracy: 10 }, timestamp: Date.now() }),
        }).provider);
        const invalidRes = await invalidSvc.requestCurrentLocation();
        strict_1.default.equal(invalidRes.status, 'unavailable');
        strict_1.default.equal('reason' in invalidRes && invalidRes.reason, 'invalid_coordinates');
    });
    (0, node_test_1.it)('automatically falls back once from high-accuracy to balanced accuracy when high-accuracy times out', async () => {
        const attempts = [];
        const mock = createMockGeoProvider({
            getCurrentPosition: (ok, err, opts) => {
                attempts.push(Boolean(opts?.enableHighAccuracy));
                if (opts?.enableHighAccuracy) {
                    err({ code: 3, message: 'High accuracy timeout indoors' });
                }
                else {
                    ok({
                        coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 45 },
                        timestamp: Date.now(),
                    });
                }
            },
        });
        const res = await (0, location_rules_1.createGeolocationService)(mock.provider).requestCurrentLocation();
        strict_1.default.equal(attempts.length, 2);
        strict_1.default.equal(attempts[0], true);
        strict_1.default.equal(attempts[1], false);
        strict_1.default.equal(res.status, 'granted');
        if (res.status === 'granted') {
            strict_1.default.equal(res.usedFallbackAccuracy, true);
            strict_1.default.equal(res.fix.accuracyMeters, 45);
        }
    });
});
(0, node_test_1.describe)('GPS Noise Filter, Stale Data, Watcher Cleanup & Platform Detection', () => {
    (0, node_test_1.it)('filters invalid coords, stale fixes, out-of-order fixes, teleport jumps, and stationary spam', () => {
        const filter = new location_rules_1.GpsFixFilter();
        const baseMs = 1_700_000_000_000;
        // 1. Rejects stale fix (>15s old in live nav)
        const stale = filter.evaluate({ coords: { latitude: HCMC_LAT, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: null, timestampMs: baseMs - 20_000 }, { nowMs: baseMs, isLiveNavigation: true });
        strict_1.default.equal(stale.accepted, false);
        strict_1.default.equal('reason' in stale && stale.reason, 'stale');
        // 2. Accepts valid fresh fix
        const first = filter.evaluate({ coords: { latitude: HCMC_LAT, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: baseMs }, { nowMs: baseMs, isLiveNavigation: true });
        strict_1.default.equal(first.accepted, true);
        // 3. Rejects out-of-order timestamp
        const outOfOrder = filter.evaluate({ coords: { latitude: HCMC_LAT + 0.0001, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 5, timestampMs: baseMs - 1_000 }, { nowMs: baseMs + 1_000, isLiveNavigation: true });
        strict_1.default.equal(outOfOrder.accepted, false);
        strict_1.default.equal('reason' in outOfOrder && outOfOrder.reason, 'out_of_order');
        // 4. Rejects impossible teleport jump (1.5km in 1s with poor accuracy)
        const jump = filter.evaluate({ coords: { latitude: HCMC_LAT + 0.015, longitude: HCMC_LNG }, accuracyMeters: 90, heading: null, speedMps: null, timestampMs: baseMs + 1_000 }, { nowMs: baseMs + 1_000, isLiveNavigation: true });
        strict_1.default.equal(jump.accepted, false);
        strict_1.default.equal('reason' in jump && jump.reason, 'teleport_jump');
        // 5. Throttles stationary spam (<5m within 1500ms)
        const spam = filter.evaluate({ coords: { latitude: HCMC_LAT + 0.00001, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 0, timestampMs: baseMs + 500 }, { nowMs: baseMs + 500, isLiveNavigation: true });
        strict_1.default.equal(spam.accepted, false);
        strict_1.default.equal('reason' in spam && spam.reason, 'throttled');
        // 6. Accepts real movement (>5m)
        const moved = filter.evaluate({ coords: { latitude: HCMC_LAT + 0.0002, longitude: HCMC_LNG }, accuracyMeters: 12, heading: null, speedMps: 8, timestampMs: baseMs + 2_000 }, { nowMs: baseMs + 2_000, isLiveNavigation: true });
        strict_1.default.equal(moved.accepted, true);
    });
    (0, node_test_1.it)('cleans up watcher on stop, on mid-session permission revocation, and after bounded consecutive timeouts', () => {
        const now = 1_700_000_000_000;
        const mock = createMockGeoProvider({ now: () => now });
        const svc = (0, location_rules_1.createGeolocationService)(mock.provider);
        const receivedFixes = [];
        const receivedErrors = [];
        // Test 1: explicit stop() clears watch and ignores late callbacks
        const stop1 = svc.watchLocation((fix) => receivedFixes.push(fix.coords.latitude), (err) => receivedErrors.push(err));
        strict_1.default.equal(svc.getActiveWatchCount(), 1);
        const watcher1 = mock.activeWatches.get(1);
        watcher1.onSuccess({ coords: { latitude: HCMC_LAT, longitude: HCMC_LNG, accuracy: 10 }, timestamp: now });
        strict_1.default.equal(receivedFixes.length, 1);
        stop1();
        strict_1.default.equal(svc.getActiveWatchCount(), 0);
        strict_1.default.equal(mock.getClearedCount(), 1);
        // Late callback after stop must be ignored
        watcher1.onSuccess({ coords: { latitude: HCMC_LAT + 0.001, longitude: HCMC_LNG, accuracy: 10 }, timestamp: now + 3_000 });
        strict_1.default.equal(receivedFixes.length, 1);
        // Test 2: permission revoked mid-session (code 1) stops watcher immediately
        svc.watchLocation(() => { }, (err) => receivedErrors.push(err));
        strict_1.default.equal(svc.getActiveWatchCount(), 1);
        mock.activeWatches.get(2).onError({ code: 1 });
        strict_1.default.equal(svc.getActiveWatchCount(), 0);
        strict_1.default.equal(receivedErrors.at(-1), 'blocked');
        // Test 3: bounded consecutive timeouts stop watcher (no infinite retry)
        svc.watchLocation(() => { }, (err) => receivedErrors.push(err), { maxConsecutiveTimeouts: 2 });
        strict_1.default.equal(svc.getActiveWatchCount(), 1);
        const watcher3 = mock.activeWatches.get(3);
        watcher3.onError({ code: 3 });
        strict_1.default.equal(svc.getActiveWatchCount(), 1);
        watcher3.onError({ code: 3 });
        strict_1.default.equal(svc.getActiveWatchCount(), 0);
    });
    (0, node_test_1.it)('detects mobile and desktop web environments for accurate permission recovery instructions', () => {
        strict_1.default.equal((0, location_rules_1.detectWebPlatformEnvironment)('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'), 'ios_safari');
        strict_1.default.equal((0, location_rules_1.detectWebPlatformEnvironment)('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'), 'android_chrome');
        strict_1.default.equal((0, location_rules_1.detectWebPlatformEnvironment)('Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36'), 'android_samsung');
        strict_1.default.equal((0, location_rules_1.detectWebPlatformEnvironment)('Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0'), 'android_firefox');
        strict_1.default.equal((0, location_rules_1.detectWebPlatformEnvironment)('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36'), 'desktop_web');
    });
});
(0, node_test_1.describe)('Routing Cancellation, Geocoding Timeout, and Indoor QR Version Expiry', () => {
    (0, node_test_1.beforeEach)(() => {
        (0, store_1.resetDb)(new Date('2026-12-26T08:00:00+07:00'));
    });
    (0, node_test_1.it)('cancels in-flight routing & geocoding requests cleanly via AbortSignal and reports TIMEOUT', async () => {
        const controller = new AbortController();
        controller.abort();
        const abortedRoute = await (0, branch_repository_1.fetchNavigationRoute)({ latitude: HCMC_LAT, longitude: HCMC_LNG }, { latitude: 10.785, longitude: 106.695 }, {
            signal: controller.signal,
            fetchImpl: (async (_url, init) => {
                if (init?.signal?.aborted)
                    throw new Error('AbortError');
                throw new Error('Should not reach');
            }),
        });
        strict_1.default.equal(abortedRoute.ok, false);
        strict_1.default.equal('errorCode' in abortedRoute && abortedRoute.errorCode, 'ABORTED');
        const timedOutGeocode = await (0, branch_repository_1.searchAddresses)('Chợ Bến Thành', {
            timeoutMs: 25,
            fetchImpl: ((_url, init) => new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new Error('TimeoutAbort')));
            })),
        });
        strict_1.default.equal(timedOutGeocode.ok, false);
        strict_1.default.equal('errorCode' in timedOutGeocode && timedOutGeocode.errorCode, 'TIMEOUT');
    });
    (0, node_test_1.it)('detects QR_OUTDATED_VERSION when a patient scans a QR from an archived map version', async () => {
        // Create a new draft v2 for branch b1, add a new QR, and remove old QR before publishing
        const draft = await (0, indoor_repository_1.adminCreateDraftMap)('u-admin', 'b1', { title: 'Bản đồ v2 mới' });
        const oldQr = draft.qrLocations[0];
        strict_1.default.ok(oldQr);
        const entranceNode = draft.nodes.find((n) => n.node_type === 'entrance') ?? draft.nodes[0];
        strict_1.default.ok(entranceNode);
        // Save draft without the old QR id (simulate QR replaced in v2)
        await (0, indoor_repository_1.adminSaveDraftContents)('u-admin', draft.version.id, {
            objects: draft.objects,
            nodes: draft.nodes,
            edges: draft.edges,
            qrLocations: draft.qrLocations.filter((q) => q.id !== oldQr.id),
        });
        const newQr = await (0, indoor_repository_1.adminCreateQrLocation)('u-admin', {
            map_version_id: draft.version.id,
            node_id: entranceNode.id,
            label: 'QR Sảnh Chính v2 mới',
        });
        const pub = await (0, indoor_repository_1.adminPublishMapVersion)('u-admin', draft.version.id);
        strict_1.default.equal(pub.published, true);
        // Scanning the old v1 QR must explicitly report QR_OUTDATED_VERSION
        const oldRes = await (0, indoor_repository_1.resolveIndoorQrCode)(oldQr.qr_code, 'b1');
        strict_1.default.equal(oldRes.ok, false);
        strict_1.default.equal('errorCode' in oldRes && oldRes.errorCode, 'QR_OUTDATED_VERSION');
        // Scanning the new v2 QR succeeds
        const newRes = await (0, indoor_repository_1.resolveIndoorQrCode)(newQr.qr_code, 'b1');
        strict_1.default.equal(newRes.ok, true);
    });
});
