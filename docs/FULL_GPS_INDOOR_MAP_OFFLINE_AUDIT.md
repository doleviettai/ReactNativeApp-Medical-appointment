# BÁO CÁO AUDIT, SỬA LỖI VÀ KIỂM THỬ TOÀN DIỆN: GPS, BẢN ĐỒ NỘI VIỆN, TÒA NHÀ/TẦNG, PHÂN CÔNG BÁC SĨ & OFFLINE-FIRST

- **Ngày thực hiện:** 2026-12-28
- **Dự án:** Medical Appointment (`Expo SDK 58` + `TypeScript` + `expo-router` + `Supabase`)
- **Tuân thủ quy tắc dự án:** R1–R15 (`docs/MIGRATION_RULES.md`) — 0 lỗi TypeScript, 0 lỗi/cảnh báo ESLint trên `src/` và `tests/`.
- **Quy ước trạng thái:** `PASS` (đã chạy và đạt), `FAIL` (đã chạy và không đạt), `FIXED` (đã phát hiện và sửa), `BLOCKED` (bị chặn do môi trường/quyền/tương thích), `NOT TESTED` (chưa thực hiện).

---

## 1. Những lỗi tìm thấy

1. **Lỗi SQL Supabase `23505` khi tạo unique index `idx_indoor_floors_building_code`** (`FIXED` trong SQL migration; `BLOCKED` thực thi trực tiếp do môi trường không có Management API token).
2. **Lỗi khóa cứng ô nhập thông số bản đồ (không thể xóa `10m` để nhập `20m`)** trong `src/app/admin/indoor-maps.tsx` (`FIXED`).
3. **Thiếu kiểm tra giới hạn phạm vi bản đồ (bao gồm bounding box sau khi xoay `rotation_deg`)** khi chỉnh sửa đối tượng, nudge tọa độ và khi đặt/di chuyển node (`FIXED`).
4. **Thiếu công cụ thiết lập lại kích thước tổng thể bản đồ tầng (Floor Resize) có preview và cảnh báo đối tượng nằm ngoài biên** mà không tự xóa phòng/node/edge (`FIXED`).
5. **Thiếu chức năng Sửa (Edit) tầng** trong danh sách tầng của `src/app/admin/indoor-maps.tsx` (`FIXED`).
6. **Lỗi ghi đè số liệu phụ thuộc (`doctors: 0, appointments: 0`)** ở chế độ remote trong `adminCheckBuildingDependencies` và `adminCheckFloorDependencies` (`src/core/data/indoor-repository.ts`), và thiếu đếm `location_qr_codes` / `doctor_location_assignments` trong RPC SQL (`FIXED`).
7. **Form Bác sĩ (`src/app/admin/doctor-form.tsx`) chỉ có ô nhập text tự do cho phòng**, chưa có luồng chọn phân cấp `Chi nhánh → Tòa nhà → Tầng (có bản đồ đã publish) → Phòng hoạt động trên sơ đồ` và chưa hỗ trợ phân công nhiều địa điểm (`FIXED`).
8. **Lỗi Offline-First khi tải bản đồ nội viện ở chế độ Supabase (`src/core/data/indoor-repository.ts`)**: `getPublishedIndoorMap` gọi `await sync(['branches'])` trước `loadPublishedBundle()`, khiến lỗi `NETWORK_ERROR` bị ném ra trước khi rơi vào cache offline `savedMaps[branchId]` (`FIXED`).
9. **Thiếu pre-warm bản đồ nội viện trong `fetchPatientOfflineBundle` / `fetchDoctorOfflineBundle`** (`FIXED`).
10. **Kiểm tra hợp lệ tuyến đường đang đi (`checkActiveRouteValidity`) chưa phát hiện trường hợp tầng/tòa nhà trên tuyến bị tạm ngưng** và lỗi không tìm thấy đường chưa trả về danh sách điểm xuất phát gợi ý `suggestedStarts` (`FIXED`).
11. **Phân loại mức độ kiểm tra hình học (`validateIndoorMapBundle`)** mới chỉ có `error`/`warning`, chưa có `info`, chưa kiểm tra rotated AABB, chưa kiểm tra tỷ lệ `pixels_per_meter`/`grid_size_meters` và khoảng cách cửa phòng `entry_node` (`FIXED`).

