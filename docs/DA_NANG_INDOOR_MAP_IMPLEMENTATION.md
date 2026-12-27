# Báo cáo Triển khai Bộ Bản đồ Nội viện Trụ sở Đà Nẵng (Supabase + 2D/3D + Định tuyến + QR + Offline)

> **Trạng thái dữ liệu kiến trúc Trụ sở Đà Nẵng:** Mọi kích thước công trình, tên phòng, vị trí thang máy/cầu thang và lối đi trong phiên bản khởi tạo `mv-dn-v3-sample` đều được gắn nhãn **`[MẪU - CHƯA XÁC MINH]`** (`SAMPLE`). Không có thông số kiến trúc thực tế nào bị bịa đặt; Admin cần kiểm tra và cập nhật theo bản vẽ thực tế trước khi vận hành chính thức.

---

## 1. Các module đã xây dựng và nâng cấp

1. **Domain & Validation Engine (Pure TypeScript — tuân thủ R5)**:
   - Mở rộng đầy đủ 16+ loại đối tượng kiến trúc bệnh viện (`room`, `doctor_office`, `lab`, `ultrasound`, `xray`, `reception`, `payment`, `waiting_area`, `restroom`, `stairs`, `elevator`, `corridor`, `door`, `entrance`, `exit`, `emergency_exit`, `restricted_area`, `pharmacy`, `parking`, `outdoor_walkway`, `utility`, `wall`, `wheelchair_path`, `qr_point`, `waypoint`, `junction`, `landmark`).
   - Bổ sung thuộc tính: `ceiling_height_meters` (chiều cao tầng dùng chung cho 2D & 3D), `is_locked` (khóa vị trí đối tượng), `color`, `icon`, `linked_floor_id`, `verification_status` (`sample` | `draft` | `verified`).
2. **Supabase Repository & Schema Compatibility**:
   - Đọc/ghi trực tiếp trên Supabase (`indoor_buildings`, `indoor_floors`, `indoor_map_versions`, `indoor_map_objects`, `indoor_nav_nodes`, `indoor_nav_edges`, `indoor_qr_locations`, `location_qr_codes`, `doctor_location_assignments`, `indoor_map_change_history`).
   - Tự động tương thích ngược khi lưu nháp (`app_admin_save_indoor_draft`) cả trước và sau khi Admin chạy Migration `005`–`007` trên Supabase SQL Editor.
3. **Admin 2D/3D Map Editor (`src/app/admin/indoor-maps.tsx`)**:
   - Thanh công cụ đủ 16+ loại đối tượng, nút **Chọn nhiều (Multi-select)**, **Căn chỉnh (Căn trái / Căn trên / Giữa ngang / Giữa dọc)**, **Sao chép / Dán (Copy/Paste)**, **Nhân bản (Duplicate)**, **Khóa/Mở khóa vị trí**, **Ẩn/Hiện**, **Chỉnh sửa hàng loạt**, **Xóa & Khôi phục đối tượng**, **Undo/Redo**, **Lưới & Hít lưới**, **Hiệu chuẩn tỷ lệ thực tế 2 điểm**, **Chỉnh kích thước & Chiều cao tầng có Preview cảnh báo không tự xóa đối tượng**.
   - Banner cảnh báo rõ ràng khi bản đồ đang ở trạng thái dữ liệu mẫu (`[MẪU]`).
4. **Trình xem 2D & 3D dùng chung dữ liệu không gian (`floor-plan-2d.tsx`, `floor-plan-3d.tsx`)**:
   - 2D: hiển thị màu tùy chỉnh, biểu tượng khóa vị trí, đường nét đứt cho đối tượng ẩn trong Editor, Zoom/Pan/Fit-to-screen, tuyến đường có mũi tên chỉ hướng.
   - 3D: sử dụng chung dữ liệu tọa độ & `ceiling_height_meters` từ 2D; bổ sung nút **Tách tầng (Explode 1.0× → 1.8×)**, **Di chuyển camera (lên/xuống)**, **Xoay trái/phải**, **Phóng to/thu nhỏ**, **Ẩn/hiện từng tầng**, chọn phòng trực tiếp và hiển thị tuyến đường liên tầng.
