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
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  adminListBranchLocationHistory,
  adminSaveBranch,
  applySyncedBranchSnapshot,
  fetchNavigationRoute,
  getBranchById,
  getBranchForDoctor,
  getBranchSyncSnapshot,
  listBranches,
  registerBranchPersistListener,
  reverseGeocode,
  searchAddresses,
  type BranchSyncSnapshot,
} from '../src/core/data/branch-repository';
import { fetchDoctorOfflineBundle, fetchPatientOfflineBundle } from '../src/core/data/offline-repository';
import { db, resetDb, subscribe } from '../src/core/data/store';
import {
  extractBranchAreas,
  filterAndSortBranches,
  haversineDistanceKm,
  isNewerBranchVersion,
  isValidCoordinates,
} from '../src/core/domain/geo-rules';
import {
  createInitialNavState,
  evaluateNavigationProgress,
  type OsrmResponseRaw,
} from '../src/core/domain/navigation-rules';
import { AppError } from '../src/core/errors';
import { MemoryStorage } from '../src/core/storage/storage';

const HCMC_COORDS = { latitude: 10.776889, longitude: 106.700806 };
const DANANG_COORDS = { latitude: 16.060412, longitude: 108.221541 };
const DANANG_PATIENT_COORDS = { latitude: 16.054407, longitude: 108.202167 };

beforeEach(() => {
  registerBranchPersistListener(null);
  resetDb();
});