---

## 2. Nguyên nhân từng lỗi

- **Lỗi SQL `23505`:** Kiểm tra trực tiếp cơ sở dữ liệu Supabase thực tế cho thấy bảng `indoor_floors` hiện có 5 bản ghi (chưa có cột `code` vì Migration 005 bị rollback), trong đó tòa nhà `bld-c379db55-cab1-4c78-af82-216dabc2da6d` có **2 cặp trùng `floor_number`**:
  - Cặp `F1` (`floor_number = 1`): `fl-e95d7101-e5c0-4ebf-aca1-c70f070be14d` ("Tầng Hầm", `is_active = false`, 0 phụ thuộc) và `fl-4c7f7ac0-6ecc-424e-b97e-78e2624e4760` ("Tầng Sảnh", `is_active = true`, 0 phụ thuộc) → **Trường hợp B (2 tầng khác nhau về nghiệp vụ)**.
  - Cặp `F3` (`floor_number = 3`): `fl-e55ade31-5941-4851-a210-7563efc7297d` ("Tầng 3", `is_active = false`, **có 1 bản ghi `location_qr_codes`**) và `fl-c45b74fb-f9f4-4b07-b2a4-8f441002d26a` ("Tầng Khám", `is_active = true`, 0 phụ thuộc) → **Trường hợp B (khác tên & có QR phụ thuộc)**.
  - Migration 005 cũ gán đồng loạt `F1`, `F3` cho cả 2 bản ghi và tạo index bằng `upper(code)` (chưa `TRIM`) nên đụng `23505`.
- **Lỗi khóa cứng ô nhập kích thước:** `TextField` gắn trực tiếp `value={String(metersToUnit(selectedObject.width, measureUnit))}` và chỉ gọi `updateSelectedObject` khi `Number(v) > 0`. Khi Admin xóa hết để nhập giá trị mới, `Number("") === 0` bị bỏ qua nên input lập tức bật lại giá trị cũ.
- **Lỗi Offline Indoor Map:** `sync(['branches'])` không bọc `try/catch` cho `NETWORK_ERROR` trước khi gọi `loadPublishedBundle(branchId)`.
- **Thiếu phân công Bác sĩ theo bản đồ:** `doctors` chỉ lưu `branch_id` + `room` dạng chuỗi; chưa có bảng `doctor_location_assignments` và logic lọc phòng hoạt động + tiếp cận được trên bản đồ đã publish.

---

## 3. Những file đã sửa / tạo mới

### SQL Migrations
- `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql` — Sửa backfill mã tầng không xóa dữ liệu, tự động phân biệt mã trùng + ghi lịch sử `indoor_map_change_history`, tạo unique index chuẩn `UPPER(TRIM(code))`, bổ sung đếm `location_qr_codes`/`doctor_location_assignments`/`appointments` trong RPC kiểm tra phụ thuộc.
- `supabase/migrations/20261230_006_doctor_location_assignments_and_audit.sql` — Tạo mới: mở rộng `doctors` (`building_id`, `floor_id`, `room_object_id`), tạo bảng `doctor_location_assignments`, trigger ràng buộc phân cấp, RLS, RPC `app_admin_save_doctor_assignment` & `app_admin_delete_doctor_assignment`.

