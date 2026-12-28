-- =====================================================================
-- Reproducible Idempotent Seed: Da Nang Branch Indoor Map (SAMPLE / DRAFT)
-- Target Branch: Clinic Đà Nẵng (b-981e1245-0406-486c-b81f-1d74eb07d1e7)
--
-- IMPORTANT:
-- - Preserves all existing buildings (Khoa ngoại A, Khoa nội B), existing
--   Building A floors (Tầng Sảnh, Phòng khám, Tầng Khám, and inactive floors),
--   and existing drafts (v1, v2).
-- - Adds Outdoor Zone (OUT), Building B Floors 1-2, and a complete routable
--   v3 map clearly marked [MẪU - CHƯA XÁC MINH] for Admin verification.
-- - Safe to re-run (uses ON CONFLICT DO NOTHING).
-- =====================================================================

BEGIN;

INSERT INTO public.indoor_buildings (id, branch_id, code, name, zone_name, description, sort_order, is_active)
VALUES (
  'bld-dn-outdoor-sample',
  'b-981e1245-0406-486c-b81f-1d74eb07d1e7',
  'OUT',
  'Khu vực ngoài trời [MẪU]',
  'Khuôn viên ngoài trời',
  '[MẪU - CHƯA XÁC MINH] Cổng vào, bãi đỗ xe, lối đi bộ và điểm tiếp đón ngoài trời Trụ sở Đà Nẵng.',
  3,
  TRUE
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.indoor_floors (id, branch_id, building_id, floor_number, name, width_meters, height_meters, sort_order, is_active)
VALUES
  ('fl-dn-b1-sample', 'b-981e1245-0406-486c-b81f-1d74eb07d1e7', 'bld-453b7c24-3fbf-468f-bca2-4b0e71afc2d4', 1, 'Tầng 1 - Khoa Nội [MẪU]', 32, 22, 1, TRUE),
  ('fl-dn-b2-sample', 'b-981e1245-0406-486c-b81f-1d74eb07d1e7', 'bld-453b7c24-3fbf-468f-bca2-4b0e71afc2d4', 2, 'Tầng 2 - Chuyên khoa Nội [MẪU]', 32, 22, 2, TRUE),
  ('fl-dn-out0-sample', 'b-981e1245-0406-486c-b81f-1d74eb07d1e7', 'bld-dn-outdoor-sample', 0, 'Khuôn viên ngoài trời [MẪU]', 44, 24, 0, TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.indoor_map_versions (id, branch_id, version_number, status, title, notes, created_by, published_by, published_at)
VALUES (
  'mv-dn-v3-sample',
  'b-981e1245-0406-486c-b81f-1d74eb07d1e7',
  3,
  'published',
  '[MẪU KHỞI TẠO - CẦN XÁC MINH] Sơ đồ nội viện Trụ sở Đà Nẵng v3',
  'Cấu trúc mẫu khởi tạo gồm Khu vực ngoài trời, Tòa nhà A (Tầng 1-3) và Tòa nhà B (Tầng 1-2). Mọi kích thước, vị trí phòng và lối đi là dữ liệu SAMPLE cần Admin xác minh theo bản vẽ kiến trúc thực tế.',
  '394be5d1-0890-4c6f-b58c-84ab273d3c33',
  '394be5d1-0890-4c6f-b58c-84ab273d3c33',
  NOW()
) ON CONFLICT (id) DO NOTHING;

COMMIT;
