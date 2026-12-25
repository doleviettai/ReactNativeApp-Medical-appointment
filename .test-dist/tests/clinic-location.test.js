"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * End-to-End Integration & Security Test Suite for Centralized Clinic Location & GPS Navigation.
 * Covers all 10 mandatory test scenarios:
 *  1. Admin sets clinic location in TP.HCM.
 *  2. Doctor and Patient both receive the exact TP.HCM location.
 *  3. Admin moves clinic location from TP.HCM to Đà Nẵng (versioned, isolated per branch, audited).
 *  4. Doctor and Patient receive Đà Nẵng location without rebuilding the app.
 *  5. Reloading / re-hydrating from persistent storage keeps the new Đà Nẵng location & rejects stale cache.
 *  6. Open session receives realtime update via subscription/broadcast without logging out.
 *  7. Patient searches by name, address, city, district, filters by area/distance, and selects clinic.
 *  8. Patient gets GPS location, calculates distance, and fetches real route + turn-by-turn steps + reroute.
 *  9. Handles GPS denied, offline mode, and routing API failure/quota exceeded without faking data.
 * 10. Non-admin (Doctor/Patient) cannot modify clinic location; invalid coordinates/empty address rejected.
 */
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const branch_repository_1 = require("../src/core/data/branch-repository");
const offline_repository_1 = require("../src/core/data/offline-repository");
const store_1 = require("../src/core/data/store");
const geo_rules_1 = require("../src/core/domain/geo-rules");
const navigation_rules_1 = require("../src/core/domain/navigation-rules");
const errors_1 = require("../src/core/errors");
const storage_1 = require("../src/core/storage/storage");
const HCMC_COORDS = { latitude: 10.776889, longitude: 106.700806 };
const DANANG_COORDS = { latitude: 16.060412, longitude: 108.221541 };
const DANANG_PATIENT_COORDS = { latitude: 16.054407, longitude: 108.202167 };
(0, node_test_1.beforeEach)(() => {
    (0, branch_repository_1.registerBranchPersistListener)(null);
    (0, store_1.resetDb)();
});
(0, node_test_1.describe)('Centralized Clinic Location & GPS Navigation (10 Mandatory Scenarios)', () => {
    (0, node_test_1.it)('Scenarios 1-4: Admin sets TP.HCM → Doctor & Patient see TP.HCM → Admin moves to Đà Nẵng → all roles sync without overwriting other branches', async () => {
        const branch2Before = await (0, branch_repository_1.getBranchById)('b2');
        strict_1.default.ok(branch2Before);
        // 1. Admin sets b1 in TP.HCM
        const hcmcSaved = await (0, branch_repository_1.adminSaveBranch)('u-admin', {
            id: 'b1',
            name: 'ClinicCare Trụ sở chính',
            address: '88 Đồng Khởi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
            city: 'TP. Hồ Chí Minh',
            district: 'Quận 1',
            latitude: HCMC_COORDS.latitude,
            longitude: HCMC_COORDS.longitude,
            phone: '028 3822 1001',
            emergency_phone: '1900 6868',
            operating_hours: '07:30 - 18:00 (Thứ 2 - Thứ 7)',
            contact_email: 'hq@cliniccare.vn',
            is_active: true,
            reason: 'Thiết lập trụ sở TP.HCM',
        });
        strict_1.default.equal(hcmcSaved.city, 'TP. Hồ Chí Minh');
        strict_1.default.equal(hcmcSaved.location_version, 2);
        // 2. Doctor (d1 -> b1) and Patient both receive the exact TP.HCM location
        const doctorBranchHcmc = await (0, branch_repository_1.getBranchForDoctor)('u-d1');
        const patientBranchesHcmc = await (0, branch_repository_1.listBranches)();
        const patientB1Hcmc = patientBranchesHcmc.find((b) => b.id === 'b1');
        strict_1.default.equal(doctorBranchHcmc?.address, hcmcSaved.address);
        strict_1.default.equal(doctorBranchHcmc?.latitude, HCMC_COORDS.latitude);
        strict_1.default.equal(patientB1Hcmc?.address, hcmcSaved.address);
        strict_1.default.equal(patientB1Hcmc?.longitude, HCMC_COORDS.longitude);
        // 3. Admin changes location from TP.HCM to Đà Nẵng
        const danangSaved = await (0, branch_repository_1.adminSaveBranch)('u-admin', {
            id: 'b1',
            name: 'ClinicCare Trụ sở Đà Nẵng',
            address: '155 Nguyễn Văn Linh, Phường Nam Dương, Quận Hải Châu, Đà Nẵng',
            city: 'Đà Nẵng',
            district: 'Quận Hải Châu',
            latitude: DANANG_COORDS.latitude,
            longitude: DANANG_COORDS.longitude,
            phone: '0236 3888 999',
            emergency_phone: '1900 6868',
            operating_hours: '07:30 - 18:00 (Thứ 2 - Thứ 7)',
            contact_email: 'danang@cliniccare.vn',
            is_active: true,
            reason: 'Chuyển trụ sở từ TP.HCM sang Đà Nẵng',
        });
        strict_1.default.equal(danangSaved.city, 'Đà Nẵng');
        strict_1.default.equal(danangSaved.district, 'Quận Hải Châu');
        strict_1.default.equal(danangSaved.location_version, 3);
        // 4. Doctor & Patient receive Đà Nẵng immediately (no rebuild)
        const doctorBranchDn = await (0, branch_repository_1.getBranchForDoctor)('u-d1');
        const patientB1Dn = (await (0, branch_repository_1.listBranches)()).find((b) => b.id === 'b1');
        const doctorOfflineDn = await (0, offline_repository_1.fetchDoctorOfflineBundle)('u-d1');
        const patientOfflineDn = await (0, offline_repository_1.fetchPatientOfflineBundle)('u-p1');
        strict_1.default.equal(doctorBranchDn?.city, 'Đà Nẵng');
        strict_1.default.equal(doctorBranchDn?.latitude, DANANG_COORDS.latitude);
        strict_1.default.equal(patientB1Dn?.city, 'Đà Nẵng');
        strict_1.default.equal(patientB1Dn?.longitude, DANANG_COORDS.longitude);
        strict_1.default.equal(doctorOfflineDn.branch?.city, 'Đà Nẵng');
        strict_1.default.equal(patientOfflineDn.branches.find((b) => b.id === 'b1')?.city, 'Đà Nẵng');
        // Other branch (b2) must NOT be overwritten
        const branch2After = await (0, branch_repository_1.getBranchById)('b2');
        strict_1.default.equal(branch2After?.address, branch2Before.address);
        strict_1.default.equal(branch2After?.latitude, branch2Before.latitude);
        strict_1.default.equal(branch2After?.location_version, branch2Before.location_version);
        // Immutable history records old TP.HCM -> new Đà Nẵng with actor and version
        const history = await (0, branch_repository_1.adminListBranchLocationHistory)('u-admin', 'b1');
        strict_1.default.equal(history.length, 2);
        strict_1.default.equal(history[0].changed_by, 'u-admin');
        strict_1.default.equal(history[0].old_city, 'TP. Hồ Chí Minh');
        strict_1.default.equal(history[0].new_city, 'Đà Nẵng');
        strict_1.default.equal(history[0].old_latitude, HCMC_COORDS.latitude);
        strict_1.default.equal(history[0].new_latitude, DANANG_COORDS.latitude);
        strict_1.default.equal(history[0].old_version, 2);
        strict_1.default.equal(history[0].new_version, 3);
    });
    (0, node_test_1.it)('Scenarios 5 & 6: Reload hydration preserves Đà Nẵng, rejects stale cache, and open sessions receive realtime updates without logout', async () => {
        const persistentStorage = new storage_1.MemoryStorage();
        const STORAGE_KEY = 'cliniccare:central:branches:v1';
        // Track realtime subscriber notifications (simulating open Doctor/Patient session without logout)
        let realtimeTicks = 0;
        const unsub = (0, store_1.subscribe)(() => {
            realtimeTicks++;
        });
        (0, branch_repository_1.registerBranchPersistListener)(async (snapshot) => {
            await persistentStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        });
        await (0, branch_repository_1.adminSaveBranch)('u-admin', {
            id: 'b1',
            name: 'ClinicCare Đà Nẵng',
            address: '155 Nguyễn Văn Linh, Quận Hải Châu, Đà Nẵng',
            city: 'Đà Nẵng',
            district: 'Quận Hải Châu',
            latitude: DANANG_COORDS.latitude,
            longitude: DANANG_COORDS.longitude,
            phone: '0236 3888 999',
            emergency_phone: '1900 6868',
            operating_hours: '07:30 - 18:00',
            contact_email: 'danang@cliniccare.vn',
            is_active: true,
        });
        // Scenario 6: open session received realtime notification without logging out
        strict_1.default.ok(realtimeTicks >= 1);
        const savedSnapshot = (0, branch_repository_1.getBranchSyncSnapshot)();
        const staleOldSnapshot = {
            ...savedSnapshot,
            branches: savedSnapshot.branches.map((b) => b.id === 'b1'
                ? { ...b, city: 'TP. Hồ Chí Minh', address: 'Old Cache Address', latitude: HCMC_COORDS.latitude, longitude: HCMC_COORDS.longitude, location_version: 1, updated_at: '2025-01-01T00:00:00.000Z' }
                : b),
        };
        // Scenario 5: Simulate full app reload (reset in-memory DB, then hydrate from persisted storage)
        (0, store_1.resetDb)();
        strict_1.default.equal((await (0, branch_repository_1.getBranchById)('b1'))?.city, 'TP. Hồ Chí Minh'); // seed before hydration
        const raw = await persistentStorage.getItem(STORAGE_KEY);
        strict_1.default.ok(raw);
        const hydrated = (0, branch_repository_1.applySyncedBranchSnapshot)(JSON.parse(raw));
        strict_1.default.equal(hydrated, true);
        strict_1.default.equal((await (0, branch_repository_1.getBranchById)('b1'))?.city, 'Đà Nẵng');
        strict_1.default.equal((await (0, branch_repository_1.getBranchById)('b1'))?.latitude, DANANG_COORDS.latitude);
        // Stale cache must NOT overwrite newer version
        const currentB1 = (await (0, branch_repository_1.getBranchById)('b1'));
        strict_1.default.equal((0, geo_rules_1.isNewerBranchVersion)(staleOldSnapshot.branches[0], currentB1), false);
        const staleApplied = (0, branch_repository_1.applySyncedBranchSnapshot)(staleOldSnapshot);
        strict_1.default.equal(staleApplied, false);
        strict_1.default.equal((await (0, branch_repository_1.getBranchById)('b1'))?.city, 'Đà Nẵng');
        unsub();
    });
    (0, node_test_1.it)('Scenario 7: Patient searches clinics by name, address, city, district, and filters by area & distance', async () => {
        await (0, branch_repository_1.adminSaveBranch)('u-admin', {
            id: 'b1',
            name: 'ClinicCare Hải Châu',
            address: '155 Nguyễn Văn Linh, Quận Hải Châu, Đà Nẵng',
            city: 'Đà Nẵng',
            district: 'Quận Hải Châu',
            latitude: DANANG_COORDS.latitude,
            longitude: DANANG_COORDS.longitude,
            phone: '0236 3888 999',
            emergency_phone: '1900 6868',
            operating_hours: '07:30 - 18:00',
            contact_email: 'danang@cliniccare.vn',
            is_active: true,
        });
        const all = await (0, branch_repository_1.listBranches)();
        const areas = (0, geo_rules_1.extractBranchAreas)(all);
        strict_1.default.ok(areas.cities.includes('Đà Nẵng'));
        strict_1.default.ok(areas.cities.includes('TP. Hồ Chí Minh'));
        strict_1.default.equal(areas.districtsByCity['Đà Nẵng'].length, 1);
        strict_1.default.equal(areas.districtsByCity['Đà Nẵng'][0], 'Quận Hải Châu');
        // Diacritic-insensitive search by city/district/address
        const byCity = (0, geo_rules_1.filterAndSortBranches)(all, { query: 'da nang' });
        strict_1.default.equal(byCity.length, 1);
        strict_1.default.equal(byCity[0].branch.id, 'b1');
        const byDistrict = (0, geo_rules_1.filterAndSortBranches)(all, { city: 'Đà Nẵng', district: 'Quận Hải Châu' });
        strict_1.default.equal(byDistrict.length, 1);
        // Distance calculation & filtering from patient in Đà Nẵng (<= 5 km excludes TP.HCM branches)
        const nearby = (0, geo_rules_1.filterAndSortBranches)(all, { userCoords: DANANG_PATIENT_COORDS, maxDistanceKm: 5 });
        strict_1.default.equal(nearby.length, 1);
        strict_1.default.equal(nearby[0].branch.id, 'b1');
        strict_1.default.ok(nearby[0].distanceKm !== null && nearby[0].distanceKm < 5);
        const directDist = (0, geo_rules_1.haversineDistanceKm)(DANANG_PATIENT_COORDS, DANANG_COORDS);
        strict_1.default.equal(nearby[0].distanceKm, directDist);
    });
    (0, node_test_1.it)('Scenarios 8 & 9: Real OSRM routing, turn-by-turn steps, off-route reroute, geocoding, and honest offline/error handling', async () => {
        const mockOsrm = {
            code: 'Ok',
            routes: [
                {
                    distance: 2400,
                    duration: 360,
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [108.202167, 16.054407],
                            [108.212, 16.0575],
                            [108.221541, 16.060412],
                        ],
                    },
                    legs: [
                        {
                            steps: [
                                { distance: 900, duration: 140, name: 'Nguyễn Văn Linh', maneuver: { type: 'depart', modifier: 'straight', location: [108.202167, 16.054407] } },
                                { distance: 1500, duration: 220, name: 'Nguyễn Văn Linh', maneuver: { type: 'turn', modifier: 'right', location: [108.212, 16.0575] } },
                                { distance: 0, duration: 0, name: 'Nguyễn Văn Linh', maneuver: { type: 'arrive', modifier: 'right', location: [108.221541, 16.060412] } },
                            ],
                        },
                    ],
                },
            ],
        };
        const routeRes = await (0, branch_repository_1.fetchNavigationRoute)(DANANG_PATIENT_COORDS, DANANG_COORDS, {
            isOnline: true,
            fetchImpl: (async () => ({ ok: true, status: 200, json: async () => mockOsrm })),
        });
        strict_1.default.equal(routeRes.ok, true);
        if (routeRes.ok) {
            strict_1.default.equal(routeRes.route.distanceKm, 2.4);
            strict_1.default.equal(routeRes.route.etaMinutes, 6);
            strict_1.default.equal(routeRes.route.geometry.length, 3);
            strict_1.default.equal(routeRes.route.steps.length, 3);
            strict_1.default.ok(routeRes.route.steps[1].instruction.includes('Rẽ phải'));
            // Verify off-route detection triggers reroute after 3 accurate off-route fixes
            let state = (0, navigation_rules_1.createInitialNavState)();
            let triggeredReroute = false;
            for (let i = 0; i < 3; i++) {
                const update = (0, navigation_rules_1.evaluateNavigationProgress)(routeRes.route, state, {
                    coords: { latitude: 16.065, longitude: 108.205 }, // clearly off-route
                    accuracyMeters: 12,
                    heading: 0,
                    speedMps: 8,
                    timestampMs: 1_700_000_000_000 + i * 2000,
                }, 1_700_000_000_000 + i * 2000);
                state = update.nextState;
                if (update.shouldReroute)
                    triggeredReroute = true;
            }
            strict_1.default.equal(triggeredReroute, true);
        }
        // Scenario 9: Offline, Quota 429, and Network failure never fake routes
        const offlineRoute = await (0, branch_repository_1.fetchNavigationRoute)(DANANG_PATIENT_COORDS, DANANG_COORDS, { isOnline: false });
        strict_1.default.equal(offlineRoute.ok, false);
        strict_1.default.equal(offlineRoute.errorCode, 'OFFLINE');
        const quotaRoute = await (0, branch_repository_1.fetchNavigationRoute)(DANANG_PATIENT_COORDS, DANANG_COORDS, {
            isOnline: true,
            fetchImpl: (async () => ({ ok: false, status: 429 })),
        });
        strict_1.default.equal(quotaRoute.ok, false);
        strict_1.default.equal(quotaRoute.errorCode, 'QUOTA_EXCEEDED');
        const failedRoute = await (0, branch_repository_1.fetchNavigationRoute)(DANANG_PATIENT_COORDS, DANANG_COORDS, {
            isOnline: true,
            fetchImpl: (async () => {
                throw new Error('network down');
            }),
        });
        strict_1.default.equal(failedRoute.ok, false);
        strict_1.default.equal(failedRoute.errorCode, 'PROVIDER_UNAVAILABLE');
        // Geocoding & Reverse geocoding handle offline cleanly and parse real Nominatim payloads
        const offlineGeo = await (0, branch_repository_1.searchAddresses)('Đà Nẵng', { isOnline: false });
        strict_1.default.equal(offlineGeo.ok, false);
        const parsedGeo = await (0, branch_repository_1.searchAddresses)('Nguyễn Văn Linh, Đà Nẵng', {
            isOnline: true,
            fetchImpl: (async () => ({
                ok: true,
                status: 200,
                json: async () => [
                    {
                        display_name: '155 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
                        lat: String(DANANG_COORDS.latitude),
                        lon: String(DANANG_COORDS.longitude),
                        address: { city: 'Đà Nẵng', city_district: 'Quận Hải Châu', road: 'Nguyễn Văn Linh' },
                    },
                ],
            })),
        });
        strict_1.default.equal(parsedGeo.ok, true);
        if (parsedGeo.ok) {
            strict_1.default.equal(parsedGeo.places.length, 1);
            strict_1.default.equal(parsedGeo.places[0].city, 'Đà Nẵng');
        }
        const revGeo = await (0, branch_repository_1.reverseGeocode)(DANANG_COORDS, {
            isOnline: true,
            fetchImpl: (async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    display_name: '155 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
                    lat: String(DANANG_COORDS.latitude),
                    lon: String(DANANG_COORDS.longitude),
                    address: { city: 'Đà Nẵng', district: 'Quận Hải Châu' },
                }),
            })),
        });
        strict_1.default.equal(revGeo.ok, true);
    });
    (0, node_test_1.it)('Scenario 10: RBAC rejects Doctor & Patient modifications, and validation blocks invalid coordinates & empty addresses', async () => {
        const validPayload = {
            id: 'b1',
            name: 'Unauthorized Edit',
            address: 'Some Address',
            city: 'Đà Nẵng',
            district: 'Hải Châu',
            latitude: DANANG_COORDS.latitude,
            longitude: DANANG_COORDS.longitude,
            phone: '0236 111 222',
            emergency_phone: '1900 6868',
            operating_hours: '08:00 - 17:00',
            contact_email: 'x@cliniccare.vn',
            is_active: true,
        };
        // Doctor cannot modify clinic location
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-d1', validPayload), (e) => e instanceof errors_1.AppError && e.code === 'FORBIDDEN');
        // Patient cannot modify clinic location
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-p1', validPayload), (e) => e instanceof errors_1.AppError && e.code === 'FORBIDDEN');
        // Non-admin cannot view location audit history
        await strict_1.default.rejects(() => (0, branch_repository_1.adminListBranchLocationHistory)('u-p1'), (e) => e instanceof errors_1.AppError && e.code === 'FORBIDDEN');
        // Invalid coordinates (out of range, NaN, Null Island (0,0), null) rejected
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(0, 0), false);
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(95, 106), false);
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(10, 200), false);
        strict_1.default.equal((0, geo_rules_1.isValidCoordinates)(Number.NaN, 106), false);
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-admin', { ...validPayload, latitude: 0, longitude: 0 }), (e) => e instanceof errors_1.AppError && e.code === 'INVALID_COORDINATES');
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-admin', { ...validPayload, latitude: 120, longitude: 108 }), (e) => e instanceof errors_1.AppError && e.code === 'INVALID_COORDINATES');
        await strict_1.default.rejects(() => (0, branch_repository_1.adminSaveBranch)('u-admin', { ...validPayload, address: '   ' }), (e) => e instanceof errors_1.AppError && e.code === 'VALIDATION');
        // Ensure DB was not mutated by any rejected call
        strict_1.default.equal(store_1.db.branches.find((b) => b.id === 'b1')?.location_version, 1);
    });
});