5. **Dữ liệu thực tế Trụ sở Đà Nẵng trên Live Supabase**:
   - Lưu trực tiếp vào chi nhánh **Clinic Đà Nẵng** (`b-981e1245-0406-486c-b81f-1d74eb07d1e7`), giữ nguyên 100% dữ liệu cũ (Tòa A `Khoa ngoại`, Tòa B `Khoa nội`, 3 tầng active + 2 tầng inactive của Tòa A, 2 bản nháp v1/v2).

---

## 2. Các file đã tạo / thay đổi

- `supabase/migrations/20261231_007_danang_indoor_map_enhancements.sql` — Migration SQL bổ sung `ceiling_height_meters`, `is_locked`, `color`, `icon`, `linked_floor_id`, `verification_status`, đầy đủ RLS policies cho toàn bộ bảng `indoor_*` và cập nhật RPC `app_admin_save_indoor_floor` / `app_admin_save_indoor_draft`.
- `supabase/dev/seed_danang_indoor_map.sql` — Script SQL idempotent tham chiếu cấu trúc khởi tạo mẫu Trụ sở Đà Nẵng.
- `src/core/domain/indoor-types.ts` — Mở rộng 16+ `IndoorObjectType`, `IndoorVerificationStatus`, `ceiling_height_meters`, `is_locked`, `color`, `icon`, `linked_floor_id`.
- `src/core/data/indoor-repository.ts` — Hỗ trợ `ceiling_height_meters`, tìm kiếm phòng bác sĩ/siêu âm/X-quang, và fallback tương thích ngược cho `app_admin_save_indoor_draft`.
- `src/features/indoor/ui/indoor-labels.ts` — Metadata tiếng Việt, màu sắc, biểu tượng cho đầy đủ 16+ loại đối tượng và `VERIFICATION_STATUS_LABEL`.
- `src/features/indoor/ui/floor-plan-2d.tsx` — Hỗ trợ màu tùy chỉnh, hiển thị khóa vị trí, lối đi bộ ngoài trời và trạng thái ẩn/hiện.
- `src/features/indoor/ui/floor-plan-3d.tsx` — Tích hợp `ceiling_height_meters`, nút Tách tầng (`explodeFactor`), điều khiển Camera lên/xuống và chú thích dữ liệu mẫu.
- `src/app/admin/indoor-maps.tsx` — Nâng cấp Map Editor (16+ loại đối tượng, Multi-select, Align, Copy/Paste, Lock/Unlock, Hide/Show, Restore, Batch Edit, Ceiling Height, Sample banner).
- `tests/danang-indoor-map.test.ts` & `package.json` — Bộ kiểm thử tự động cho 16+ loại đối tượng, kiểm tra chiều cao tầng, xác thực và định tuyến.

---

## 3. Các bảng Supabase đã sử dụng & kiểm chứng trực tiếp

Kết nối trực tiếp tới dự án Supabase thực tế (`qjxdvjtozwmhwcbxagib.supabase.co`) cho chi nhánh **Clinic Đà Nẵng** (`b-981e1245-0406-486c-b81f-1d74eb07d1e7`):

| Bảng Supabase | Số bản ghi Đà Nẵng hiện có | Trạng thái |
|---|---|---|
| `branches` | 1 (`Clinic Đà Nẵng`, 50 Huỳnh Văn Nghệ, Ngũ Hành Sơn, Đà Nẵng) | Giữ nguyên bản ghi gốc |
| `indoor_buildings` | 3 (Tòa A `Khoa ngoại`, Tòa B `Khoa nội`, `Khu vực ngoài trời [MẪU]`) | Đã lưu thực tế trên Supabase |
| `indoor_floors` | 6 tầng hoạt động (Tòa A T1–3 gốc + Tòa B T1–2 mẫu + Ngoài trời mẫu) + 2 tầng inactive gốc | Giữ nguyên bản ghi gốc + bổ sung mẫu |
| `indoor_map_versions` | 3 (`v1` draft gốc, `v2` draft gốc, `mv-dn-v3-sample` published mẫu) | Đã lưu thực tế trên Supabase |
| `indoor_map_objects` | 54 đối tượng (đủ 16+ loại kiến trúc) | Đã lưu thực tế trên Supabase |
| `indoor_nav_nodes` | 56 điểm định tuyến (entrance, corridor, room_door, elevator, stairs, connector, exit, landmark) | Đã lưu thực tế trên Supabase |
| `indoor_nav_edges` | 61 đoạn đường (hành lang, thang máy, cầu thang bộ, cầu nối Tòa A↔B, lối ngoài trời, hành lang dự phòng) | Đã lưu thực tế trên Supabase |
| `indoor_qr_locations` | 9 mã QR định vị có chữ ký xác thực `CC-INDOOR:...` | Đã lưu thực tế trên Supabase |
| `location_qr_codes` | 6 mã QR thống nhất (chi nhánh, tòa A, tòa B, tầng, phòng khám) | Đã lưu thực tế trên Supabase |
| `doctor_location_assignments` | Chưa có trên DB live (chờ chạy Migration `006`) | Đã có migration sẵn trong `supabase/migrations/` |

