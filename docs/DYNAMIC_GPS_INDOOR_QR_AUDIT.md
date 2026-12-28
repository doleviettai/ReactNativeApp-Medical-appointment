# DYNAMIC GPS, INDOOR NAVIGATION, QR MANAGEMENT & SUPABASE INTEGRATION AUDIT

**Project:** Medical Appointment (Cross-platform React Native — Expo SDK 58 + TypeScript + expo-router + Supabase)  
**Audit Date:** 2026-12-28  
**Verification Commands:**
- `npm run typecheck` (`tsc --noEmit`): **PASS** (0 errors)
- `npx eslint src tests`: **PASS** (0 errors, 0 warnings — enforces R1–R5 migration rules)
- `npm test`: **PASS** (53 / 53 tests passing across 16 suites)

---

## 1. Executive Summary & Critical Root Cause Fixed

1. **Silent Supabase Disconnect Fixed (`src/core/config/env.ts`)**:
   - **Root Cause:** `.env.local` defines `EXPO_PUBLIC_SUPABASE_KEY`, while `src/core/config/env.ts` only read `process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, causing `env.supabaseKey` to evaluate to `''` and silently keeping the app on in-memory demo data instead of connecting to Supabase (`bcvqtpyckdgeyazbuuio.supabase.co`).
   - **Fix:** Updated `src/core/config/env.ts` to read `process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_SUPABASE_KEY || ''` using static property access (R7).
2. **Removed Hardcoded Business Fallbacks**:
   - Removed hardcoded `'b1'` branch fallbacks in `src/core/data/indoor-repository.ts`, `src/core/data/admin-repository.ts`, and `src/core/data/store.ts` (now resolve dynamically from active branches).
   - Removed hardcoded `'1900 6868'` emergency phone default in `src/app/admin/branches.tsx` (now reads `env.clinicPhone`).
   - Replaced static `DISTANCE_FILTERS` in `src/app/client/branches.tsx` with dynamic filters driven by Admin-managed `gps_settings` from Supabase.
3. **Full Dynamic GPS, Indoor Floorplan Storage & Unified QR Lifecycle**:
   - Added Admin GPS business configuration (`gps_settings`) with strict safe bounds, branch extended metadata (`code`, `country`, `description`, `avatar_url`), branch history restore, and cancel-changes flow.
   - Added Supabase Storage `floorplans` bucket upload flow (no base64 stored in PostgreSQL) and building activation/deactivation CRUD.
   - Built end-to-end **Unified QR Lifecycle** (`location_qr_codes` + `location_qr_history`) spanning Admin (branch/building/floor/indoor_location/reception/room), Doctor (personal & assigned room QR with strict ownership & auto-revocation on room/status change), and Patient (verified public-only scan result with full error-state handling).

---

## 2. Database Schema & Migrations

### Existing Live Supabase Tables Verified (`bcvqtpyckdgeyazbuuio.supabase.co`)
Direct read-only probe confirmed live production/dev rows in:
- `profiles` (11), `specialties` (4), `doctors` (4), `time_slots` (680), `appointments` (13), `branches` (1), `branch_location_history` (0), `prescriptions` (2), `medication_reminders` (72), `payments` (4), `notifications` (3).

### New Versioned Migration Created
- **File:** `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql`
- **Properties:** Idempotent (`IF NOT EXISTS` / `CREATE OR REPLACE`), transactional (`BEGIN ... COMMIT`), zero fake/seed business data, includes explicit rollback instructions in header comments.
- **Note on Production Safety (Section VIII.8 & XIII):** Migration was authored and versioned without directly modifying or deploying to the remote production database. Client loaders in `src/core/data/remote.ts` use `optional: true` so the app remains backwards-compatible until the migration is applied via Supabase CLI / SQL Editor.

### Schema Additions in Migration 004
| Table / Bucket | Purpose | Key Constraints / FKs |
|---|---|---|
| `public.branches` (extended) | Added `code`, `country`, `description`, `avatar_url` | Indexed `code`, `location_version >= 1`, valid lat/lng checks |
| `public.gps_settings` | Admin-managed GPS business settings (`default` singleton) | `distance_unit IN ('km','m')`, `search_radius_km BETWEEN 1 AND 200`, `accuracy_threshold_meters BETWEEN 10 AND 500`, `update_interval_seconds BETWEEN 2 AND 60`, `visibility_policy`, `routing_profile` |
| `storage.buckets` (`floorplans`) | Floorplan image/PDF storage (5 MB limit, no base64 in DB) | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` |
| `public.location_qr_codes` | Unified Admin + Doctor QR registry | `token` UNIQUE (`CCQR:v1:...`), FKs to `branches`, `indoor_buildings`, `indoor_floors`, `indoor_map_versions`, `doctors`, `profiles`; `status IN ('active','revoked','replaced','expired')` |
| `public.location_qr_history` | Immutable QR lifecycle audit log | FK `qr_id -> location_qr_codes(id)`, `branch_id -> branches(id)`, `action IN ('created','revoked','replaced','auto_revoked_room_changed')` |
| Trigger `app_on_doctor_room_change` | Auto-revokes active `doctor_room` QRs on `doctors` update | Fires `AFTER UPDATE OF room, branch_id, is_active ON public.doctors` |