### Pure TypeScript Domain & Data (`src/core` — tuân thủ R5)
- `src/core/domain/indoor-types.ts` — Thêm severity `'info'`, `infoCount`, các mã lỗi hình học mới (`INVALID_SCALE`, `DOOR_NOT_ADJACENT`, `MAP_SUMMARY_INFO`), và `suggestedStarts` cho `IndoorRouteResult`.
- `src/core/domain/indoor-measurement.ts` — Thêm `computeRotatedAABB`, `validateObjectWithinFloorBounds`, `validateNodeWithinFloorBounds`, `previewFloorResize`.
- `src/core/domain/indoor-validation.ts` — Kiểm tra rotated AABB, tỷ lệ `pixels_per_meter`/`grid_size_meters`, khoảng cách cửa phòng `DOOR_NOT_ADJACENT`, và tổng hợp `INFO`.
- `src/core/domain/indoor-routing.ts` — Bổ sung `suggestedStarts`, chặn phòng `is_restricted`, và kiểm tra tầng/tòa nhà tạm ngưng trong `checkActiveRouteValidity`.
- `src/core/domain/doctor-assignment-rules.ts` — Tạo mới: các hàm lọc & xác thực phân cấp `Branch → Building → Floor (Published Map) → Active Routable Room` và `detectClosedAssignedRooms`.
- `src/core/domain/types.ts` — Bổ sung `building_id`, `floor_id`, `room_object_id` vào `Doctor`/`DoctorInput`, thêm `DoctorLocationAssignment` và audit actions.
- `src/core/data/indoor-repository.ts` — Sửa fallback offline cho `getPublishedIndoorMap`, giữ nguyên số liệu phụ thuộc từ RPC remote, bổ sung CRUD `listDoctorLocationAssignments`, `adminSaveDoctorLocationAssignment`, `adminDeleteDoctorLocationAssignment`.
- `src/core/data/admin-repository.ts` — Lưu `branch_id`, `building_id`, `floor_id`, `room_object_id` khi lưu bác sĩ và thu hồi QR phòng khi đổi chi nhánh/phòng.
- `src/core/data/offline-repository.ts` — Pre-warm `getPublishedIndoorMap` khi đồng bộ bundle offline cho Patient và Doctor.
- `src/core/data/remote.ts` & `src/core/data/mock-db.ts` — Hỗ trợ đồng bộ bảng `doctor_location_assignments` (`optional: true` tương thích cả trước & sau Migration 006).

### Hooks & UI (`src/features`, `src/app`)
- `src/features/admin/model/forms.ts` — Mở rộng `DoctorDraft` & `toDoctorInput` với `branch_id`, `building_id`, `floor_id`, `room_object_id`.
- `src/features/indoor/hooks/use-indoor.ts` — Thêm hooks `useDoctorLocationAssignments`, `useAdminSaveDoctorAssignment`, `useAdminDeleteDoctorAssignment`.
- `src/app/admin/indoor-maps.tsx` — Sửa toàn bộ input thông số (cho phép xóa sạch `10m` → nhập `20m` + Đặt lại mặc định), chỉnh tọa độ X/Y/góc xoay có kiểm tra biên tức thì, cập nhật khoảng cách edge khi di chuyển node, thêm panel Resize bản đồ có preview, thêm modal Sửa tầng.
- `src/app/admin/doctor-form.tsx` — Nâng cấp luồng chọn phân cấp 4 bước (Chi nhánh → Tòa → Tầng có bản đồ publish → Phòng hoạt động trên sơ đồ) tự reset cấp con khi đổi cấp cha, hỗ trợ quản lý phân công nhiều địa điểm.

### Tests
- `tests/master-gps-indoor-offline-audit.test.ts` — Tạo mới (10 test cases mới phủ toàn bộ yêu cầu audit).
- `package.json` — Thêm test file mới vào script `npm test`.

---

## 4. Những bảng database đã chỉnh sửa (trong Migration SQL)

- `public.branches`: giữ nguyên cấu trúc + chuẩn hóa lifecycle `status`, `archived_at`, `deleted_at` (Migration 005).
- `public.indoor_buildings`: `status`, `expected_floors`, `display_info`, `archived_at`, `deleted_at` + RPC phụ thuộc đầy đủ (Migration 005).
- `public.indoor_floors`: `code`, `description`, `status`, `calibration_unit`, `pixels_per_meter`, `grid_size_meters`, `archived_at`, `deleted_at` + backfill không xóa dữ liệu + unique index `idx_indoor_floors_building_code` chuẩn `UPPER(TRIM(code))` (Migration 005).
- `public.doctors`: bổ sung `building_id`, `floor_id`, `room_object_id` (Migration 006).
- `public.doctor_location_assignments`: bảng mới lưu phân công nhiều địa điểm / lịch luân phiên kèm trigger & RLS (Migration 006).

---

## 5. SQL migration đã tạo / cập nhật

1. `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql` (đã sửa lỗi `23505` và RPC phụ thuộc).
2. `supabase/migrations/20261230_006_doctor_location_assignments_and_audit.sql` (tạo mới, có hướng dẫn rollback đầy đủ ở phần đầu file).

