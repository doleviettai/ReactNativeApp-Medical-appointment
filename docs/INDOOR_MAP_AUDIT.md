# BÁO CÁO KIỂM TOÁN HỆ THỐNG BẢN ĐỒ NỘI VIỆN 2D/3D & QUẢN TRỊ QR

**Ngày kiểm toán:** 2026-12-28  
**Phạm vi:** Frontend (`src/app/admin/indoor-maps.tsx`, `src/features/indoor/**`), Data & Domain Layer (`src/core/data/**`, `src/core/domain/**`), và cơ sở dữ liệu Supabase đang kết nối (`EXPO_PUBLIC_SUPABASE_URL`).

---

## 1. Tóm tắt các lỗ hổng thực tế phát hiện trong hệ thống

### 1.1. Lỗi phân quyền thực tế (`42501: permission denied for function ...`)
- **Triệu chứng:** Trên `/admin/indoor-maps`, khi Admin thực hiện sinh QR, thu hồi QR, xóa tòa nhà, xóa tầng, gán phòng bác sĩ, hoặc khi Bệnh nhân/Bác sĩ quét QR (`app_verify_location_qr`), ứng dụng báo:
  `Không có quyền truy cập – Tài khoản của bạn không được phép thực hiện thao tác này.`
- **Nguyên nhân gốc (đã xác minh trực tiếp trên Supabase live):**
  - Trong `supabase/setup/02_app_features.sql` (§9, dòng 2238–2256), khối `DO $$` duyệt toàn bộ hàm `public.app_%` và chạy `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated`, sau đó chỉ cấp lại `GRANT EXECUTE TO authenticated` cho một danh sách cố định các hàm cũ.
  - Khi `02_app_features.sql` được chạy lại sau các migration `004`, `005`, `006`, **12 RPC quan trọng bị thu hồi quyền `EXECUTE` đối với `authenticated`** (xem chi tiết trong [RBAC_FIX_REPORT.md](RBAC_FIX_REPORT.md)).
  - PostgREST trả về `HTTP 403` với PostgreSQL SQLSTATE `42501`, được `src/core/data/remote.ts` ánh xạ sang `AppError('FORBIDDEN')` và hiển thị thông báo tiếng Việt ở `src/shared/i18n/vi.ts`.

### 1.2. Lỗi kiểu dữ liệu & overload RPC trên Supabase
1. **`app_admin_replace_location_qr` (Migration 008):**
   - Chèn `auth.uid()::text` vào cột kiểu `UUID` (`created_by`, `revoked_by`, `actor_id`).
   - Chèn `'lqh-' || gen_random_uuid()::text` vào cột `location_qr_history.id` vốn là `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY`.
   - Không vô hiệu hóa các QR trùng đích còn hiệu lực khi thay thế.
2. **`app_admin_create_indoor_draft` (Xung đột overload `PGRST203`):**
   - Migration 008 tạo bản 4 tham số `(p_branch_id, p_title, p_notes, p_clone_from_version_id)` song song với bản 5 tham số `(p_branch_id, p_title, p_notes, p_source_id, p_empty)` của `02_app_features.sql`, gây lỗi `HTTP 300 / PGRST203` khi gọi với tham số mặc định.
3. **`app_admin_publish_indoor_map` chặn rollback bản `archived`:**
   - `adminRollbackMapVersion` gọi `app_admin_publish_indoor_map` cho bản `archived`, nhưng RPC trong Migration 008 chỉ cho phép `v.status IN ('draft', 'saved')`, khiến khôi phục phiên bản cũ luôn lỗi `INDOOR_VERSION_LOCKED`.
4. **`app_admin_save_indoor_floor` cho phép tạo tầng mới trong tòa nhà tạm ngừng:**
   - Chỉ kiểm tra `status <> 'deleted'` thay vì yêu cầu tòa nhà đang hoạt động (`is_active = TRUE AND status = 'active'`) khi thêm tầng mới.

### 1.3. Thiếu hụt nghiệp vụ CRUD & quản trị phiên bản ở tầng App + DB
- **Quản lý QR (`AdminLocationQrPanel`):**
  - Thiếu chức năng chỉnh sửa thông tin QR (`app_admin_update_location_qr`), kích hoạt lại QR đã thu hồi (`app_admin_reactivate_location_qr`), hộp thoại xác nhận trước khi thu hồi (`ConfirmDialog`), và hiển thị tóm tắt đối tượng đang liên kết (tòa nhà, tầng, phòng, điểm nút).
- **Quản lý Tòa nhà (`src/app/admin/indoor-maps.tsx`):**
  - Chưa có nút **Sửa tòa nhà**, **Quản lý tầng** (lọc nhanh), hiển thị số tầng/phòng liên quan, và **Xóa tòa nhà có kiểm tra dữ liệu phụ thuộc** (`adminCheckBuildingDependencies` + `adminDeleteBuilding` đã có ở repository nhưng chưa nối UI).
