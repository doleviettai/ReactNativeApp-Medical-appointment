# BÁO CÁO SỬA LỖI TOÀN DIỆN INDOOR MAP 2D/3D, GPS, QR & PHÂN QUYỀN ADMIN — CLINICCARE

Ngày thực hiện: 2026-12-28  
Phạm vi: Sửa trực tiếp trên source code & SQL migration hiện tại (không xây dựng lại dự án, không commit/push/deploy).  
Quy tắc tuân thủ: `docs/MIGRATION_RULES.md` (R1–R15).

---

## 1. Tóm tắt lỗi ban đầu & Nguyên nhân gốc

| Hạng mục | Lỗi ban đầu | Nguyên nhân gốc |
|---|---|---|
| **QR không quét được (Ưu tiên cao)** | Camera trình duyệt (Chrome/Cốc Cốc/Safari) không quét được QR; QR hiển thị nhiều viền/khe hở pixel trên màn hình DPI cao; payload >106 byte bị trả `null`; tải PNG trên Web báo lỗi dù đã tải xong. | 1) `src/shared/ui/qr-scanner.tsx` dùng `expo-camera` `CameraView` nhưng trên Web không bắn `onBarcodeScanned` và không kiểm tra `isSecureContext` (HTTPS).<br>2) `src/shared/ui/qr-code.tsx` vẽ QR bằng hàng chục `<View>` với kích thước pixel lẻ (`PixelRatio`) và màu `#0F172A` gây hairline gaps.<br>3) `src/core/utils/qr.ts` chỉ hỗ trợ Version 1–5 (tối đa 106 byte, Level L ở v4–v5).<br>4) `admin-location-qr-panel.tsx` và `doctor-room-qr-card.tsx` chỉ kiểm tra `saved === 'saved'` trong khi Web trả về `'downloaded'`. |
| **Quyền Admin, RLS & RPC** | Lưu bản nháp có thể xóa sạch `indoor_qr_locations`; hàm lưu nháp bị trùng overload 7 vs 8 tham số; tạo bản nháp mới làm mất `color`, `icon`, `rotation_deg`, `metadata`, `is_locked`; publish phía server không còn validation; upload ghi đè ảnh bản vẽ lên bucket `floorplans` bị 403; chính sách SELECT mới từ migration 007 thiếu `has_required_aal()` và rò rỉ bản ghi không hoạt động. | 1) `app_admin_save_indoor_draft` ở migration 005/007 không `DROP` overload 7 tham số cũ và `DELETE FROM indoor_nav_nodes` kích hoạt `ON DELETE CASCADE` sang `indoor_qr_locations`.<br>2) `app_admin_create_indoor_draft` chưa được cập nhật các cột 005/007.<br>3) `app_admin_publish_indoor_map` ở 005 đã bỏ toàn bộ kiểm tra tính hợp lệ phía server.<br>4) Thiếu policy `FOR UPDATE` trên `storage.objects` cho bucket `floorplans`. |
| **Xóa nhiều bảng & Khóa ngoại** | `canHardDelete` trả về `true` cho chi nhánh/tòa/tầng còn dữ liệu mềm/ẩn hoặc edge đi vào (`to_node_id`), gây lỗi FK `23503` khi xóa cứng. Thiếu kiểm tra phụ thuộc phòng và thiếu lựa chọn Tạm ngưng/Lưu trữ + lý do trong modal xóa tầng/tòa/chi nhánh. | Truy vấn đếm phụ thuộc chỉ lọc `status <> 'deleted'` / `object_type = 'room'` / `from_node_id`, bỏ sót bản ghi ẩn, `to_node_id`, `indoor_qr_locations` và `doctor_location_assignments`. |
| **Loading toàn trang khi thao tác 1 đối tượng** | Bấm xóa/thu hồi/tạm ngưng 1 chi nhánh, tòa nhà, tầng, QR hoặc phiên bản làm tất cả các nút cùng loại trên trang đều quay loading và bị khóa. | Dùng chung một `useMutation().busy` boolean cho toàn bộ danh sách dòng (`.map(...)`) và nhiều nút khác chức năng. |
| **Nút trùng chức năng & UI đồng bộ chậm** | Trùng nút `"Lưu thành bản sao"` và `"Tạo bản nháp mới"`, trùng nút `"Thử tìm đường"`, trùng 2 panel QR (mới & legacy) trong Tab 3, trùng Checkbox `isActive` với chip trạng thái chi nhánh, trùng nút `"Mã QR Check-in"` khi đã đến nơi. Đổi trạng thái tầng/tòa không reload `workingBundle`, danh sách tòa hiển thị sai nhãn trạng thái. | Chưa hợp nhất thao tác trùng lặp và thiếu `reloadBundle()` / `reload()` + toast báo lỗi khi mutation thất bại. |
| **Map Editor 2D/3D & Điều hướng** | Thiếu UI đổi màu (`color`) và biểu tượng (`icon`) đối tượng; 3D bỏ qua `obj.color`; kiểm tra xuyên tường không tính góc xoay (`rotation_deg`) và bỏ sót `doctor_office`; quét QR khác chi nhánh gây race condition dùng bundle cũ; offline ẩn toàn bộ tile bản đồ GPS đã cache. | Thiếu control chọn màu/icon trong Inspector; `indoor-validation.ts` dùng AABB chưa xoay; `in-app-route-map.tsx` đặt `tiles = []` khi offline. |