---

## 6. Lỗi unique index 23505 đã xử lý thế nào

- **Trạng thái:** `FIXED` trong file SQL; `BLOCKED` thực thi tự động lên Supabase (xem mục 18 để chạy thủ công).
- **Cách xử lý an toàn (KHÔNG DELETE bất kỳ bản ghi nào):**
  - Chuẩn hóa `UPPER(TRIM(code))` cho tất cả bản ghi có sẵn.
  - Sắp xếp theo thứ tự xác định (`status = 'active'` và `is_active = TRUE` ưu tiên trước, sau đó `created_at ASC`).
  - Nhận diện tầng hầm từ tên (`"Tầng Hầm"` → `B1`) để tránh đụng mã `F1` của `"Tầng Sảnh"`.
  - Nếu vẫn trùng trong cùng tòa nhà (ví dụ `"Tầng 3"` inactive có QR và `"Tầng Khám"` active cùng `floor_number = 3`), tầng đang hoạt động giữ mã gốc `F3`, tầng còn lại tự động nhận mã phân biệt `F3-2` và giữ nguyên 100% khóa ngoại (`location_qr_codes`, `indoor_map_objects`, `indoor_nav_nodes`), đồng thời ghi audit vào `indoor_map_change_history`.
  - Tạo unique index cuối cùng:
    ```sql
    CREATE UNIQUE INDEX IF NOT EXISTS idx_indoor_floors_building_code
      ON public.indoor_floors (building_id, upper(trim(code)))
      WHERE building_id IS NOT NULL
        AND code IS NOT NULL
        AND trim(code) <> ''
        AND status <> 'deleted';
    ```

---

## 7. Kết quả kiểm tra CRUD

| Đối tượng | Trạng thái | Ghi chú kiểm chứng |
|-----------|-----------|---------------------|
| Chi nhánh (Thêm, Sửa, GPS, Tạm ngưng, Kích hoạt, Lưu trữ, Khôi phục) | `PASS` | Đã chạy trong `tests/branch-building-floor-map.test.ts` & `tests/clinic-location.test.ts` |
| Tòa nhà (Thêm, Sửa, Đổi mã/tên, Tạm ngưng, Lưu trữ, Khôi phục) | `PASS` | Đã chạy trong `tests/branch-building-floor-map.test.ts` |
| Tầng (Thêm, Sửa, Đổi mã/tên/thứ tự/kích thước, Nhân bản, Tạm ngưng, Lưu trữ, Khôi phục) | `PASS` | Đã bổ sung modal Sửa tầng trong UI & kiểm chứng qua test suite |
| Phòng trên sơ đồ (Gắn tòa/tầng/map, thông số, trạng thái) | `PASS` | Đã kiểm chứng trong `tests/indoor-navigation.test.ts` & `tests/master-gps-indoor-offline-audit.test.ts` |

---

## 8. Kết quả kiểm tra xóa cứng

- **Trạng thái:** `PASS` (unit/integration test).
- Tòa nhà rỗng và tầng rỗng xóa cứng thành công và kiểm chứng không còn bản ghi trong dữ liệu (`tests/master-gps-indoor-offline-audit.test.ts`).
- Tòa nhà có tầng hoặc chi nhánh có tòa nhà/lịch hẹn bị chặn xóa cứng bằng `IN_USE`, không xóa dây chuyền, đề xuất Lưu trữ/Xóa mềm (`tests/branch-building-floor-map.test.ts`, `tests/master-gps-indoor-offline-audit.test.ts`).

---

## 9. Kết quả kiểm tra giới hạn bản đồ

- **Trạng thái:** `PASS`.
- Đổi kích thước `10m × 5m` → `20m × 8m` hoạt động không khóa cứng input; giá trị vượt biên (`x + width > 20m`) bị chặn lưu, trả về lỗi rõ ràng kèm giá trị tối đa hợp lệ, không âm thầm sửa dữ liệu.
- Bounding box sau khi xoay (`computeRotatedAABB`) chặn phòng xoay 90° bị lòi ra ngoài bản đồ cả ở Editor lẫn Pre-Publish Validator (`tests/master-gps-indoor-offline-audit.test.ts`).
- `previewFloorResize` cảnh báo chính xác danh sách đối tượng/node nằm ngoài kích thước mới mà không xóa bất kỳ đối tượng nào.

