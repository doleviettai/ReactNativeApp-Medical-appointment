"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createInitialIndoorDb = createInitialIndoorDb;
/**
 * Initial indoor map fixtures for existing branches (R5: pure TS).
 * NOTE: These are ONLY initial database fixtures — Admin can add, edit, delete,
 * duplicate, and publish maps for ANY branch, building, floor, or room dynamically.
 */
const indoor_routing_1 = require("../domain/indoor-routing");
function dist(ax, ay, bx, by) {
    return Math.round(Math.hypot(bx - ax, by - ay) * 10) / 10;
}
function createInitialIndoorDb(now = new Date()) {
    const ts = new Date(now.getTime() - 48 * 3_600_000).toISOString();
    // ============================================================================
    // Branch b1 (ClinicCare Quận 1): 2 Buildings (Tòa nhà A: 3 tầng, Tòa nhà B: 1 tầng)
    // Floor coordinate plane: 40m (width) x 24m (height)
    // Main horizontal corridor runs along y = 12m; north rooms y = 1..9m; south rooms y = 15..23m
    // ============================================================================
    const b1VerId = 'mv-b1-v1';
    const buildings = [
        {
            id: 'bld-b1-a',
            branch_id: 'b1',
            code: 'A',
            name: 'Tòa nhà A (Khu Khám Bệnh Chính)',
            zone_name: 'Khu Trung tâm',
            description: 'Khu tiếp nhận, nhà thuốc, xét nghiệm và các phòng khám chuyên khoa tầng 1–3.',
            sort_order: 1,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'bld-b1-b',
            branch_id: 'b1',
            code: 'B',
            name: 'Tòa nhà B (Khu Cận Lâm Sàng)',
            zone_name: 'Khu Đông',
            description: 'Khu chẩn đoán hình ảnh, siêu âm, xét nghiệm chuyên sâu.',
            sort_order: 2,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'bld-b2-a',
            branch_id: 'b2',
            code: 'A',
            name: 'Tòa nhà Chính (Quận 3)',
            zone_name: 'Khu Khám Bệnh',
            description: 'Khu tiếp nhận và phòng khám tổng quát chi nhánh Quận 3.',
            sort_order: 1,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
    ];
    const floors = [
        {
            id: 'fl-b1-a1',
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_number: 1,
            name: 'Tầng 1',
            width_meters: 40,
            height_meters: 24,
            reference_image_uri: '',
            reference_image_opacity: 0.45,
            reference_scale: 1,
            sort_order: 1,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'fl-b1-a2',
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_number: 2,
            name: 'Tầng 2',
            width_meters: 40,
            height_meters: 24,
            reference_image_uri: '',
            reference_image_opacity: 0.45,
            reference_scale: 1,
            sort_order: 2,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'fl-b1-a3',
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_number: 3,
            name: 'Tầng 3',
            width_meters: 40,
            height_meters: 24,
            reference_image_uri: '',
            reference_image_opacity: 0.45,
            reference_scale: 1,
            sort_order: 3,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'fl-b1-b1',
            branch_id: 'b1',
            building_id: 'bld-b1-b',
            floor_number: 1,
            name: 'Tầng 1',
            width_meters: 28,
            height_meters: 20,
            reference_image_uri: '',
            reference_image_opacity: 0.45,
            reference_scale: 1,
            sort_order: 1,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
        // Branch b2
        {
            id: 'fl-b2-a1',
            branch_id: 'b2',
            building_id: 'bld-b2-a',
            floor_number: 1,
            name: 'Tầng 1',
            width_meters: 34,
            height_meters: 22,
            reference_image_uri: '',
            reference_image_opacity: 0.45,
            reference_scale: 1,
            sort_order: 1,
            is_active: true,
            created_at: ts,
            updated_at: ts,
        },
    ];
    const mapVersions = [
        {
            id: b1VerId,
            branch_id: 'b1',
            version_number: 1,
            status: 'published',
            title: 'Sơ đồ chính thức v1 — ClinicCare Quận 1',
            notes: 'Bao gồm Tòa nhà A (Tầng 1–3) và Tòa nhà B (Tầng 1), đầy đủ thang máy, cầu thang bộ và điểm QR.',
            parent_version_id: null,
            created_by: 'u-admin',
            published_by: 'u-admin',
            published_at: ts,
            archived_at: null,
            created_at: ts,
            updated_at: ts,
        },
        {
            id: 'mv-b2-v1',
            branch_id: 'b2',
            version_number: 1,
            status: 'published',
            title: 'Sơ đồ chính thức v1 — ClinicCare Quận 3',
            notes: 'Tầng 1 khu khám bệnh chi nhánh Quận 3.',
            parent_version_id: null,
            created_by: 'u-admin',
            published_by: 'u-admin',
            published_at: ts,
            archived_at: null,
            created_at: ts,
            updated_at: ts,
        },
    ];
    // Helper to build nodes & edges cleanly
    const nodes = [
        // --- B1 Building A, Floor 1 (y=12 main corridor, y=18 south branch) ---
        { id: 'n-b1-a1-ent', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 3, y: 12, node_type: 'entrance', label: 'Sảnh chính - Cổng vào', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b1-a1-rec', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 10, y: 12, node_type: 'landmark', label: 'Quầy tiếp nhận & Đăng ký', room_id: 'obj-b1-a1-rec', connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b1-a1-j1', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 18, y: 12, node_type: 'corridor', label: 'Ngã tư hành lang Tầng 1', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b1-a1-p105', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 25, y: 12, node_type: 'room_door', label: 'Cửa Phòng 105', room_id: 'obj-b1-a1-p105', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a1-p110', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 33, y: 12, node_type: 'room_door', label: 'Cửa Phòng 110', room_id: 'obj-b1-a1-p110', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a1-bridge', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 38, y: 12, node_type: 'connector', label: 'Lối nối sang Tòa nhà B', room_id: null, connector_group_id: 'bridge-ab', is_public_start: false, is_active: true },
        { id: 'n-b1-a1-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 18, y: 6, node_type: 'elevator', label: 'Thang máy A (Tầng 1)', room_id: 'obj-b1-a1-elev', connector_group_id: 'shaft-elev-a', is_public_start: true, is_active: true },
        { id: 'n-b1-a1-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 18, y: 18, node_type: 'stairs', label: 'Cầu thang bộ A (Tầng 1)', room_id: 'obj-b1-a1-stair', connector_group_id: 'shaft-stair-a', is_public_start: false, is_active: true },
        { id: 'n-b1-a1-pharm', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 10, y: 18, node_type: 'room_door', label: 'Cửa Nhà thuốc', room_id: 'obj-b1-a1-pharm', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a1-wc', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', x: 28, y: 18, node_type: 'room_door', label: 'Nhà vệ sinh Tầng 1', room_id: 'obj-b1-a1-wc', connector_group_id: null, is_public_start: false, is_active: true },
        // --- B1 Building A, Floor 2 ---
        { id: 'n-b1-a2-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 18, y: 6, node_type: 'elevator', label: 'Thang máy A (Tầng 2)', room_id: 'obj-b1-a2-elev', connector_group_id: 'shaft-elev-a', is_public_start: true, is_active: true },
        { id: 'n-b1-a2-j1', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 18, y: 12, node_type: 'corridor', label: 'Sảnh thang máy Tầng 2', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b1-a2-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 18, y: 18, node_type: 'stairs', label: 'Cầu thang bộ A (Tầng 2)', room_id: 'obj-b1-a2-stair', connector_group_id: 'shaft-stair-a', is_public_start: false, is_active: true },
        { id: 'n-b1-a2-p201', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 10, y: 12, node_type: 'room_door', label: 'Cửa Phòng 201', room_id: 'obj-b1-a2-p201', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a2-p203', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 26, y: 12, node_type: 'room_door', label: 'Cửa Phòng 203', room_id: 'obj-b1-a2-p203', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a2-p207', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 34, y: 12, node_type: 'room_door', label: 'Cửa Phòng 207', room_id: 'obj-b1-a2-p207', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a2-wait', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 10, y: 18, node_type: 'landmark', label: 'Khu chờ Khoa Tim mạch', room_id: 'obj-b1-a2-wait', connector_group_id: null, is_public_start: true, is_active: true },
        // Alternate southern bypass corridor on Floor 2 so closing the main corridor still has an alternative route!
        { id: 'n-b1-a2-bypass', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', x: 26, y: 18, node_type: 'corridor', label: 'Hành lang phụ phía Nam Tầng 2', room_id: null, connector_group_id: null, is_public_start: false, is_active: true },
        // --- B1 Building A, Floor 3 ---
        { id: 'n-b1-a3-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', x: 18, y: 6, node_type: 'elevator', label: 'Thang máy A (Tầng 3)', room_id: 'obj-b1-a3-elev', connector_group_id: 'shaft-elev-a', is_public_start: true, is_active: true },
        { id: 'n-b1-a3-j1', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', x: 18, y: 12, node_type: 'corridor', label: 'Sảnh Tầng 3', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b1-a3-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', x: 18, y: 18, node_type: 'stairs', label: 'Cầu thang bộ A (Tầng 3)', room_id: 'obj-b1-a3-stair', connector_group_id: 'shaft-stair-a', is_public_start: false, is_active: true },
        { id: 'n-b1-a3-p302', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', x: 10, y: 12, node_type: 'room_door', label: 'Cửa Phòng 302', room_id: 'obj-b1-a3-p302', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-a3-p308', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', x: 28, y: 12, node_type: 'room_door', label: 'Cửa Phòng 308', room_id: 'obj-b1-a3-p308', connector_group_id: null, is_public_start: false, is_active: true },
        // --- B1 Building B, Floor 1 (Lab & Imaging) ---
        { id: 'n-b1-b1-bridge', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', x: 2, y: 10, node_type: 'connector', label: 'Cửa nối từ Tòa nhà A', room_id: null, connector_group_id: 'bridge-ab', is_public_start: true, is_active: true },
        { id: 'n-b1-b1-lab', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', x: 12, y: 10, node_type: 'room_door', label: 'Khu Xét nghiệm Trung tâm', room_id: 'obj-b1-b1-lab', connector_group_id: null, is_public_start: false, is_active: true },
        { id: 'n-b1-b1-er', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', x: 22, y: 10, node_type: 'room_door', label: 'Khu Cấp cứu & Chẩn đoán', room_id: 'obj-b1-b1-er', connector_group_id: null, is_public_start: false, is_active: true },
        // --- Branch b2 (Quận 3) Floor 1 ---
        { id: 'n-b2-a1-ent', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', x: 3, y: 11, node_type: 'entrance', label: 'Sảnh chính Quận 3', room_id: null, connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b2-a1-rec', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', x: 12, y: 11, node_type: 'landmark', label: 'Quầy lễ tân Quận 3', room_id: 'obj-b2-a1-rec', connector_group_id: null, is_public_start: true, is_active: true },
        { id: 'n-b2-a1-p101', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', x: 24, y: 11, node_type: 'room_door', label: 'Phòng khám Tổng quát Q3', room_id: 'obj-b2-a1-p101', connector_group_id: null, is_public_start: false, is_active: true },
    ];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const mkEdge = (id, mvId, branchId, fromId, toId, edgeType, wheelchair, explicitDist) => {
        const a = nodeById.get(fromId);
        const b = nodeById.get(toId);
        return {
            id,
            map_version_id: mvId,
            branch_id: branchId,
            from_node_id: fromId,
            to_node_id: toId,
            distance_meters: explicitDist ?? dist(a.x, a.y, b.x, b.y),
            edge_type: edgeType,
            is_bidirectional: true,
            is_open: true,
            closed_reason: '',
            wheelchair_accessible: wheelchair,
            is_restricted: false,
            restriction_note: '',
        };
    };
    const edges = [
        // B1 Floor 1 horizontal
        mkEdge('e-b1-a1-1', b1VerId, 'b1', 'n-b1-a1-ent', 'n-b1-a1-rec', 'corridor', true),
        mkEdge('e-b1-a1-2', b1VerId, 'b1', 'n-b1-a1-rec', 'n-b1-a1-j1', 'corridor', true),
        mkEdge('e-b1-a1-3', b1VerId, 'b1', 'n-b1-a1-j1', 'n-b1-a1-p105', 'corridor', true),
        mkEdge('e-b1-a1-4', b1VerId, 'b1', 'n-b1-a1-p105', 'n-b1-a1-p110', 'corridor', true),
        mkEdge('e-b1-a1-5', b1VerId, 'b1', 'n-b1-a1-p110', 'n-b1-a1-bridge', 'corridor', true),
        mkEdge('e-b1-a1-6', b1VerId, 'b1', 'n-b1-a1-j1', 'n-b1-a1-elev', 'corridor', true),
        mkEdge('e-b1-a1-7', b1VerId, 'b1', 'n-b1-a1-j1', 'n-b1-a1-stair', 'corridor', true),
        mkEdge('e-b1-a1-8', b1VerId, 'b1', 'n-b1-a1-rec', 'n-b1-a1-pharm', 'corridor', true),
        mkEdge('e-b1-a1-9', b1VerId, 'b1', 'n-b1-a1-stair', 'n-b1-a1-pharm', 'corridor', true),
        mkEdge('e-b1-a1-10', b1VerId, 'b1', 'n-b1-a1-stair', 'n-b1-a1-wc', 'corridor', true),
        // B1 Floor 2 horizontal (with bypass corridor)
        mkEdge('e-b1-a2-1', b1VerId, 'b1', 'n-b1-a2-elev', 'n-b1-a2-j1', 'corridor', true),
        mkEdge('e-b1-a2-2', b1VerId, 'b1', 'n-b1-a2-j1', 'n-b1-a2-stair', 'corridor', true),
        mkEdge('e-b1-a2-3', b1VerId, 'b1', 'n-b1-a2-j1', 'n-b1-a2-p201', 'corridor', true),
        mkEdge('e-b1-a2-4', b1VerId, 'b1', 'n-b1-a2-j1', 'n-b1-a2-p203', 'corridor', true),
        mkEdge('e-b1-a2-5', b1VerId, 'b1', 'n-b1-a2-p203', 'n-b1-a2-p207', 'corridor', true),
        mkEdge('e-b1-a2-6', b1VerId, 'b1', 'n-b1-a2-p201', 'n-b1-a2-wait', 'corridor', true),
        mkEdge('e-b1-a2-7', b1VerId, 'b1', 'n-b1-a2-wait', 'n-b1-a2-stair', 'corridor', true),
        mkEdge('e-b1-a2-8', b1VerId, 'b1', 'n-b1-a2-stair', 'n-b1-a2-bypass', 'corridor', true),
        mkEdge('e-b1-a2-9', b1VerId, 'b1', 'n-b1-a2-bypass', 'n-b1-a2-p203', 'corridor', true),
        // B1 Floor 3 horizontal
        mkEdge('e-b1-a3-1', b1VerId, 'b1', 'n-b1-a3-elev', 'n-b1-a3-j1', 'corridor', true),
        mkEdge('e-b1-a3-2', b1VerId, 'b1', 'n-b1-a3-j1', 'n-b1-a3-stair', 'corridor', true),
        mkEdge('e-b1-a3-3', b1VerId, 'b1', 'n-b1-a3-j1', 'n-b1-a3-p302', 'corridor', true),
        mkEdge('e-b1-a3-4', b1VerId, 'b1', 'n-b1-a3-j1', 'n-b1-a3-p308', 'corridor', true),
        // Vertical Connectors (Elevator & Stairs across Floors 1 <-> 2 <-> 3)
        mkEdge('e-b1-elev-12', b1VerId, 'b1', 'n-b1-a1-elev', 'n-b1-a2-elev', 'elevator', true, 6),
        mkEdge('e-b1-elev-23', b1VerId, 'b1', 'n-b1-a2-elev', 'n-b1-a3-elev', 'elevator', true, 6),
        mkEdge('e-b1-stair-12', b1VerId, 'b1', 'n-b1-a1-stair', 'n-b1-a2-stair', 'stairs', false, 8),
        mkEdge('e-b1-stair-23', b1VerId, 'b1', 'n-b1-a2-stair', 'n-b1-a3-stair', 'stairs', false, 8),
        // Building A <-> Building B indoor bridge
        mkEdge('e-b1-bridge-ab', b1VerId, 'b1', 'n-b1-a1-bridge', 'n-b1-b1-bridge', 'bridge', true, 12),
        mkEdge('e-b1-b1-1', b1VerId, 'b1', 'n-b1-b1-bridge', 'n-b1-b1-lab', 'corridor', true),
        mkEdge('e-b1-b1-2', b1VerId, 'b1', 'n-b1-b1-lab', 'n-b1-b1-er', 'corridor', true),
        // Branch b2 Floor 1
        mkEdge('e-b2-a1-1', 'mv-b2-v1', 'b2', 'n-b2-a1-ent', 'n-b2-a1-rec', 'corridor', true),
        mkEdge('e-b2-a1-2', 'mv-b2-v1', 'b2', 'n-b2-a1-rec', 'n-b2-a1-p101', 'corridor', true),
    ];
    const objects = [
        // === B1 Building A, Floor 1 ===
        { id: 'obj-b1-a1-corr', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'corridor', x: 2, y: 10, width: 37, height: 4, code: '', name: 'Hành lang chính Tầng 1', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 1 },
        { id: 'obj-b1-a1-wall1', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'wall', x: 1, y: 9.2, width: 14, height: 0.6, code: '', name: 'Tường ngăn Bắc-Tây', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 2 },
        { id: 'obj-b1-a1-ent', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'entrance', x: 1, y: 10, width: 3.5, height: 4, code: 'CONG-A', name: 'Cổng chính Tòa A', department: 'Tiếp đón', specialty_id: null, doctor_ids: [], service_tags: ['lối vào', 'sảnh chính'], description: 'Lối vào chính có đường dốc xe lăn.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-ent', sort_order: 3 },
        { id: 'obj-b1-a1-rec', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'reception', x: 6, y: 2, width: 9, height: 7, code: 'LT-01', name: 'Quầy tiếp nhận & Thanh toán', department: 'Tiếp nhận', specialty_id: null, doctor_ids: [], service_tags: ['đăng ký khám', 'lễ tân', 'thanh toán', 'bảo hiểm'], description: 'Đăng ký khám bệnh, xác nhận mã QR và thanh toán viện phí.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-rec', sort_order: 4 },
        { id: 'obj-b1-a1-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'elevator', x: 16, y: 2, width: 4, height: 4, code: 'TM-A', name: 'Thang máy A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['thang máy', 'xe lăn'], description: 'Thang máy hỗ trợ xe lăn đi Tầng 1–3.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-elev', sort_order: 5 },
        { id: 'obj-b1-a1-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'stairs', x: 16, y: 19, width: 4, height: 4, code: 'CT-A', name: 'Cầu thang bộ A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['cầu thang'], description: 'Cầu thang bộ kết nối Tầng 1–3.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-stair', sort_order: 6 },
        { id: 'obj-b1-a1-p105', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'room', x: 21, y: 2, width: 8, height: 7, code: 'P.105', name: 'Phòng khám Nội tổng quát 105', department: 'Nội tổng quát', specialty_id: 's2', doctor_ids: ['d2'], service_tags: ['nội tổng quát', 'khám sức khỏe', 'tiểu đường'], description: 'Phòng khám của BS. Nguyễn Văn Hùng.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-p105', sort_order: 7 },
        { id: 'obj-b1-a1-p110', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'room', x: 30, y: 2, width: 8, height: 7, code: 'P.110', name: 'Phòng khám Nhi khoa 110', department: 'Nhi khoa', specialty_id: 's4', doctor_ids: ['d4'], service_tags: ['nhi khoa', 'trẻ em', 'dinh dưỡng'], description: 'Phòng khám của BS. Phạm Thu Hà.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-p110', sort_order: 8 },
        { id: 'obj-b1-a1-pharm', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'pharmacy', x: 5, y: 19, width: 9, height: 4, code: 'NT-01', name: 'Nhà thuốc Bệnh viện', department: 'Dược', specialty_id: null, doctor_ids: [], service_tags: ['nhà thuốc', 'lĩnh thuốc', 'đơn thuốc'], description: 'Cấp phát thuốc theo đơn và tư vấn sử dụng thuốc.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-pharm', sort_order: 9 },
        { id: 'obj-b1-a1-wc', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'restroom', x: 25, y: 19, width: 6, height: 4, code: 'WC-1', name: 'Nhà vệ sinh Tầng 1', department: 'Tiện ích', specialty_id: null, doctor_ids: [], service_tags: ['nhà vệ sinh', 'wc', 'xe lăn'], description: 'Nhà vệ sinh Nam/Nữ và khu vực dành cho xe lăn.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a1-wc', sort_order: 10 },
        { id: 'obj-b1-a1-tech', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a1', object_type: 'restricted_area', x: 33, y: 16, width: 6, height: 7, code: 'KT-01', name: 'Phòng kỹ thuật (Khu vực hạn chế)', department: 'Kỹ thuật', specialty_id: null, doctor_ids: [], service_tags: [], description: 'Chỉ dành cho nhân viên kỹ thuật.', is_walkable: false, is_restricted: true, is_active: true, is_visible: true, entry_node_id: null, sort_order: 11 },
        // === B1 Building A, Floor 2 ===
        { id: 'obj-b1-a2-corr', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'corridor', x: 4, y: 10, width: 34, height: 4, code: '', name: 'Hành lang chính Tầng 2', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 1 },
        { id: 'obj-b1-a2-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'elevator', x: 16, y: 2, width: 4, height: 4, code: 'TM-A', name: 'Thang máy A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['thang máy', 'xe lăn'], description: 'Thang máy A Tầng 2.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-elev', sort_order: 2 },
        { id: 'obj-b1-a2-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'stairs', x: 16, y: 19, width: 4, height: 4, code: 'CT-A', name: 'Cầu thang bộ A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['cầu thang'], description: 'Cầu thang bộ A Tầng 2.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-stair', sort_order: 3 },
        { id: 'obj-b1-a2-p201', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'room', x: 5, y: 2, width: 9, height: 7, code: 'P.201', name: 'Phòng khám Tim mạch 201', department: 'Tim mạch', specialty_id: 's1', doctor_ids: ['d1'], service_tags: ['tim mạch', 'huyết áp', 'điện tim'], description: 'Phòng khám của BS. Trần Thị Bích Ngọc.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-p201', sort_order: 4 },
        { id: 'obj-b1-a2-p203', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'room', x: 22, y: 2, width: 8, height: 7, code: 'P.203', name: 'Phòng Siêu âm Tim 203', department: 'Tim mạch', specialty_id: 's1', doctor_ids: ['d7'], service_tags: ['tim mạch', 'siêu âm tim'], description: 'Phòng khám của BS. Vũ Đức Anh.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-p203', sort_order: 5 },
        { id: 'obj-b1-a2-p207', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'room', x: 31, y: 2, width: 8, height: 7, code: 'P.207', name: 'Phòng khám Tai Mũi Họng 207', department: 'Tai Mũi Họng', specialty_id: 's5', doctor_ids: ['d5'], service_tags: ['tai mũi họng', 'nội soi', 'viêm xoang'], description: 'Phòng khám của BS. Hoàng Quốc Bảo.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-p207', sort_order: 6 },
        { id: 'obj-b1-a2-wait', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a2', object_type: 'waiting_area', x: 5, y: 19, width: 9, height: 4, code: 'KC-2', name: 'Khu chờ Tầng 2', department: 'Khoa Tim mạch', specialty_id: 's1', doctor_ids: [], service_tags: ['khu chờ', 'ghế ngồi'], description: 'Khu vực ghế ngồi chờ khám Tầng 2.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a2-wait', sort_order: 7 },
        // === B1 Building A, Floor 3 ===
        { id: 'obj-b1-a3-corr', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', object_type: 'corridor', x: 4, y: 10, width: 32, height: 4, code: '', name: 'Hành lang Tầng 3', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 1 },
        { id: 'obj-b1-a3-elev', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', object_type: 'elevator', x: 16, y: 2, width: 4, height: 4, code: 'TM-A', name: 'Thang máy A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['thang máy', 'xe lăn'], description: 'Thang máy A Tầng 3.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a3-elev', sort_order: 2 },
        { id: 'obj-b1-a3-stair', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', object_type: 'stairs', x: 16, y: 19, width: 4, height: 4, code: 'CT-A', name: 'Cầu thang bộ A', department: 'Di chuyển', specialty_id: null, doctor_ids: [], service_tags: ['cầu thang'], description: 'Cầu thang bộ A Tầng 3.', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a3-stair', sort_order: 3 },
        { id: 'obj-b1-a3-p302', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', object_type: 'room', x: 5, y: 2, width: 9, height: 7, code: 'P.302', name: 'Phòng khám Da liễu 302', department: 'Da liễu', specialty_id: 's3', doctor_ids: ['d3'], service_tags: ['da liễu', 'dị ứng', 'mụn'], description: 'Phòng khám của BS. Lê Minh Châu.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a3-p302', sort_order: 4 },
        { id: 'obj-b1-a3-p308', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-a', floor_id: 'fl-b1-a3', object_type: 'room', x: 23, y: 2, width: 10, height: 7, code: 'P.308', name: 'Phòng Răng Hàm Mặt 308', department: 'Răng Hàm Mặt', specialty_id: 's6', doctor_ids: ['d6'], service_tags: ['răng hàm mặt', 'nha khoa'], description: 'Phòng khám của BS. Đỗ Thanh Tâm.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-a3-p308', sort_order: 5 },
        // === B1 Building B, Floor 1 ===
        { id: 'obj-b1-b1-corr', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', object_type: 'corridor', x: 1, y: 8, width: 25, height: 4, code: '', name: 'Hành lang Tòa B', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 1 },
        { id: 'obj-b1-b1-lab', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', object_type: 'lab', x: 8, y: 2, width: 8, height: 5.5, code: 'XN-01', name: 'Khu Xét nghiệm Trung tâm', department: 'Xét nghiệm', specialty_id: null, doctor_ids: [], service_tags: ['xét nghiệm', 'xét nghiệm máu', 'nước tiểu'], description: 'Lấy mẫu xét nghiệm máu và sinh hóa.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-b1-lab', sort_order: 2 },
        { id: 'obj-b1-b1-er', map_version_id: b1VerId, branch_id: 'b1', building_id: 'bld-b1-b', floor_id: 'fl-b1-b1', object_type: 'emergency', x: 18, y: 2, width: 8, height: 5.5, code: 'CC-01', name: 'Khu Cấp cứu & Chẩn đoán hình ảnh', department: 'Cấp cứu', specialty_id: null, doctor_ids: [], service_tags: ['cấp cứu', 'x-quang', 'siêu âm'], description: 'Tiếp nhận cấp cứu 24/7 và chụp X-quang.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b1-b1-er', sort_order: 3 },
        // === Branch b2 (Quận 3) Floor 1 ===
        { id: 'obj-b2-a1-corr', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', object_type: 'corridor', x: 2, y: 9, width: 29, height: 4, code: '', name: 'Hành lang chính Quận 3', department: '', specialty_id: null, doctor_ids: [], service_tags: [], description: '', is_walkable: true, is_restricted: false, is_active: true, is_visible: true, entry_node_id: null, sort_order: 1 },
        { id: 'obj-b2-a1-rec', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', object_type: 'reception', x: 8, y: 2, width: 8, height: 6, code: 'LT-Q3', name: 'Quầy lễ tân Quận 3', department: 'Tiếp nhận', specialty_id: null, doctor_ids: [], service_tags: ['lễ tân', 'đăng ký'], description: 'Quầy tiếp nhận chi nhánh Quận 3.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b2-a1-rec', sort_order: 2 },
        { id: 'obj-b2-a1-p101', map_version_id: 'mv-b2-v1', branch_id: 'b2', building_id: 'bld-b2-a', floor_id: 'fl-b2-a1', object_type: 'room', x: 20, y: 2, width: 9, height: 6, code: 'P.Q3-101', name: 'Phòng khám Tổng quát Q3', department: 'Nội tổng quát', specialty_id: 's2', doctor_ids: [], service_tags: ['nội tổng quát'], description: 'Phòng khám tổng quát chi nhánh Quận 3.', is_walkable: false, is_restricted: false, is_active: true, is_visible: true, entry_node_id: 'n-b2-a1-p101', sort_order: 3 },
    ];
    const qrLocations = [
        {
            id: 'qr-b1-lobby',
            map_version_id: b1VerId,
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_id: 'fl-b1-a1',
            node_id: 'n-b1-a1-ent',
            qr_code: (0, indoor_routing_1.buildIndoorQrCode)('b1', 'qr-b1-lobby'),
            label: 'Sảnh chính Tòa nhà A (Tầng 1)',
            location_hint: 'Cột thông tin ngay cửa chính ra vào',
            is_active: true,
            created_at: ts,
        },
        {
            id: 'qr-b1-elev1',
            map_version_id: b1VerId,
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_id: 'fl-b1-a1',
            node_id: 'n-b1-a1-elev',
            qr_code: (0, indoor_routing_1.buildIndoorQrCode)('b1', 'qr-b1-elev1'),
            label: 'Trước Thang máy A (Tầng 1)',
            location_hint: 'Bảng chỉ dẫn cạnh nút bấm thang máy',
            is_active: true,
            created_at: ts,
        },
        {
            id: 'qr-b1-f2-hall',
            map_version_id: b1VerId,
            branch_id: 'b1',
            building_id: 'bld-b1-a',
            floor_id: 'fl-b1-a2',
            node_id: 'n-b1-a2-j1',
            qr_code: (0, indoor_routing_1.buildIndoorQrCode)('b1', 'qr-b1-f2-hall'),
            label: 'Sảnh Thang máy Tầng 2 (Khoa Tim mạch)',
            location_hint: 'Đối diện cửa thang máy Tầng 2',
            is_active: true,
            created_at: ts,
        },
        {
            id: 'qr-b2-lobby',
            map_version_id: 'mv-b2-v1',
            branch_id: 'b2',
            building_id: 'bld-b2-a',
            floor_id: 'fl-b2-a1',
            node_id: 'n-b2-a1-ent',
            qr_code: (0, indoor_routing_1.buildIndoorQrCode)('b2', 'qr-b2-lobby'),
            label: 'Sảnh chính Chi nhánh Quận 3',
            location_hint: 'Ngay cửa vào chi nhánh Quận 3',
            is_active: true,
            created_at: ts,
        },
    ];
    const changeHistory = [
        {
            id: 'ich-init-b1',
            branch_id: 'b1',
            map_version_id: b1VerId,
            action: 'publish_map',
            actor_id: 'u-admin',
            actor_name: 'Quản trị hệ thống',
            summary: 'Xuất bản phiên bản sơ đồ v1 cho ClinicCare Quận 1 (Tòa A 3 tầng + Tòa B 1 tầng).',
            created_at: ts,
        },
        {
            id: 'ich-init-b2',
            branch_id: 'b2',
            map_version_id: 'mv-b2-v1',
            action: 'publish_map',
            actor_id: 'u-admin',
            actor_name: 'Quản trị hệ thống',
            summary: 'Xuất bản phiên bản sơ đồ v1 cho ClinicCare Quận 3.',
            created_at: ts,
        },
    ];
    return {
        buildings,
        floors,
        mapVersions,
        objects,
        nodes,
        edges,
        qrLocations,
        changeHistory,
    };
}
