"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const branch_repository_1 = require("../src/core/data/branch-repository");
const indoor_repository_1 = require("../src/core/data/indoor-repository");
const store_1 = require("../src/core/data/store");
const indoor_routing_1 = require("../src/core/domain/indoor-routing");
const indoor_validation_1 = require("../src/core/domain/indoor-validation");
const errors_1 = require("../src/core/errors");
const ADMIN_ID = 'u-admin';
const DOCTOR_ID = 'u-d1';
const PATIENT_ID = 'u-p1';
(0, node_test_1.describe)('Hospital Indoor Navigation (2D/3D) — Mandatory Business Tests 1–9', () => {
    (0, node_test_1.beforeEach)(() => {
        (0, store_1.resetDb)(new Date('2026-12-26T08:00:00+07:00'));
    });
    (0, node_test_1.it)('Test 1: Admin creates branch, building, 2 floors, rooms, corridors, elevator & stairs, nav graph, validates & publishes', async () => {
        // 1. Admin creates a brand new branch (proves nothing is hardcoded!)
        const branch = await (0, branch_repository_1.adminSaveBranch)(ADMIN_ID, {
            name: 'Bệnh viện Đà Nẵng',
            address: '124 Hải Phòng, Hải Châu, Đà Nẵng',
            city: 'Đà Nẵng',
            district: 'Hải Châu',
            latitude: 16.0715,
            longitude: 108.2156,
            phone: '0236 3821 118',
            emergency_phone: '115',
            operating_hours: '07:00 - 17:30',
            contact_email: 'dn@cliniccare.vn',
            is_active: true,
        });
        // 2. Create Building A and Floors 1 & 2
        const bldA = await (0, indoor_repository_1.adminSaveBuilding)(ADMIN_ID, {
            branch_id: branch.id,
            code: 'A',
            name: 'Tòa nhà A',
            zone_name: 'Khu Khám Bệnh',
        });
        const fl1 = await (0, indoor_repository_1.adminSaveFloor)(ADMIN_ID, {
            branch_id: branch.id,
            building_id: bldA.id,
            floor_number: 1,
            name: 'Tầng 1',
            width_meters: 30,
            height_meters: 20,
        });
        const fl2 = await (0, indoor_repository_1.adminSaveFloor)(ADMIN_ID, {
            branch_id: branch.id,
            building_id: bldA.id,
            floor_number: 2,
            name: 'Tầng 2',
            width_meters: 30,
            height_meters: 20,
        });
        // 3. Create empty draft — patients must NOT see unpublished draft!
        const draft = await (0, indoor_repository_1.adminCreateDraftMap)(ADMIN_ID, branch.id, { empty: true, title: 'Sơ đồ Đà Nẵng v1' });
        strict_1.default.equal(await (0, indoor_repository_1.getPublishedIndoorMap)(branch.id), null, 'Patients must never see unpublished draft');
        // 4. Attempting to publish an empty / image-only draft MUST be blocked!
        const blockedEmpty = await (0, indoor_repository_1.adminPublishMapVersion)(ADMIN_ID, draft.version.id);
        strict_1.default.equal(blockedEmpty.published, false);
        strict_1.default.ok(blockedEmpty.report.issues.some((i) => i.code === 'IMAGE_ONLY_MAP_NOT_ROUTABLE'));
        // 5. Populate rooms, corridors, wall, elevator, stairs, and routing graph
        const verId = draft.version.id;
        await (0, indoor_repository_1.adminSaveDraftContents)(ADMIN_ID, verId, {
            nodes: [
                { id: 'dn-ent', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 2, y: 10, node_type: 'entrance', label: 'Sảnh chính', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
                { id: 'dn-j1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 10, node_type: 'corridor', label: 'Ngã tư Tầng 1', room_id: null, connector_group_id: null, is_public_start: false, is_active: true },
                { id: 'dn-p101', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 24, y: 10, node_type: 'room_door', label: 'Cửa Phòng 101', room_id: 'dn-obj-101', connector_group_id: null, is_public_start: false, is_active: true },
                { id: 'dn-el1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 5, node_type: 'elevator', label: 'Thang máy T1', room_id: null, connector_group_id: 'el-a', is_public_start: true, is_active: true },
                { id: 'dn-st1', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, x: 14, y: 15, node_type: 'stairs', label: 'Cầu thang T1', room_id: null, connector_group_id: 'st-a', is_public_start: false, is_active: true },
                { id: 'dn-el2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 5, node_type: 'elevator', label: 'Thang máy T2', room_id: null, connector_group_id: 'el-a', is_public_start: true, is_active: true },
                { id: 'dn-st2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 15, node_type: 'stairs', label: 'Cầu thang T2', room_id: null, connector_group_id: 'st-a', is_public_start: false, is_active: true },
                { id: 'dn-j2', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 14, y: 10, node_type: 'corridor', label: 'Sảnh Tầng 2', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
                { id: 'dn-p201', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, x: 24, y: 10, node_type: 'room_door', label: 'Cửa Phòng 201', room_id: 'dn-obj-201', connector_group_id: null, is_public_start: false, is_active: true },
            ],
            edges: [
                { id: 'dn-e1', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-ent', to_node_id: 'dn-j1', distance_meters: 12, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e2', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-p101', distance_meters: 10, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e3', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-el1', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e4', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j1', to_node_id: 'dn-st1', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e5', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-el1', to_node_id: 'dn-el2', distance_meters: 6, edge_type: 'elevator', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e6', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-st1', to_node_id: 'dn-st2', distance_meters: 8, edge_type: 'stairs', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: false, is_restricted: false, restriction_note: '' },
                { id: 'dn-e7', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-el2', to_node_id: 'dn-j2', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e8', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-st2', to_node_id: 'dn-j2', distance_meters: 5, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
                { id: 'dn-e9', map_version_id: verId, branch_id: branch.id, from_node_id: 'dn-j2', to_node_id: 'dn-p201', distance_meters: 10, edge_type: 'corridor', is_bidirectional: true, is_open: true, closed_reason: '', wheelchair_accessible: true, is_restricted: false, restriction_note: '' },
            ],
            objects: [
                { id: 'dn-obj-101', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl1.id, object_type: 'room', x: 20, y: 2, width: 8, height: 6, code: 'P.101', name: 'Phòng khám Nội 101', department: 'Khoa Nội', specialty_id: 's2', doctor_ids: [], service_tags: ['nội khoa'], description: '', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'dn-p101', sort_order: 1 },
                { id: 'dn-obj-201', map_version_id: verId, branch_id: branch.id, building_id: bldA.id, floor_id: fl2.id, object_type: 'room', x: 20, y: 2, width: 8, height: 6, code: 'P.201', name: 'Phòng khám Ngoại 201', department: 'Khoa Ngoại', specialty_id: null, doctor_ids: [], service_tags: ['ngoại khoa'], description: '', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'dn-p201', sort_order: 2 },
            ],
        });
        const pub = await (0, indoor_repository_1.adminPublishMapVersion)(ADMIN_ID, verId);
        strict_1.default.equal(pub.published, true, `Expected valid map to publish, got errors: ${JSON.stringify(pub.report.issues)}`);
        strict_1.default.equal(pub.report.errorCount, 0);
        const live = await (0, indoor_repository_1.getPublishedIndoorMap)(branch.id);
        strict_1.default.ok(live);
        strict_1.default.equal(live.version.status, 'published');
        strict_1.default.equal(live.floors.length, 2);
    });
    (0, node_test_1.it)('Test 2: Patient searches rooms by department, doctor name, room code & amenity — returns accurate building & floor', async () => {
        const byDept = await (0, indoor_repository_1.searchIndoorRooms)('b1', { query: 'Tim mạch' });
        strict_1.default.ok(byDept.length >= 2);
        strict_1.default.ok(byDept.some((r) => r.room.code === 'P.201' && r.floor.floor_number === 2 && r.building.code === 'A'));
        const byDoctor = await (0, indoor_repository_1.searchIndoorRooms)('b1', { query: 'Nguyễn Văn Hùng' });
        strict_1.default.equal(byDoctor.length, 1);
        strict_1.default.equal(byDoctor[0].room.code, 'P.105');
        strict_1.default.equal(byDoctor[0].floor.floor_number, 1);
        const byAmenity = await (0, indoor_repository_1.searchIndoorRooms)('b1', { objectType: 'pharmacy' });
        strict_1.default.equal(byAmenity.length, 1);
        strict_1.default.equal(byAmenity[0].room.code, 'NT-01');
    });
    (0, node_test_1.it)('Test 3: Same-floor routing (Lobby Floor 1 → Room P.105) produces real steps & never crosses walls', async () => {
        const bundle = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
        strict_1.default.ok(bundle);
        // Verify published seed map passes all wall/restricted-area collision checks!
        const report = (0, indoor_validation_1.validateIndoorMapBundle)(bundle);
        strict_1.default.equal(report.isValid, true, `Seed map must pass validation: ${JSON.stringify(report.issues)}`);
        const res = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a1-ent',
            destinationRoomId: 'obj-b1-a1-p105',
            criteria: 'shortest',
        });
        strict_1.default.equal(res.ok, true);
        if (res.ok) {
            strict_1.default.equal(res.route.floorChanges, 0);
            strict_1.default.ok(res.route.totalDistanceMeters > 0);
            strict_1.default.ok(res.route.steps.length >= 3);
            strict_1.default.equal(res.route.steps[0].action, 'start');
            strict_1.default.equal(res.route.steps[res.route.steps.length - 1].action, 'arrive');
            strict_1.default.ok(res.route.steps[res.route.steps.length - 1].instructionVi.includes('P.105'));
        }
    });
    (0, node_test_1.it)('Test 4: Multi-floor routing (Floor 1 → Room P.203 on Floor 2) transitions via elevator/stairs & continues to P.203', async () => {
        const res = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a1-ent',
            destinationRoomId: 'obj-b1-a2-p203',
            criteria: 'prefer_elevator',
        });
        strict_1.default.equal(res.ok, true);
        if (res.ok) {
            strict_1.default.equal(res.route.floorChanges, 1);
            strict_1.default.equal(res.route.usesElevator, true);
            strict_1.default.equal(res.route.usesStairs, false);
            strict_1.default.equal(res.route.floorIdsVisited.join(','), 'fl-b1-a1,fl-b1-a2');
            const verticalStep = res.route.steps.find((s) => s.action === 'take_elevator');
            strict_1.default.ok(verticalStep, 'Must include an explicit elevator floor-change step');
            strict_1.default.equal(verticalStep.floorNumber, 1);
            strict_1.default.equal(verticalStep.toFloorNumber, 2);
            strict_1.default.ok(verticalStep.instructionVi.includes('Tầng 2'));
        }
    });
    (0, node_test_1.it)('Test 5: QR Code verification resolves exact branch, building, floor & node, then routes from QR position', async () => {
        const bundle = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
        strict_1.default.ok(bundle);
        const lobbyQr = bundle.qrLocations.find((q) => q.id === 'qr-b1-lobby');
        strict_1.default.ok(lobbyQr);
        const qrRes = await (0, indoor_repository_1.resolveIndoorQrCode)(lobbyQr.qr_code, 'b1');
        strict_1.default.equal(qrRes.ok, true);
        if (qrRes.ok) {
            strict_1.default.equal(qrRes.position.source, 'qr_verified');
            strict_1.default.equal(qrRes.position.branchId, 'b1');
            strict_1.default.equal(qrRes.position.buildingId, 'bld-b1-a');
            strict_1.default.equal(qrRes.position.floorId, 'fl-b1-a1');
            const routeRes = await (0, indoor_repository_1.calculateIndoorRoute)({
                branchId: qrRes.position.branchId,
                startNodeId: qrRes.position.nodeId,
                destinationRoomId: 'obj-b1-a3-p302',
                criteria: 'prefer_elevator',
            });
            strict_1.default.equal(routeRes.ok, true);
            if (routeRes.ok) {
                strict_1.default.ok(routeRes.route.floorIdsVisited.includes('fl-b1-a3'));
            }
        }
    });
    (0, node_test_1.it)('Test 6: Closed corridor is avoided & rerouted via bypass; blocking all paths returns clear error', async () => {
        // Close main Floor 2 corridor segment j1 -> p203 (`e-b1-a2-4`)
        await (0, indoor_repository_1.adminToggleEdgeOpenStatus)(ADMIN_ID, 'e-b1-a2-4', false, 'Đang sửa trần hành lang');
        // Should automatically route via southern bypass (`n-b1-a2-stair` -> `n-b1-a2-bypass` -> `n-b1-a2-p203`)!
        const rerouted = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a2-j1',
            destinationRoomId: 'obj-b1-a2-p203',
            criteria: 'shortest',
        });
        strict_1.default.equal(rerouted.ok, true);
        if (rerouted.ok) {
            strict_1.default.ok(!rerouted.route.edgeIds.includes('e-b1-a2-4'), 'Must never use closed edge');
            strict_1.default.ok(rerouted.route.nodeIds.includes('n-b1-a2-bypass'), 'Should use open bypass corridor');
        }
        // Now also close the bypass edge (`e-b1-a2-9`) -> no path exists!
        await (0, indoor_repository_1.adminToggleEdgeOpenStatus)(ADMIN_ID, 'e-b1-a2-9', false, 'Đóng toàn bộ nhánh Đông');
        const blocked = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a2-j1',
            destinationRoomId: 'obj-b1-a2-p203',
            criteria: 'shortest',
        });
        strict_1.default.equal(blocked.ok, false);
        if (blocked.ok === false) {
            strict_1.default.equal(blocked.errorCode, 'ALL_PATHS_BLOCKED');
        }
    });
    (0, node_test_1.it)('Test 7: Admin relocates room in new draft, publishes v2 -> patients & appointments receive v2 & rollback works', async () => {
        const v1 = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
        strict_1.default.ok(v1);
        const oldRoute = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a1-ent',
            destinationRoomId: 'obj-b1-a2-p201',
        });
        strict_1.default.equal(oldRoute.ok, true);
        // Clone published v1 into Draft v2
        const draft = await (0, indoor_repository_1.adminCreateDraftMap)(ADMIN_ID, 'b1', { title: 'Sơ đồ v2 - Chuyển phòng Tim mạch' });
        // Rename & relocate doctor d1's room code from P.201 -> P.201B in draft
        const updatedObjects = draft.objects.map((o) => o.code === 'P.201' ? { ...o, code: 'P.201B', name: 'Phòng khám Tim mạch 201B (Mới)' } : o);
        await (0, indoor_repository_1.adminSaveDraftContents)(ADMIN_ID, draft.version.id, {
            objects: updatedObjects,
            nodes: draft.nodes,
            edges: draft.edges,
        });
        // Before publishing, patients STILL see v1!
        const stillV1 = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
        strict_1.default.equal(stillV1?.version.version_number, 1);
        // Publish v2
        const pub = await (0, indoor_repository_1.adminPublishMapVersion)(ADMIN_ID, draft.version.id);
        strict_1.default.equal(pub.published, true);
        const liveV2 = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
        strict_1.default.equal(liveV2?.version.version_number, 2);
        strict_1.default.ok(liveV2?.objects.some((o) => o.code === 'P.201B'));
        // Active route staleness detector catches map version update!
        if (oldRoute.ok && liveV2) {
            const validity = (0, indoor_routing_1.checkActiveRouteValidity)(oldRoute.route, liveV2);
            strict_1.default.equal(validity.valid, false);
            strict_1.default.equal(validity.reason, 'map_updated');
        }
        // Appointment lookup for doctor d1 automatically picks up P.201B & emits roomChangedNotice!
        const apptOfD1 = store_1.db.appointments.find((a) => a.doctor_id === 'd1');
        strict_1.default.ok(apptOfD1);
        const target = await (0, indoor_repository_1.getAppointmentIndoorTarget)(apptOfD1.id);
        strict_1.default.equal(target?.room?.code, 'P.201B');
        strict_1.default.ok(target?.roomChangedNotice);
        // Doctor workspace also sees the room change notice
        const docWs = await (0, indoor_repository_1.getDoctorIndoorWorkspace)('u-d1');
        strict_1.default.equal(docWs?.assignedRoom?.code, 'P.201B');
        strict_1.default.ok(docWs?.roomChangedNotice);
        // Admin can rollback to v1 cleanly
        const rolled = await (0, indoor_repository_1.adminRollbackMapVersion)(ADMIN_ID, v1.version.id);
        strict_1.default.equal(rolled.status, 'published');
        strict_1.default.equal((await (0, indoor_repository_1.getPublishedIndoorMap)('b1'))?.version.version_number, 1);
    });
    (0, node_test_1.it)('Test 8: Wheelchair accessibility mode prefers elevator, forbids stairs, and warns when elevator is closed', async () => {
        // With elevator open -> wheelchair route succeeds using elevator and NOT stairs
        const okRes = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a1-ent',
            destinationRoomId: 'obj-b1-a2-p201',
            criteria: 'wheelchair',
        });
        strict_1.default.equal(okRes.ok, true);
        if (okRes.ok) {
            strict_1.default.equal(okRes.route.wheelchairAccessible, true);
            strict_1.default.equal(okRes.route.usesElevator, true);
            strict_1.default.equal(okRes.route.usesStairs, false);
        }
        // Close elevator 1->2 (`e-b1-elev-12`) -> stairs still exist, so standard route works,
        // but wheelchair mode MUST fail with NO_WHEELCHAIR_ROUTE and NEVER suggest stairs!
        await (0, indoor_repository_1.adminToggleEdgeOpenStatus)(ADMIN_ID, 'e-b1-elev-12', false, 'Bảo trì thang máy A');
        const wcBlocked = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b1',
            startNodeId: 'n-b1-a1-ent',
            destinationRoomId: 'obj-b1-a2-p201',
            criteria: 'wheelchair',
        });
        strict_1.default.equal(wcBlocked.ok, false);
        if (wcBlocked.ok === false) {
            strict_1.default.equal(wcBlocked.errorCode, 'NO_WHEELCHAIR_ROUTE');
            strict_1.default.equal(wcBlocked.fallbackAvailable, true);
        }
    });
    (0, node_test_1.it)('Test 9: Error handling, wall-crossing validator, RBAC enforcement & honest hardware adapters', async () => {
        // 1. Invalid QR format & forged QR rejected
        const badQr = await (0, indoor_repository_1.resolveIndoorQrCode)('FAKE-QR-9999', 'b1');
        strict_1.default.equal(badQr.ok, false);
        if (badQr.ok === false)
            strict_1.default.equal(badQr.errorCode, 'INVALID_QR_FORMAT');
        // 2. QR belonging to another branch rejected
        const b2Bundle = await (0, indoor_repository_1.getPublishedIndoorMap)('b2');
        strict_1.default.ok(b2Bundle);
        const wrongBranchQr = await (0, indoor_repository_1.resolveIndoorQrCode)(b2Bundle.qrLocations[0].qr_code, 'b1');
        strict_1.default.equal(wrongBranchQr.ok, false);
        if (wrongBranchQr.ok === false)
            strict_1.default.equal(wrongBranchQr.errorCode, 'WRONG_BRANCH');
        // 3. Branch with no published map
        const noMapRoute = await (0, indoor_repository_1.calculateIndoorRoute)({
            branchId: 'b3',
            startNodeId: 'any',
            destinationRoomId: 'any',
        });
        strict_1.default.equal(noMapRoute.ok, false);
        if (noMapRoute.ok === false)
            strict_1.default.equal(noMapRoute.errorCode, 'NO_PUBLISHED_MAP');
        // 4. Wall-crossing geometry check catches edges cutting through walls
        strict_1.default.equal((0, indoor_validation_1.segmentIntersectsRectInterior)(5, 5, 5, 15, 2, 9, 10, 1), true);
        strict_1.default.equal((0, indoor_validation_1.segmentIntersectsRectInterior)(5, 12, 20, 12, 2, 9, 10, 0.6), false);
        // 5. Validation catches wall-crossing edge, orphan node, unnamed room, unlinked vertical connector
        const draft = await (0, indoor_repository_1.adminCreateDraftMap)(ADMIN_ID, 'b1');
        const badObj = {
            ...draft.objects.find((o) => o.object_type === 'room'),
            id: 'bad-room',
            name: '',
            code: '',
            entry_node_id: null,
        };
        const orphanNode = {
            ...draft.nodes[0],
            id: 'orphan-node',
            x: 1,
            y: 1,
            node_type: 'elevator',
            label: 'Thang máy cô lập',
        };
        const wall = draft.objects.find((o) => o.object_type === 'wall');
        const crossA = { ...draft.nodes[0], id: 'ca', x: wall.x + 2, y: wall.y - 2, floor_id: wall.floor_id };
        const crossB = { ...draft.nodes[0], id: 'cb', x: wall.x + 2, y: wall.y + wall.height + 2, floor_id: wall.floor_id };
        const crossEdge = {
            id: 'bad-cross-edge',
            map_version_id: draft.version.id,
            branch_id: 'b1',
            from_node_id: 'ca',
            to_node_id: 'cb',
            distance_meters: 5,
            edge_type: 'corridor',
            is_bidirectional: true,
            is_open: true,
            closed_reason: '',
            wheelchair_accessible: true,
            is_restricted: false,
            restriction_note: '',
        };
        await (0, indoor_repository_1.adminSaveDraftContents)(ADMIN_ID, draft.version.id, {
            objects: [...draft.objects, badObj],
            nodes: [...draft.nodes, orphanNode, crossA, crossB],
            edges: [...draft.edges, crossEdge],
        });
        const report = await (0, indoor_repository_1.adminValidateMapVersion)(ADMIN_ID, draft.version.id);
        strict_1.default.equal(report.isValid, false);
        const codes = new Set(report.issues.map((i) => i.code));
        strict_1.default.ok(codes.has('ROOM_MISSING_NAME'));
        strict_1.default.ok(codes.has('ROOM_MISSING_CODE'));
        strict_1.default.ok(codes.has('ORPHAN_NODE'));
        strict_1.default.ok(codes.has('UNLINKED_VERTICAL_CONNECTOR'));
        strict_1.default.ok(codes.has('EDGE_CROSSES_WALL'));
        // 6. RBAC: Patient and Doctor MUST be forbidden from admin mutations
        await strict_1.default.rejects(() => (0, indoor_repository_1.adminCreateDraftMap)(PATIENT_ID, 'b1'), (err) => err instanceof errors_1.AppError && err.code === 'FORBIDDEN');
        await strict_1.default.rejects(() => (0, indoor_repository_1.adminToggleEdgeOpenStatus)(DOCTOR_ID, 'e-b1-a1-1', false, 'hack'), (err) => err instanceof errors_1.AppError && err.code === 'FORBIDDEN');
        await strict_1.default.rejects(() => (0, indoor_repository_1.adminCreateQrLocation)(PATIENT_ID, { map_version_id: 'mv-b1-v1', node_id: 'n-b1-a1-ent', label: 'Fake' }), (err) => err instanceof errors_1.AppError && err.code === 'FORBIDDEN');
        // 7. Snapshot hydration works for offline cache & cross-tab sync
        const snap = (0, indoor_repository_1.getIndoorSyncSnapshot)();
        strict_1.default.equal((0, indoor_repository_1.applySyncedIndoorSnapshot)(snap), true);
        // 8. Hardware positioning adapters honestly report infrastructure unavailable
        for (const adapter of indoor_repository_1.INDOOR_HARDWARE_ADAPTERS) {
            strict_1.default.equal(adapter.isInfrastructureAvailable(), false);
            const liveB1 = await (0, indoor_repository_1.getPublishedIndoorMap)('b1');
            strict_1.default.equal(await adapter.locate(liveB1), null);
        }
        // 9. Admin can fetch version bundle cleanly
        const fetched = await (0, indoor_repository_1.adminGetMapVersionBundle)(ADMIN_ID, draft.version.id);
        strict_1.default.equal(fetched?.version.id, draft.version.id);
    });
});