---

## 10. Kết quả kiểm tra phân công bác sĩ

- **Trạng thái:** `PASS`.
- Luồng chọn `Chi nhánh → Tòa nhà → Tầng (bản đồ đã publish) → Phòng hoạt động & tiếp cận được` hoạt động đúng; đổi cấp cha tự reset cấp con.
- Chặn gán sai tòa nhà, sai tầng, hoặc trên bản đồ `draft` chưa xuất bản.
- Hỗ trợ lưu nhiều phân công (`doctor_location_assignments`), đồng bộ phòng chính về `doctors` và tự thu hồi QR phòng cũ khi đổi phòng.
- `detectClosedAssignedRooms` phát hiện phòng bị đóng, đếm chính xác lịch hẹn tương lai bị ảnh hưởng và gợi ý phòng thay thế mà không tự ý sửa lịch hẹn.

---

## 11. Kết quả kiểm tra tìm đường

- **Trạng thái:** `PASS`.
- Tìm đường cùng tầng, nhiều tầng (thang máy / cầu thang), nhiều tòa nhà, chế độ xe lăn, đường một chiều, khu vực cấm, lối đi tạm đóng, phòng/tầng/tòa tạm ngưng, tuyến đường thay thế và gợi ý điểm xuất phát khi lỗi đều đạt (`tests/indoor-navigation.test.ts`, `tests/master-gps-indoor-offline-audit.test.ts`).

---

## 12. Kết quả kiểm tra GPS

- **Trạng thái:** `PASS` (domain/state-machine/routing tests).
- Phân loại vị trí chính xác vs gần đúng, xử lý từ chối/thu hồi quyền, timeout fallback, lọc nhiễu GPS, hủy request đang chạy qua `AbortSignal`, cấu hình GPS động từ Supabase và khôi phục lịch sử tọa độ đều đạt (`tests/gps-geolocation.test.ts`, `tests/dynamic-gps-qr.test.ts`, `tests/clinic-location.test.ts`).

---

## 13. Kết quả kiểm tra Offline

- **Trạng thái:** `PASS`.
- Đã sửa lỗi `getPublishedIndoorMap` chặn fallback offline khi mất mạng ở chế độ remote.
- Đã bổ sung pre-warm bản đồ nội viện trong `fetchPatientOfflineBundle` & `fetchDoctorOfflineBundle`.
- Kiểm chứng cách ly cache theo tài khoản khi đăng xuất, chặn tự check-in khi offline (`OFFLINE_NOT_ALLOWED`), từ chối QR hết hạn/đã hủy, và bảo vệ xung đột trạng thái thuốc (`tests/advanced-features.test.ts`, `tests/master-gps-indoor-offline-audit.test.ts`).

---

## 14. Kết quả Rattle

- **Trạng thái:** `BLOCKED` (không tương thích môi trường & mục đích).
- **Bằng chứng xác minh tài liệu chính thức:** Kho lưu trữ `https://github.com/anthropics/rattle` là **ngôn ngữ lập trình hệ thống thử nghiệm giống Rust tích hợp chứng minh hình thức (AnTT / x86-64 Linux, research preview không còn bảo trì)** — KHÔNG phải thư viện kiểm thử giao diện (UI/E2E) cho React Native / Expo / TypeScript. Theo nguyên tắc XI (không giả định API chưa xác minh, không phá vỡ cấu hình test hiện có), không cài đặt Rattle và đã thay thế bằng bộ kiểm thử tự động Node.js test runner đầy đủ.

---

## 15. Kết quả Unit / Integration / E2E

| Lệnh kiểm chứng | Kết quả | Chi tiết |
|-----------------|---------|----------|
| `npm run typecheck` (`tsc --noEmit`) | `PASS` | Exit code 0, 0 lỗi TypeScript |
| `npx eslint src tests --max-warnings=0` | `PASS` | Exit code 0, 0 lỗi, 0 cảnh báo |
| `npm test` (8 file test, 26 suites) | `PASS` | **71/71 test đạt, 0 thất bại, 0 bỏ qua** |
| Live Supabase Schema Inspection (Read-only) | `PASS` | Xác minh 17 bảng, phát hiện chính xác 2 cặp trùng `F1` và `F3` trên `indoor_floors` |
| E2E tương tác trực tiếp trên thiết bị thật (iOS/Android GPS thật) | `NOT TESTED` | Không có thiết bị vật lý/emulator kết nối trong phiên chạy này |