- **Quản lý Phiên bản bản đồ (`tab === 'versions'`):**
  - Thiếu **Thu hồi bản chính thức** (`app_admin_unpublish_indoor_map`), **Xóa bản nháp / bản lưu trữ không còn tham chiếu** (`app_admin_delete_indoor_version`), **Nhân bản từ bất kỳ phiên bản nào**, **So sánh phiên bản với bản chính thức** (`compareIndoorMapBundles`), và hộp thoại xác nhận cho các thao tác nguy hiểm.

---

## 2. Các hạng mục đã hoàn thiện trực tiếp trong source code & migration

### 2.1. Migration cơ sở dữ liệu (không trùng lặp, idempotent, không mất dữ liệu)
- Tạo mới `supabase/migrations/20261231_010_rbac_grants_qr_and_version_lifecycle_fix.sql`:
  - Khôi phục `GRANT EXECUTE TO authenticated` (và giữ `REVOKE FROM PUBLIC, anon`) cho toàn bộ 33 RPC quản trị bản đồ, QR, chi nhánh, GPS và phân công bác sĩ.
  - Sửa triệt để `app_admin_replace_location_qr` (đúng kiểu `UUID`, dùng `app_log_qr_history` cho bảng `BIGINT IDENTITY`, đảm bảo tính duy nhất của QR theo đích).
  - Bổ sung `app_admin_update_location_qr`, `app_admin_reactivate_location_qr`, mở rộng ràng buộc `location_qr_history.action`.
  - Xóa overload thừa của `app_admin_create_indoor_draft`, giữ 1 chữ ký chuẩn duy nhất trả về `TEXT` (ID phiên bản mới) và giữ đủ toàn bộ cột 005/007.
  - Cập nhật `app_admin_publish_indoor_map` hỗ trợ cả `draft`, `saved`, `archived` (cho phép rollback an toàn trong transaction + ghi lịch sử `rollback_map`).
  - Bổ sung `app_admin_unpublish_indoor_map` và `app_admin_delete_indoor_version` (chặn xóa bản `published` và chặn xóa bản còn QR `active` tham chiếu).
  - Siết chặt `app_admin_save_indoor_floor` không cho thêm tầng mới vào tòa nhà không hoạt động.
- Cập nhật `supabase/setup/02_app_features.sql` (§9) để danh sách cấp quyền `EXECUTE` bao phủ đầy đủ tất cả RPC từ migration 004–010, tránh tái diễn lỗi khi chạy lại script cài đặt.

### 2.2. Tầng Domain, Repository & Hooks (tuân thủ R5 – thuần TypeScript trong `src/core`)
- `src/core/domain/types.ts`: Mở rộng `LocationQrHistory['action']` và `AuditAction`.
- `src/core/domain/indoor-validation.ts`: Bổ sung `compareIndoorMapBundles()` so sánh 2 phiên bản bản đồ (đối tượng thêm/xóa/thay đổi vị trí, kích thước, góc xoay, trạng thái, chênh lệch node/edge).
- `src/core/data/location-qr-repository.ts`: Bổ sung `adminUpdateLocationQr`, `adminReactivateLocationQr`, kiểm soát duy nhất trong `adminReplaceLocationQr`.
- `src/core/data/indoor-repository.ts`: Bổ sung `adminUnpublishMapVersion`, `adminDeleteMapVersion`, siết chặt điều kiện tòa nhà `active` khi thêm tầng mới trong `adminSaveFloor`.
- `src/features/indoor/hooks/use-indoor.ts`: Bổ sung hooks `useAdminUpdateLocationQr`, `useAdminReactivateLocationQr`, `useAdminUnpublishMap`, `useAdminDeleteMapVersion`.

### 2.3. Giao diện quản trị (tuân thủ R1–R14, loading theo từng nút `busyKey`)
- `src/features/indoor/ui/admin-location-qr-panel.tsx`: Hiển thị đối tượng liên kết, modal **Sửa QR**, nút **Kích hoạt lại** cho QR đã thu hồi, `ConfirmDialog` xác nhận trước khi **Thu hồi**, nhãn tiếng Việt đầy đủ cho trạng thái và lịch sử.
- `src/app/admin/indoor-maps.tsx`:
  - Hoàn thiện CRUD Tòa nhà (Sửa, Quản lý tầng, Tạm ngừng/Kích hoạt/Khôi phục, Xóa an toàn kèm thống kê dữ liệu phụ thuộc).
  - Chặn chọn tòa nhà đang tạm ngừng khi tạo tầng mới.
  - Hoàn thiện tab Phiên bản (Xem/Sửa, Nhân bản, So sánh với bản chính thức, Thu hồi bản chính, Khôi phục bản cũ có xác nhận, Xóa bản nháp/bản lưu trữ có xác nhận).
  - Dọn sạch toàn bộ 4 cảnh báo lint không dùng biến trong `indoor-maps.tsx`.