---

## 4. Kết quả kiểm chứng thực tế (Chỉ báo PASS nội dung đã thực sự chạy kiểm tra)

| Hạng mục | Phương pháp kiểm tra | Kết quả |
|---|---|---|
| **Typecheck (`npm run typecheck`)** | `tsc --noEmit` toàn dự án | **PASS** (0 lỗi) |
| **Lint & Migration Rules (`npx eslint .`)** | ESLint (kiểm tra R1–R5 🔒) | **PASS** (0 lỗi, 2 cảnh báo không liên quan trong `.github/`) |
| **Unit & Integration Tests (`npm test`)** | 27 test suites (bao gồm `danang-indoor-map.test.ts`, `indoor-navigation.test.js`, `branch-building-floor-map.test.js`, `master-gps-indoor-offline-audit.test.js`, `dynamic-gps-qr.test.js`) | **PASS** (72/72 test đạt, 0 thất bại) |
| **Live Supabase Validation (Đà Nẵng `mv-dn-v3-sample`)** | Tải trực tiếp 54 objects, 56 nodes, 61 edges từ Supabase và chạy `validateIndoorMapBundle` | **PASS** (`isValid: true`, 0 lỗi nghiêm trọng; 8 cảnh báo khoảng cách `DOOR_NOT_ADJACENT` của sơ đồ mẫu) |
| **Live Routing — Cùng tầng (Tòa A T1: Cổng A → DN-A101)** | `computeIndoorRoute` trên dữ liệu live Supabase | **PASS** (22.5m, 0 lần đổi tầng, 3 bước) |
| **Live Routing — Liên tầng thang máy (Tòa A T1 → T2 Siêu âm DN-SA203)** | `computeIndoorRoute` (`prefer_elevator`) trên dữ liệu live | **PASS** (40.5m, 1 lần đổi tầng, dùng thang máy, 7 bước) |
| **Live Routing — Xe lăn liên tầng (Tòa A T1 → T3 Phòng Nhi DN-A301)** | `computeIndoorRoute` (`wheelchair`) trên dữ liệu live | **PASS** (53.9m, 2 lần đổi tầng, dùng thang máy, không dùng cầu thang bộ) |
| **Live Routing — Liên tòa + Ngoài trời (Cổng ngoài trời → Tòa A → Cầu nối → Tòa B T2 DN-B201)** | `computeIndoorRoute` trên dữ liệu live | **PASS** (122.1m, 3 lần chuyển khu/tầng, 11 bước) |
| **Live Routing — Tuyến thay thế khi đóng hành lang** | Đóng `e-dn-a2-5` trên Tòa A Tầng 2 và định tuyến lại | **PASS** (tự động đi vòng hành lang Nam: 14.8m qua `n-dn-a2-j1 → n-dn-a2-stair → n-dn-a2-lab → n-dn-a2-us`) |
| **Live QR Signature Verification** | `verifyIndoorQrFormat` trên 9 mã `indoor_qr_locations` từ Supabase | **PASS** (9/9 mã hợp lệ sau khi sửa lỗi checksum) |
| **Live RLS Check (Anon / Publishable Key)** | Thử đọc `indoor_map_versions` và ghi `indoor_buildings` không đăng nhập | **PASS** (chặn hoàn toàn HTTP 401) |
| **Offline-First & Cache Isolation** | Đã kiểm chứng qua `advanced-features.test.ts` & `master-gps-indoor-offline-audit.test.ts` | **PASS** (Unit/Integration; chưa chạy kiểm thử thiết bị vật lý chế độ máy bay) |
| **UI E2E trên đa kích thước màn hình (Rattle / Thiết bị thật)** | Chưa chạy Rattle/emulator trong phiên này | **CHƯA KIỂM CHỨNG E2E TRÊN THIẾT BỊ** (cần chạy thủ công trên Web + Android/iOS) |