---

## 16. Các lỗi đã sửa

1. Sửa lỗi `23505` trong Migration 005 với cơ chế phân biệt mã tầng an toàn (không xóa dữ liệu) + unique index `UPPER(TRIM(code))`.
2. Sửa lỗi khóa cứng ô nhập kích thước bản đồ (`10m` → `20m`), mở khóa chỉnh X/Y/góc xoay, thêm nút Áp dụng & Đặt lại mặc định.
3. Bổ sung kiểm tra biên nghiêm ngặt (kể cả rotated AABB) và panel Resize bản đồ có preview.
4. Bổ sung modal Sửa tầng trong `src/app/admin/indoor-maps.tsx`.
5. Sửa `adminCheckBuildingDependencies` / `adminCheckFloorDependencies` không ghi đè `doctors`/`appointments` về `0` ở chế độ remote.
6. Hoàn thiện phân công Bác sĩ theo phân cấp 4 bước + đa địa điểm (`doctor-assignment-rules.ts`, `doctor-form.tsx`, Migration 006).
7. Sửa lỗi `getPublishedIndoorMap` ném `NETWORK_ERROR` trước khi dùng cache offline và bổ sung pre-warm bản đồ khi sync offline.
8. Bổ sung kiểm tra tầng/tòa tạm ngưng trong `checkActiveRouteValidity` và `suggestedStarts` khi không tìm được đường.

---

## 17. Các lỗi còn tồn tại

- `expo lint` chạy qua wrapper `npm run lint` trong sandbox Windows gặp lỗi `EPERM` khi Expo telemetry ghi file tạm vào `C:\Users\Admin\.expo\state.json.*` (không phải lỗi code; chạy trực tiếp `npx eslint src tests --max-warnings=0` đạt 0 lỗi, 0 cảnh báo).
- File `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs` (ngoài `src/` và `tests/`) có 2 cảnh báo `no-unused-vars` sẵn có trước khi audit.

---

## 18. Các thao tác SQL cần Admin chạy thủ công trên Supabase

Vì môi trường thực thi không có `SUPABASE_ACCESS_TOKEN` cho Management API nên chưa chạy trực tiếp DDL lên Supabase. Admin cần chạy theo đúng thứ tự trong **Supabase SQL Editor**:

1. Chạy file `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql`
2. Chạy file `supabase/migrations/20261230_006_doctor_location_assignments_and_audit.sql`
3. Chạy truy vấn xác minh sau khi migrate:
   ```sql
   SELECT id, building_id, floor_number, code, name, status, is_active
   FROM public.indoor_floors
   ORDER BY building_id, floor_number, created_at;

   SELECT indexname, indexdef
   FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'idx_indoor_floors_building_code';

   SELECT to_regclass('public.doctor_location_assignments') AS assignments_table;
   ```
4. Xem lại lịch sử phân biệt mã tầng tự động (nếu muốn đổi lại tên/mã tầng `B1` / `F3-2` cho phù hợp thực tế):
   ```sql
   SELECT * FROM public.indoor_map_change_history
   WHERE actor_name = 'Migration 005'
   ORDER BY created_at DESC;
   ```

---

## 19. Các trường hợp chưa thể kiểm chứng

- Chạy trực tiếp 2 file migration SQL trên Supabase live và test CRUD/RLS thực tế sau migrate (`BLOCKED` do thiếu Management API token; cần Admin chạy bước ở mục 18).
- Kiểm thử phần cứng GPS ngoài trời (tín hiệu yếu, mất GPS khi vào tầng hầm, chuyển nền/mở lại app trên thiết bị iOS/Android vật lý) (`NOT TESTED` do môi trường không có thiết bị thật).
- Kiểm thử bằng Rattle (`BLOCKED` vì `anthropics/rattle` không phải thư viện test UI/RN).