---

## 3. RLS Policies & Server-Side RBAC

| Table / RPC | Read Policy | Write / Execute Policy | Status |
|---|---|---|---|
| `public.branches` | Active branches for authenticated; all for Admin | Admin-only via `app_admin_save_branch`, `app_admin_restore_branch_history` | **PASS** (SQL + unit RBAC verified) |
| `public.gps_settings` | Authenticated SELECT (`has_required_aal()`) | Admin-only via `app_admin_update_gps_settings` + audit log | **PASS** (SQL + unit RBAC verified) |
| `storage.objects` (`floorplans`) | Authenticated SELECT | Admin-only INSERT / DELETE (`is_admin()`) | **PASS** (SQL + unit RBAC verified) |
| `public.location_qr_codes` | Admin reads all; Doctor reads own `doctor_room` QRs; Patients cannot read raw table | Admin via `app_admin_*_location_qr`; Doctor via `app_doctor_create_room_qr` / `app_doctor_revoke_my_qr` | **PASS** (SQL + unit RBAC verified) |
| `public.location_qr_history` | Admin reads all; Doctor reads own QR history | Written strictly by `SECURITY DEFINER` RPCs and triggers | **PASS** (SQL + unit RBAC verified) |
| `public.app_verify_location_qr` | Authenticated Patient/User RPC | Returns **ONLY** safe public fields (no private phone, email, or patient data) | **PASS** (SQL + privacy assertion verified) |

---

## 4. CRUD & Feature Completion Matrix

| Module / Requirement | Implementation | Status | Evidence |
|---|---|---|---|
| Admin Branches CRUD + Extended fields (`code`, `country`, `description`) | `branch-repository.ts`, `src/app/admin/branches.tsx`, `app_admin_save_branch` | **PASS** | `tests/dynamic-gps-qr.test.ts`, `tests/clinic-location.test.ts` |
| Admin Branch Location Edit (map pin, geocode, reverse geocode, GPS, cancel, history restore) | `adminRestoreBranchLocation`, `src/app/admin/branches.tsx` | **PASS** | `tests/dynamic-gps-qr.test.ts` (Hà Nội → Đà Nẵng → restore v1) |
| Admin GPS Business Config (unit, radius, accuracy, interval, visibility, routing profile) | `gps_settings`, `validateGpsSettingsPatch`, `AdminGpsSettingsCard` | **PASS** | `tests/dynamic-gps-qr.test.ts` (bounds + RBAC + unit formatting) |
| Indoor Hierarchy (`Branch → Building → Floor → Object/Room → Node/Edge`) | `indoor-repository.ts`, `indoor-routing.ts`, `indoor-validation.ts` | **PASS** | `tests/indoor-navigation.test.ts` (9/9 mandatory scenarios) |
| Indoor Floorplan Storage Upload (Supabase Storage, no base64 in DB) | `adminUploadFloorplanImage`, `pickFloorplanImage`, `src/app/admin/indoor-maps.tsx` | **PASS** | `tests/dynamic-gps-qr.test.ts` (RBAC + URI check) |
| Indoor Draft / Validate / Publish / Rollback / Live Edge Closure | `adminCreateDraftMap`, `adminPublishMapVersion`, `adminToggleEdgeOpenStatus` | **PASS** | `tests/indoor-navigation.test.ts` |
| Admin Unified QR Management (Create, Preview, PNG Download, Revoke, Replace, History) | `location-qr-repository.ts`, `AdminLocationQrPanel` | **PASS** | `tests/dynamic-gps-qr.test.ts` |
| Doctor Personal & Room QR (Real profile, strict ownership, reuse active, download PNG, revoke, auto-revoke on room change) | `getDoctorQrWorkspace`, `doctorCreateRoomQr`, `doctorRevokeMyQr`, `DoctorRoomQrCard` | **PASS** | `tests/dynamic-gps-qr.test.ts` |
| Patient Unified QR Scan (Admin + Doctor QRs, Doctor public card, invalid/expired/revoked/replaced/wrong-branch/closed/unpublished states) | `verifyLocationQr`, `src/app/client/indoor-nav.tsx` | **PASS** | `tests/dynamic-gps-qr.test.ts`, `tests/indoor-navigation.test.ts` |
| Patient Dynamic GPS Search & OSRM Routing (respects Admin `gps_settings`) | `src/app/client/branches.tsx`, `src/app/client/navigate.tsx` | **PASS** | `tests/clinic-location.test.ts`, `tests/gps-geolocation.test.ts` |
| Realtime Sync + Reconnect Refetch + Cache Invalidation | `src/core/data/remote.ts` (`app`, `indoor`, `gps-qr`, `bank` channels + `onSubscribeStatus` drop recovery) | **PASS** | Code verified + `tests/clinic-location.test.ts` |
| Live Remote Execution of Migration 004 against Supabase | Migration file created; not applied to remote production DB per Section VIII.8 / XIII | **NOT TESTED** | Pending DBA/user running `20261228_004_dynamic_gps_indoor_qr.sql` in Supabase SQL Editor |
| Physical Device Camera QR Scan & Native GPS Hardware Walk Test | Uses `expo-camera` (`QrScanner`) and `expo-location` (`location.ts`) | **NOT TESTED** | Requires physical iOS/Android device |