---

## 2. Danh sách file đã sửa / tạo mới

### Database & Migration
- `supabase/migrations/20261231_008_full_admin_permissions_and_integrity_fix.sql` *(mới)*:
  - Bổ sung policy `floorplans_admin_update` trên `storage.objects`.
  - Chuẩn hóa RLS trên toàn bộ 7 bảng `indoor_*`: Admin toàn quyền (`FOR ALL` qua `public.is_admin()`), người dùng thường bắt buộc `public.has_required_aal()` và chỉ đọc bản ghi `active`/`published`.
  - Xóa overload 7 tham số của `app_admin_save_indoor_draft`; chuyển sang **UPSERT** cho `indoor_nav_nodes` (bảo toàn `indoor_qr_locations`), kiểm tra quyền sở hữu `branch_id` và giới hạn 5000 phần tử.
  - Cập nhật `app_admin_create_indoor_draft` bảo toàn đầy đủ `rotation_deg`, `elevation_meters`, `metadata`, `is_locked`, `color`, `icon`, `linked_floor_id`, `verification_status`.
  - Khôi phục validation phía server trong `app_admin_publish_indoor_map` (khóa `FOR UPDATE`, kiểm tra tòa/tầng/lối vào/cạnh hợp lệ, rollback giữ nguyên bản cũ nếu lỗi).
  - Bắt `unique_violation` trong `app_admin_save_indoor_floor` trả về `NAME_TAKEN` thay vì bị hiểu nhầm thành `SLOT_TAKEN`.
  - Chuẩn hóa `app_admin_check_branch_dependencies`, `app_admin_check_building_dependencies`, `app_admin_check_floor_dependencies` đếm đầy đủ toàn bộ bảng con và `to_node_id`.
  - Sửa `app_admin_set_branch_status` giải phóng `time_slots.is_booked = FALSE` khi hủy lịch, hỗ trợ `notify` và trả về `affectedAppointments`.
  - Sửa `app_admin_replace_location_qr` không sao chép `expires_at` đã hết hạn; bổ sung `app_admin_deactivate_indoor_qr`.

### Hệ thống QR (Core & UI)
- `src/core/utils/qr.ts`: Nâng cấp bộ mã hóa ISO/IEC 18004 lên **Version 1–10**, **Error Correction Level M (15%)**, multi-block Reed-Solomon interleaving, bảng alignment đầy đủ và BCH version info (v7–v10), hỗ trợ tới 213 byte UTF-8 / 311 ký tự chữ-số.
- `src/core/utils/png.ts`: Bổ sung `bytesToBase64` và `qrToDataUri` (pure TS, R5).
- `src/shared/ui/qr-code.tsx`: Render QR bằng PNG lossless data URI đen tuyệt đối `#000000` trên nền `#FFFFFF` với quiet zone 4 module — loại bỏ hoàn toàn khe hở subpixel.
- `src/shared/ui/qr-scanner.web.tsx` *(mới)*: Bổ sung kiểm tra HTTPS (`isSecureContext`), giải mã QR trực tiếp bằng `BarcodeDetector` trên video stream (Chrome/Cốc Cốc/Edge/Android WebView) và nút **Quét từ ảnh mã QR** làm fallback cho Safari/thiết bị không hỗ trợ camera trực tiếp.
- `src/core/data/location-qr-repository.ts`: Bổ sung `extractQrToken` hỗ trợ URL/deep-link; sửa `adminReplaceLocationQr` không giữ hạn cũ đã quá hạn; hỗ trợ `doctor_office`; bổ sung `adminRoomQr` trong `getDoctorQrWorkspace`.
- `src/features/indoor/ui/admin-location-qr-panel.tsx`: Loading độc lập theo từng QR & hành động (`busyKey`), gọi `reloadQrs()`/`reloadHistory()` sau mutation, sửa kiểm tra `saved === 'saved' || saved === 'downloaded'`, thêm nút `"Cấp lại"` cho QR đã thu hồi/hết hạn.
- `src/features/indoor/ui/doctor-room-qr-card.tsx`: Hiển thị thông báo khi Admin đã phát hành QR chính thức cho phòng khám (không ghi đè QR quản trị), gọi `reload()` sau mutation, sửa toast tải ảnh PNG trên Web.