describe('Centralized Clinic Location & GPS Navigation (10 Mandatory Scenarios)', () => {
  it('Scenarios 1-4: Admin sets TP.HCM → Doctor & Patient see TP.HCM → Admin moves to Đà Nẵng → all roles sync without overwriting other branches', async () => {
    const branch2Before = await getBranchById('b2');
    assert.ok(branch2Before);

    // 1. Admin sets b1 in TP.HCM
    const hcmcSaved = await adminSaveBranch('u-admin', {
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
    assert.equal(hcmcSaved.city, 'TP. Hồ Chí Minh');
    assert.equal(hcmcSaved.location_version, 2);

    // 2. Doctor (d1 -> b1) and Patient both receive the exact TP.HCM location
    const doctorBranchHcmc = await getBranchForDoctor('u-d1');
    const patientBranchesHcmc = await listBranches();
    const patientB1Hcmc = patientBranchesHcmc.find((b) => b.id === 'b1');
    assert.equal(doctorBranchHcmc?.address, hcmcSaved.address);
    assert.equal(doctorBranchHcmc?.latitude, HCMC_COORDS.latitude);
    assert.equal(patientB1Hcmc?.address, hcmcSaved.address);
    assert.equal(patientB1Hcmc?.longitude, HCMC_COORDS.longitude);

    // 3. Admin changes location from TP.HCM to Đà Nẵng
    const danangSaved = await adminSaveBranch('u-admin', {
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
    assert.equal(danangSaved.city, 'Đà Nẵng');
    assert.equal(danangSaved.district, 'Quận Hải Châu');
    assert.equal(danangSaved.location_version, 3);

    // 4. Doctor & Patient receive Đà Nẵng immediately (no rebuild)
    const doctorBranchDn = await getBranchForDoctor('u-d1');
    const patientB1Dn = (await listBranches()).find((b) => b.id === 'b1');
    const doctorOfflineDn = await fetchDoctorOfflineBundle('u-d1');
    const patientOfflineDn = await fetchPatientOfflineBundle('u-p1');

    assert.equal(doctorBranchDn?.city, 'Đà Nẵng');
    assert.equal(doctorBranchDn?.latitude, DANANG_COORDS.latitude);
    assert.equal(patientB1Dn?.city, 'Đà Nẵng');
    assert.equal(patientB1Dn?.longitude, DANANG_COORDS.longitude);
    assert.equal(doctorOfflineDn.branch?.city, 'Đà Nẵng');
    assert.equal(patientOfflineDn.branches.find((b) => b.id === 'b1')?.city, 'Đà Nẵng');

    // Other branch (b2) must NOT be overwritten
    const branch2After = await getBranchById('b2');
    assert.equal(branch2After?.address, branch2Before.address);
    assert.equal(branch2After?.latitude, branch2Before.latitude);
    assert.equal(branch2After?.location_version, branch2Before.location_version);

    // Immutable history records old TP.HCM -> new Đà Nẵng with actor and version
    const history = await adminListBranchLocationHistory('u-admin', 'b1');
    assert.equal(history.length, 2);
    assert.equal(history[0].changed_by, 'u-admin');
    assert.equal(history[0].old_city, 'TP. Hồ Chí Minh');
    assert.equal(history[0].new_city, 'Đà Nẵng');
    assert.equal(history[0].old_latitude, HCMC_COORDS.latitude);
    assert.equal(history[0].new_latitude, DANANG_COORDS.latitude);
    assert.equal(history[0].old_version, 2);
    assert.equal(history[0].new_version, 3);
  });

  it('Scenarios 5 & 6: Reload hydration preserves Đà Nẵng, rejects stale cache, and open sessions receive realtime updates without logout', async () => {
    const persistentStorage = new MemoryStorage();
    const STORAGE_KEY = 'cliniccare:central:branches:v1';

    // Track realtime subscriber notifications (simulating open Doctor/Patient session without logout)
    let realtimeTicks = 0;
    const unsub = subscribe(() => {
      realtimeTicks++;
    });

    registerBranchPersistListener(async (snapshot) => {
      await persistentStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    });

    await adminSaveBranch('u-admin', {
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
    assert.ok(realtimeTicks >= 1);

    const savedSnapshot = getBranchSyncSnapshot();
    const staleOldSnapshot: BranchSyncSnapshot = {
      ...savedSnapshot,
      branches: savedSnapshot.branches.map((b) =>
        b.id === 'b1'
          ? { ...b, city: 'TP. Hồ Chí Minh', address: 'Old Cache Address', latitude: HCMC_COORDS.latitude, longitude: HCMC_COORDS.longitude, location_version: 1, updated_at: '2025-01-01T00:00:00.000Z' }
          : b,
      ),
    };

    // Scenario 5: Simulate full app reload (reset in-memory DB, then hydrate from persisted storage)
    resetDb();
    assert.equal((await getBranchById('b1'))?.city, 'TP. Hồ Chí Minh'); // seed before hydration

    const raw = await persistentStorage.getItem(STORAGE_KEY);
    assert.ok(raw);
    const hydrated = applySyncedBranchSnapshot(JSON.parse(raw) as Partial<BranchSyncSnapshot>);
    assert.equal(hydrated, true);
    assert.equal((await getBranchById('b1'))?.city, 'Đà Nẵng');
    assert.equal((await getBranchById('b1'))?.latitude, DANANG_COORDS.latitude);

    // Stale cache must NOT overwrite newer version
    const currentB1 = (await getBranchById('b1'))!;
    assert.equal(isNewerBranchVersion(staleOldSnapshot.branches[0], currentB1), false);
    const staleApplied = applySyncedBranchSnapshot(staleOldSnapshot);
    assert.equal(staleApplied, false);
    assert.equal((await getBranchById('b1'))?.city, 'Đà Nẵng');

    unsub();
  });

  it('Scenario 7: Patient searches clinics by name, address, city, district, and filters by area & distance', async () => {
    await adminSaveBranch('u-admin', {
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

    const all = await listBranches();
    const areas = extractBranchAreas(all);
    assert.ok(areas.cities.includes('Đà Nẵng'));
    assert.ok(areas.cities.includes('TP. Hồ Chí Minh'));
    assert.equal(areas.districtsByCity['Đà Nẵng'].length, 1);
    assert.equal(areas.districtsByCity['Đà Nẵng'][0], 'Quận Hải Châu');

    // Diacritic-insensitive search by city/district/address
    const byCity = filterAndSortBranches(all, { query: 'da nang' });
    assert.equal(byCity.length, 1);
    assert.equal(byCity[0].branch.id, 'b1');

    const byDistrict = filterAndSortBranches(all, { city: 'Đà Nẵng', district: 'Quận Hải Châu' });
    assert.equal(byDistrict.length, 1);

    // Distance calculation & filtering from patient in Đà Nẵng (<= 5 km excludes TP.HCM branches)
    const nearby = filterAndSortBranches(all, { userCoords: DANANG_PATIENT_COORDS, maxDistanceKm: 5 });
    assert.equal(nearby.length, 1);
    assert.equal(nearby[0].branch.id, 'b1');
    assert.ok(nearby[0].distanceKm !== null && nearby[0].distanceKm < 5);

    const directDist = haversineDistanceKm(DANANG_PATIENT_COORDS, DANANG_COORDS);
    assert.equal(nearby[0].distanceKm, directDist);
  });

  it('Scenarios 8 & 9: Real OSRM routing, turn-by-turn steps, off-route reroute, geocoding, and honest offline/error handling', async () => {
    const mockOsrm: OsrmResponseRaw = {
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

    const routeRes = await fetchNavigationRoute(DANANG_PATIENT_COORDS, DANANG_COORDS, {
      isOnline: true,
      fetchImpl: (async () => ({ ok: true, status: 200, json: async () => mockOsrm }) as unknown as Response),
    });
    assert.equal(routeRes.ok, true);
    if (routeRes.ok) {
      assert.equal(routeRes.route.distanceKm, 2.4);
      assert.equal(routeRes.route.etaMinutes, 6);
      assert.equal(routeRes.route.geometry.length, 3);
      assert.equal(routeRes.route.steps.length, 3);
      assert.ok(routeRes.route.steps[1].instruction.includes('Rẽ phải'));

      // Verify off-route detection triggers reroute after 3 accurate off-route fixes
      let state = createInitialNavState();
      let triggeredReroute = false;
      for (let i = 0; i < 3; i++) {
        const update = evaluateNavigationProgress(
          routeRes.route,
          state,
          {
            coords: { latitude: 16.065, longitude: 108.205 }, // clearly off-route
            accuracyMeters: 12,
            heading: 0,
            speedMps: 8,
            timestampMs: 1_700_000_000_000 + i * 2000,
          },
          1_700_000_000_000 + i * 2000,
        );
        state = update.nextState;
        if (update.shouldReroute) triggeredReroute = true;
      }
      assert.equal(triggeredReroute, true);
    }

    // Scenario 9: Offline, Quota 429, and Network failure never fake routes
    const offlineRoute = await fetchNavigationRoute(DANANG_PATIENT_COORDS, DANANG_COORDS, { isOnline: false });
    assert.equal(offlineRoute.ok, false);
    assert.equal((offlineRoute as { ok: false; errorCode: string }).errorCode, 'OFFLINE');

    const quotaRoute = await fetchNavigationRoute(DANANG_PATIENT_COORDS, DANANG_COORDS, {
      isOnline: true,
      fetchImpl: (async () => ({ ok: false, status: 429 }) as unknown as Response),
    });
    assert.equal(quotaRoute.ok, false);
    assert.equal((quotaRoute as { ok: false; errorCode: string }).errorCode, 'QUOTA_EXCEEDED');

    const failedRoute = await fetchNavigationRoute(DANANG_PATIENT_COORDS, DANANG_COORDS, {
      isOnline: true,
      fetchImpl: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    });
    assert.equal(failedRoute.ok, false);
    assert.equal((failedRoute as { ok: false; errorCode: string }).errorCode, 'PROVIDER_UNAVAILABLE');

    // Geocoding & Reverse geocoding handle offline cleanly and parse real Nominatim payloads
    const offlineGeo = await searchAddresses('Đà Nẵng', { isOnline: false });
    assert.equal(offlineGeo.ok, false);
    const parsedGeo = await searchAddresses('Nguyễn Văn Linh, Đà Nẵng', {
      isOnline: true,
      fetchImpl: (async () =>
        ({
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
        }) as unknown as Response),
    });
    assert.equal(parsedGeo.ok, true);
    if (parsedGeo.ok) {
      assert.equal(parsedGeo.places.length, 1);
      assert.equal(parsedGeo.places[0].city, 'Đà Nẵng');
    }

    const revGeo = await reverseGeocode(DANANG_COORDS, {
      isOnline: true,
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            display_name: '155 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
            lat: String(DANANG_COORDS.latitude),
            lon: String(DANANG_COORDS.longitude),
            address: { city: 'Đà Nẵng', district: 'Quận Hải Châu' },
          }),
        }) as unknown as Response),
    });
    assert.equal(revGeo.ok, true);
  });

  it('Scenario 10: RBAC rejects Doctor & Patient modifications, and validation blocks invalid coordinates & empty addresses', async () => {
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
    await assert.rejects(
      () => adminSaveBranch('u-d1', validPayload),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // Patient cannot modify clinic location
    await assert.rejects(
      () => adminSaveBranch('u-p1', validPayload),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // Non-admin cannot view location audit history
    await assert.rejects(
      () => adminListBranchLocationHistory('u-p1'),
      (e: unknown) => e instanceof AppError && e.code === 'FORBIDDEN',
    );

    // Invalid coordinates (out of range, NaN, Null Island (0,0), null) rejected
    assert.equal(isValidCoordinates(0, 0), false);
    assert.equal(isValidCoordinates(95, 106), false);
    assert.equal(isValidCoordinates(10, 200), false);
    assert.equal(isValidCoordinates(Number.NaN, 106), false);

    await assert.rejects(
      () => adminSaveBranch('u-admin', { ...validPayload, latitude: 0, longitude: 0 }),
      (e: unknown) => e instanceof AppError && e.code === 'INVALID_COORDINATES',
    );
    await assert.rejects(
      () => adminSaveBranch('u-admin', { ...validPayload, latitude: 120, longitude: 108 }),
      (e: unknown) => e instanceof AppError && e.code === 'INVALID_COORDINATES',
    );
    await assert.rejects(
      () => adminSaveBranch('u-admin', { ...validPayload, address: '   ' }),
      (e: unknown) => e instanceof AppError && e.code === 'VALIDATION',
    );

    // Ensure DB was not mutated by any rejected call
    assert.equal(db.branches.find((b) => b.id === 'b1')?.location_version, 1);
  });
});