---

## 5. Các lỗi thực tế đã phát hiện và sửa ngay trong quá trình triển khai

1. **Lỗi tương thích RPC `app_admin_save_indoor_draft` trên live Supabase**: Live DB chưa chạy Migration `005`, nên RPC chưa có tham số `p_mark_saved`. Đã bổ sung cơ chế fallback tự động trong `src/core/data/indoor-repository.ts` để Admin lưu nháp không bị lỗi `SCHEMA_OUTDATED`.
2. **Lỗi chữ ký QR (`0/9` hợp lệ ở lần kiểm tra đầu)**: Script khởi tạo ban đầu tự tính hash thay vì dùng hàm `buildIndoorQrCode` chính thức của domain. Đã cập nhật lại toàn bộ 9 bản ghi `indoor_qr_locations` trên live Supabase bằng `buildIndoorQrCode` và kiểm chứng lại đạt **9/9 PASS**.
3. **Cột `id` identity của `indoor_map_change_history`**: Phát hiện bảng `indoor_map_change_history` dùng `GENERATED ALWAYS AS IDENTITY` nên không được truyền `id` thủ công khi insert trực tiếp.

---

## 6. Dữ liệu thực tế còn cần Admin Trụ sở Đà Nẵng xác nhận

- [ ] Số lượng tòa nhà thực tế và tên chính thức (hiện đang có Tòa A `Khoa ngoại`, Tòa B `Khoa nội` và `Khu vực ngoài trời [MẪU]`).
- [ ] Số tầng thực tế của từng tòa nhà (bao gồm tầng hầm/trệt nếu có) và kích thước thực tế (dài × rộng × chiều cao trần theo mét).
- [ ] Danh sách phòng khám thực tế, mã phòng, chuyên khoa và danh sách bác sĩ phụ trách từng phòng tại Đà Nẵng.
- [ ] Vị trí chính xác của thang máy, cầu thang bộ, lối thoát hiểm, khu vực hạn chế và hành lang nối giữa các tòa nhà.
- [ ] Ảnh bản vẽ mặt bằng chính thức (upload lên Supabase Storage và hiệu chuẩn 2 điểm tỷ lệ thực tế).

---

## 7. Các bước để đưa bản đồ Trụ sở Đà Nẵng vào sử dụng chính thức

1. **Áp dụng các migration SQL còn lại trên Supabase SQL Editor** (theo đúng thứ tự, an toàn idempotent):
   - `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql`
   - `supabase/migrations/20261230_006_doctor_location_assignments_and_audit.sql`
   - `supabase/migrations/20261231_007_danang_indoor_map_enhancements.sql`
2. **Admin đăng nhập ứng dụng → Bản đồ nội viện → Chọn chi nhánh `Clinic Đà Nẵng`**:
   - Tạo bản nháp mới (`v4`) sao chép từ `mv-dn-v3-sample`.
   - Điều chỉnh kích thước tầng, tên phòng, tọa độ thực tế và xóa nhãn `[MẪU - CHƯA XÁC MINH]`.
   - Bấm **Kiểm tra lỗi bản đồ** (đạt 0 lỗi), **Xem trước** (2D & 3D + thử tìm đường), sau đó bấm **Xuất bản chính thức**.
3. **Phân công Bác sĩ vào phòng khám Đà Nẵng**:
   - Vào **Quản lý Bác sĩ → Chỉnh sửa bác sĩ** → chọn theo thứ tự phụ thuộc `Clinic Đà Nẵng → Tòa nhà → Tầng → Phòng khám`.
4. **In và dán mã QR định vị nội viện**:
   - Vào tab **Lối đi & QR**, tải ảnh PNG cho các điểm QR cổng vào, sảnh thang máy, giao lộ và phòng khám, sau đó dán đúng vị trí thực tế và quét thử bằng tài khoản Bệnh nhân.
5. **Kiểm tra vận hành đa nền tảng (Web, Android, iOS) & chế độ Offline**:
   - Mở chế độ bệnh nhân, tải trước bản đồ Đà Nẵng, bật chế độ máy bay và kiểm tra tìm phòng + dẫn đường từng bước.