### Quản lý Chi nhánh, Tòa nhà, Tầng, Map Editor 2D/3D & Điều hướng
- `src/core/data/indoor-repository.ts`: Bổ sung `sync()` trước khi đọc cache ở `adminSetBuildingStatus`/`adminSetFloorStatus` (chế độ remote); bổ sung `adminCheckRoomDependencies`; sửa `canHardDelete` của tòa nhà đếm đủ `allFloors`, `bldObjects.length`, `allQrs`, `doctorLocationAssignments`.
- `src/core/data/branch-repository.ts`: Đọc đúng `{ branch, affectedAppointments }` từ RPC `app_admin_set_branch_status`.
- `src/core/domain/indoor-validation.ts`: Dùng `computeRotatedAABB` khi kiểm tra đoạn đường xuyên tường/khu vực cấm; bổ sung `doctor_office` vào kiểm tra khả năng tiếp cận từ lối vào.
- `src/app/admin/branches.tsx`: Loading độc lập theo `busyKey` cho từng chi nhánh và lịch sử khôi phục; truyền `branchId` khi mở `/admin/indoor-maps`; xóa Checkbox `isActive` trùng lặp; bổ sung nút `"Tạm ngưng (an toàn)"` trong modal xóa; cập nhật `activeSourceKey` bao gồm `status` và `updated_at`.
- `src/features/indoor/ui/branch-buildings-section.tsx`: Loading độc lập theo `busyKey` cho từng tòa nhà; truyền `branchId`/`buildingId` sang `/admin/indoor-maps`; bổ sung ô nhập lý do và nút `"Tạm ngưng"` trong modal xóa tòa nhà.
- `src/app/admin/indoor-maps.tsx`: Đọc `branchId`/`buildingId` từ `useLocalSearchParams`; loading độc lập theo `busyKey` cho từng tầng, tòa nhà, cạnh hành lang, phiên bản lưu trữ, lưu nháp/lưu & thoát, xuất JSON; gỡ các nút/panel trùng lặp (`"Lưu thành bản sao"`, `"Thử tìm đường"`, panel QR legacy); thêm bộ chọn **Màu hiển thị** & **Biểu tượng** trong Object Inspector; hiển thị đúng `ENTITY_STATUS_LABEL`; gọi `reloadBundle()` + toast lỗi khi thao tác tầng/tòa.
- `src/features/indoor/ui/floor-plan-3d.tsx`: Áp dụng màu `obj.color` trên khối phòng 3D.
- `src/app/client/indoor-nav.tsx`: Khắc phục race condition khi quét QR thuộc chi nhánh khác (reset `selectedDestRoom` & `route` trước khi tải bundle mới).
- `src/app/client/navigate.tsx`: Thêm `loading={rerouting}` cho `"Tìm lại tuyến"`, ẩn nút `"Mã QR Check-in"` trùng lặp khi đã hiển thị trên Arrival Banner.
- `src/shared/ui/in-app-route-map.tsx`: Giữ danh sách tile khi offline để hiển thị tile đã được cache cục bộ.

---

## 3. Các nút & form đã kiểm tra

- **Form Chi nhánh (`/admin/branches`)**: Tạo/sửa, đổi tọa độ GPS, trạng thái vòng đời (đã bỏ checkbox trùng), modal tạm ngưng (chọn phương án xử lý lịch tương lai), modal xóa (hiển thị đủ bảng phụ thuộc + Tạm ngưng / Lưu trữ / Xóa mềm / Xóa vĩnh viễn), nút khôi phục từng phiên bản vị trí.
- **Form Tòa nhà (`BranchBuildingsSection`)**: Thêm/sửa, Tạm đóng / Mở lại / Lưu trữ / Xóa với loading độc lập, modal xóa có lý do & tùy chọn Tạm ngưng / Lưu trữ / Xóa mềm / Xóa vĩnh viễn.
- **Map Editor 2D/3D (`/admin/indoor-maps`)**: Lưu nháp / Lưu & thoát (tách biệt autosave), Hoàn tác / Làm lại, Đổi màu / Đổi biểu tượng / Khóa / Ẩn / Nhân bản / Xóa đối tượng, Đổi kích thước tầng & cảnh báo vượt biên, Tạm ngưng / Kích hoạt / Lưu trữ / Xóa tầng (loading độc lập từng tầng), Đóng / Mở hành lang trực tiếp, Khôi phục / Xuất bản lại từng phiên bản.
- **Quản lý QR (`AdminLocationQrPanel` & `DoctorRoomQrCard`)**: Tạo QR, Xem trước, Tải PNG (Web & Native), Thay thế, Thu hồi, Cấp lại với loading độc lập từng mã QR.

---

## 4. Hạng mục BLOCKED / Chưa thể xác minh trong môi trường CLI

- **Quét QR bằng camera vật lý trên điện thoại Android / iPhone thực tế & trình duyệt Cốc Cốc/Safari thực tế**: Môi trường chạy không có camera vật lý và không có thiết bị Android/iPhone kết nối USB. Đã xác minh chuẩn ISO/IEC 18004 (finder pattern, timing pattern, dark module, quiet zone, PNG header, data URI, trích xuất token từ URL) bằng bộ test tự động.
- **Áp dụng migration `20261231_008_full_admin_permissions_and_integrity_fix.sql` lên Supabase production**: Theo yêu cầu bắt buộc (*không deploy, không tự ý sửa dữ liệu production khi chưa backup*), file migration đã được tạo sẵn sàng và kiểm tra cú pháp; cần áp dụng có kiểm soát trên môi trường staging/production sau khi backup.