---

## 5. Realtime Synchronization & Cache Invalidation

- **Subscribed Realtime Tables (`src/core/data/remote.ts`)**:
  - Core channel (`app:<userId>`): `appointments`, `notifications`, `branches`, `payments`, `service_orders`.
  - Indoor channel (`indoor:<userId>`): `indoor_map_versions`, `indoor_buildings`, `indoor_floors`, `indoor_qr_locations`.
  - GPS & QR channel (`gps-qr:<userId>`): `gps_settings`, `location_qr_codes`.
  - Admin bank channel (`bank:<userId>`): `bank_transactions`.
- **Reconnect Recovery**: Every channel attaches `onSubscribeStatus`. If a channel drops (`CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`) and later transitions back to `SUBSCRIBED`, `refreshRemote()` clears `pulls` cache and triggers all mounted screens to refetch from Supabase.
- **Branch Version Guard**: `location_version` monotonically increments on every Admin branch update or history restore so stale snapshots can never overwrite newer clinic coordinates.
- **Map Version Guard**: `checkActiveRouteValidity` detects map version updates, closed edges, or inactive rooms and automatically recalculates or notifies the patient.

---

## 6. Automated Test Results

```
npm run typecheck  -> PASS (0 errors)
npx eslint src tests -> PASS (0 errors, 0 warnings)
npm test           -> PASS (53 / 53 tests, 16 suites, 0 failures)
```

Suites verified:
1. Feature 1: Offline-First & Background Sync (3/3 PASS)
2. Feature 2: Doctor Absence & Bulk Reschedule (1/1 PASS)
3. Feature 3: Branch Map, GPS & Routing (1/1 PASS)
4. Feature 4: Medication Reminder & Follow-up (1/1 PASS)
5. Feature 5: No-Show Analytics, Risk Policy & Regression (2/2 PASS)
6. Audit Regression: In-App GPS Navigation & Edge Cases (4/4 PASS)
7. Final Audit Regression: Cross-Layer Integrity & Concurrency (5/5 PASS)
8. Centralized Clinic Location & GPS Navigation — 10 Scenarios (5/5 PASS)
9. **Dynamic GPS Config, Branch History Restore & Floorplan Storage (3/3 PASS)**
10. **Unified QR Lifecycle — Admin → Doctor → Patient (2/2 PASS)**
11. Geolocation Service & Permission State Machine (3/3 PASS)
12. GPS Noise Filter, Stale Data, Watcher Cleanup & Platform Detection (3/3 PASS)
13. Routing Cancellation, Geocoding Timeout & Indoor QR Version Expiry (2/2 PASS)
14. Hospital Indoor Navigation (2D/3D) — Mandatory Business Tests 1–9 (9/9 PASS)
15. SePay Webhook & Transfer Content (9/9 PASS)

---

## 7. Known Technical Limitations & Honest Disclaimers

1. **Indoor Positioning**: Standard smartphone GPS is explicitly NOT used to guess indoor floors or room positions (`INDOOR_GPS_DISCLAIMER` shown in UI; manual landmark selection and server-verified QR scanning are used instead). BLE/Wi-Fi RTT/UWB adapters honestly report `isInfrastructureAvailable() => false`.
2. **OS & Hardware Limits**: Admin `gps_settings` governs business parameters within safe bounds; OS location permissions, hardware GPS chipset accuracy, and third-party OSRM/Nominatim rate limits remain outside Admin control.
3. **Migration Deployment**: `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql` must be applied to the target Supabase project (and `02_app_features.sql` §8f if indoor tables are not yet created on that instance) before remote calls to `gps_settings`, `location_qr_codes`, and `indoor_*` tables persist on the server.
