# FULL PROJECT SUPABASE AUDIT — Medical Appointment / ClinicCare

Ngày kiểm tra: 2026-12-28
Framework: **Expo SDK 58 (`~58.1.5`) + React Native (`0.88.2`) + React (`19.3.0`) + TypeScript (`~6.0.3`) + expo-router (`~58.1.2`) + `@supabase/supabase-js` (`^2.121.0`)**
Target Supabase Project Ref: `qjxdvjtozwmhwcbxagib`

---

## A. Supabase Connection & Environment

| Hạng mục | Kết quả | Trạng thái |
|---|---|---|
| Project Ref xác minh | `qjxdvjtozwmhwcbxagib` | PASS |
| Project URL | `https://qjxdvjtozwmhwcbxagib.supabase.co` | PASS |
| Quy ước biến môi trường Expo | `EXPO_PUBLIC_*` đọc duy nhất qua `src/core/config/env.ts` (static access, R7) | PASS |
| Sửa `.env.local` | Chuẩn hóa `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (khớp `.env.example`, thay thế biến cũ `EXPO_PUBLIC_SUPABASE_KEY`), bổ sung đầy đủ `EXPO_PUBLIC_CLINIC_PHONE`, `EXPO_PUBLIC_ROUTING_API_URL`, `EXPO_PUBLIC_GEOCODING_API_URL`, `EXPO_PUBLIC_API_URL` | FIXED |
| Bảo mật khóa API | Không có `SUPABASE_SERVICE_ROLE_KEY` / `sb_secret_*` trong `EXPO_PUBLIC_*` hoặc source code frontend; `connectSupabase()` chủ động chặn `sb_secret_*`; `.env.local` nằm trong `.gitignore`; `.env.example` chỉ chứa placeholder | PASS |
| Supabase client dùng chung | Khởi tạo duy nhất tại `src/shared/platform/supabase.ts` (`connectSupabase()`), inject vào `src/core/data/remote.ts` (không tạo client trùng lặp) | PASS |
| Kết nối mạng & Auth endpoint | `GET /auth/v1/settings` trả HTTP `200`, `email: true`, `disable_signup: false`; `signInWithPassword` hoạt động thật cho cả 3 role (Admin, Doctor, Patient) và từ chối đúng `invalid_credentials` | PASS |
| Biến môi trường còn thiếu | `SUPABASE_ACCESS_TOKEN` trống trên máy cục bộ (không ảnh hưởng runtime app, chỉ cần nếu chạy Supabase CLI quản trị) | NOTED |

---

## B. Database, Schema, RPC, RLS & Storage

Kiểm tra trực tiếp trên project `qjxdvjtozwmhwcbxagib` (không xóa/ghi đè dữ liệu thật).

### 1. Bảng đã kiểm tra (34 bảng hiện có trên live Supabase)

- **Hiện có và khớp schema (`01_original_schema.sql` + `02_app_features.sql`)**:
  `appointment_events`, `appointments`, `audit_logs`, `bank_transactions`, `branch_location_history`, `branches`, `doctor_absences`, `doctors`, `follow_ups`, `idempotency_keys`, `indoor_buildings`, `indoor_floors`, `indoor_map_change_history`, `indoor_map_objects`, `indoor_map_versions`, `indoor_nav_edges`, `indoor_nav_nodes`, `indoor_qr_locations`, `medical_services`, `medication_reminders`, `no_show_policies`, `notifications`, `patient_risk_flag_history`, `patient_risk_flags`, `payment_settings`, `payments`, `prescription_items`, `prescriptions`, `profiles`, `reschedule_batch_items`, `reschedule_batches`, `service_orders`, `specialties`, `time_slots`.

### 2. Schema & Migration Mismatch phát hiện trên live DB `qjxdvjtozwmhwcbxagib`

Migration `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql` **chưa được thực thi** trên Supabase SQL Editor của project `qjxdvjtozwmhwcbxagib`:

1. **Thiếu 3 bảng** (PostgREST trả `404 / PGRST205`):
   - `public.gps_settings`
   - `public.location_qr_codes`
   - `public.location_qr_history`
2. **Thiếu 4 cột trên `public.branches`** (bảng hiện chỉ có 16 cột, thiếu `code`, `country`, `description`, `avatar_url`).
3. **Thiếu 8 RPC functions** (PostgREST trả `404 / PGRST202`):
   - `app_admin_restore_branch_history`
   - `app_admin_update_gps_settings`
   - `app_admin_create_location_qr`
   - `app_admin_revoke_location_qr`
   - `app_admin_replace_location_qr`
   - `app_doctor_create_room_qr`
   - `app_doctor_revoke_my_qr`
   - `app_verify_location_qr`
4. **Thiếu Storage bucket**:
   - Hiện có: `avatars` (`public: true`, `file_size_limit: 1048576`).
   - Thiếu: `floorplans` (được định nghĩa trong Migration 004, dùng cho `adminUploadFloorplanImage`).

> **Trạng thái áp dụng Migration 004 lên live DB**: `BLOCKED` (môi trường hiện tại không có `SUPABASE_ACCESS_TOKEN`, không có Supabase CLI và không có Postgres connection string trực tiếp; PostgREST không hỗ trợ DDL).
> **Hành động bắt buộc từ người quản trị dự án**: Mở Supabase Dashboard (`qjxdvjtozwmhwcbxagib`) → **SQL Editor** → chạy toàn bộ file `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql` (an toàn, idempotent, có hướng dẫn rollback ở đầu file, không xóa dữ liệu thật). File migration đã được cập nhật thêm kiểm tra chống trùng `code` cơ sở (`UNIQUE INDEX` + check `NAME_TAKEN` trong `app_admin_save_branch`).

### 3. Kiểm tra RLS thực tế trên live Supabase

Kiểm thử bằng 3 tài khoản tạm (`audit_tmp_*`, đã xóa sạch sau khi chạy xong) đăng nhập qua **Publishable Key**:

| Role | Kết quả thực tế | Trạng thái |
|---|---|---|
| `anon` (chưa đăng nhập) | Bị chặn `401/42501` trên `branches`, `payments`, `prescriptions`, `notifications`, `audit_logs`, `payment_settings`, `bank_transactions`; `profiles` và `appointments` trả `0 rows`; đọc được danh mục công khai `specialties`, `doctors` | PASS |
| `admin` | Đọc đầy đủ 31 bảng đã migrate; gọi `app_admin_save_branch` tạo chi nhánh mới thành công (và đã dọn sạch dữ liệu test) | PASS |
| `doctor` | Chỉ đọc được dữ liệu thuộc phạm vi (nhận `0 rows` trên lịch hẹn/đơn thuốc/thanh toán của người khác và bản nháp indoor map); bị chặn `FORBIDDEN` khi gọi `app_admin_save_branch` | PASS |
| `patient` | Chỉ đọc được dữ liệu của chính mình; bị chặn `FORBIDDEN` khi gọi `app_admin_save_branch` | PASS |

---

## C. Đánh giá chức năng & Nguyên nhân gốc `/admin/branches`

### Nguyên nhân gốc của lỗi trên `/admin/branches`

1. **Thông báo “Đã có lỗi xảy ra – Vui lòng thử lại”**:
   - Do Migration 004 chưa chạy trên `qjxdvjtozwmhwcbxagib`, khi Admin bấm **Lưu cấu hình GPS** (`app_admin_update_gps_settings`), **Khôi phục vị trí** (`app_admin_restore_branch_history`), hoặc tạo/thu hồi QR (`app_admin_create_location_qr`, `app_doctor_create_room_qr`, `app_verify_location_qr`), PostgREST trả `PGRST202` / `PGRST205`.
   - `toAppError()` trong `src/core/data/remote.ts` chưa map `PGRST202`/`PGRST205`/`42P01`/`42883`/`42703`, nên rơi về `AppError('UNKNOWN')` → hiển thị `"Đã có lỗi xảy ra – Vui lòng thử lại"`.
   - **Đã sửa**: Thêm mã lỗi `SCHEMA_OUTDATED` (`src/core/errors.ts`, `src/core/data/remote.ts`, `src/shared/i18n/vi.ts`) để hiển thị rõ nguyên nhân thiếu migration thay vì lỗi chung chung.
2. **Trạng thái “Chưa có tọa độ hợp lệ”, “Địa chỉ: Chưa nhập”, Lat/Lng `--`**:
   - `src/app/admin/branches.tsx` trước đây **bỏ qua `error` và `reload`** từ `useBranches()` và `useBranchLocationHistory()`. Khi query lỗi hoặc phiên chưa hợp lệ, màn hình rơi vào form rỗng không báo lỗi và không có nút thử lại.
   - Đồng thời thiếu kiểm tra chi tiết cho từng lỗi tọa độ (rỗng, chuỗi không phải số, dấu phẩy thập phân `,`, vượt `-90..90` / `-180..180`, Null Island `(0,0)`), thiếu kiểm tra **trùng mã cơ sở (`code`)**, thiếu kiểm tra định dạng email chi nhánh, và thiếu chặn double-submit khi đang lưu.
   - **Đã sửa**: Bổ sung `<ErrorState>` kèm nút thử lại cho cả danh sách chi nhánh và lịch sử; bổ sung chuẩn hóa dấu phẩy thập phân, kiểm tra chi tiết từng trường kèm inline error, kiểm tra trùng `code` cả ở UI (`branches.tsx`), repository (`branch-repository.ts`) và SQL (`20261228_004_dynamic_gps_indoor_qr.sql`), và chặn double-submit trên `branches.tsx`, `admin-gps-settings-card.tsx`, `admin-location-qr-panel.tsx`, `doctor-room-qr-card.tsx`.

### Tổng hợp các module

| Module / Tính năng | Trạng thái | Ghi chú |
|---|---|---|
| Admin — Vị trí phòng khám & GPS (`/admin/branches`) | FIXED (source) / BLOCKED (Migration 004 trên live DB cho `code`/`country`/`description`, `gps_settings`, `restore_branch_history`) | Tạo/sửa cơ bản qua `app_admin_save_branch` đã test live **PASS**; các trường mở rộng & cấu hình GPS cần chạy Migration 004 |
| Admin — Dashboard, Lịch hẹn, Tiếp nhận, Thu ngân, Bác sĩ, Bệnh nhân, Khung giờ, Bác sĩ nghỉ & điều phối, Chuyên khoa, Dịch vụ, Tài khoản nhận tiền, Thông báo | PASS (unit/integration + live schema & RLS verified) / NOT TESTED (manual browser E2E trên live prod) | 100% bảng & RPC từ `01_original_schema.sql` + `02_app_features.sql` đã tồn tại và khớp trên live Supabase; không có handler rỗng/nút giả |
| Admin / Doctor / Patient — Bản đồ nội viện (2D/3D) | PASS (9/9 business tests + live schema verified) / BLOCKED (upload floorplan lên Storage cần bucket `floorplans` từ Migration 004) | Dữ liệu indoor map lấy từ Supabase (`indoor_*`), không hardcode dữ liệu nghiệp vụ |
| Admin / Doctor / Patient — Unified QR Code (`location_qr_codes`) | FIXED (source double-submit & error mapping) / BLOCKED (live DB thiếu bảng & RPC từ Migration 004) | Unit/integration test **PASS** (bao gồm ownership bác sĩ, privacy, auto-revoke khi đổi phòng/trạng thái) |
| Doctor — Dashboard, Lịch làm việc, Lịch hẹn, Đơn thuốc, Chẩn đoán, Hồ sơ, Thông báo | PASS (unit/integration + live RLS verified) / NOT TESTED (manual UI E2E) | RLS chặn truy cập chéo hồ sơ bệnh nhân ngoài phạm vi |
| Patient — Auth, Hồ sơ, Tìm bác sĩ/cơ sở, Đặt/Đổi/Hủy lịch, Đơn thuốc, Nhắc thuốc, Thanh toán, GPS/OSRM/Indoor | PASS (unit/integration + live RLS verified) / NOT TESTED (manual UI E2E) | Xác minh `app_book_appointment`, `medication_reminders`, `payments`, `follow_ups` đều tồn tại trên live DB |
| Offline & Realtime | PASS (unit/integration tests) / NOT TESTED (multi-device live realtime) | `remote.ts` subscribe 4 kênh realtime tách biệt + tự `refreshRemote()` khi reconnect; offline queue không báo thành công giả |

---

## D. Bảng kết quả kiểm thử (Test Matrix)

| # | Test Case | Trạng thái | Kết quả thực tế / Chi tiết | File liên quan |
|---|---|---|---|---|
| 1 | `npm run typecheck` (`tsc --noEmit`) | PASS | 0 lỗi TypeScript sau khi sửa | Toàn dự án |
| 2 | `npx eslint .` (bao gồm các luật migration R1–R5) | PASS | 0 errors (chỉ còn 2 warnings ngoài `src/` trong `.github/modernize/...`) | `eslint.config.js`, `src/**` |
| 3 | `npm test` (16 suites, 54 unit/integration tests) | PASS | **54/54 PASS, 0 FAIL** (offline sync, QR, doctor absence & bulk reschedule, branch GPS/OSRM, medication/follow-up, no-show & refunds, indoor nav 2D/3D, SePay webhook, duplicate branch code & `SCHEMA_OUTDATED` mapping) | `tests/*.test.ts` |
| 4 | Live Supabase Auth & Env (`qjxdvjtozwmhwcbxagib`) | PASS | Đúng ref `qjxdvjtozwmhwcbxagib`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` hoạt động thật, đăng nhập Admin/Doctor/Patient thành công, sai mật khẩu trả `invalid_credentials` | `.env.local`, `src/core/config/env.ts`, `src/shared/platform/supabase.ts` |
| 5 | Live Supabase RLS (Anon / Admin / Doctor / Patient) | PASS | `anon` bị chặn bảng nhạy cảm; `doctor`/`patient` bị cô lập dữ liệu và bị chặn `FORBIDDEN` trên RPC quản trị | Live DB `qjxdvjtozwmhwcbxagib` |
| 6 | Live Supabase `app_admin_save_branch` (Create + Cleanup) | PASS | Tạo chi nhánh test thật trên `qjxdvjtozwmhwcbxagib` thành công và dọn sạch không ảnh hưởng dữ liệu thật | `src/core/data/branch-repository.ts` |
| 7 | Live Supabase Migration 004 (`gps_settings`, `location_qr_codes`, `location_qr_history`, `branches` mở rộng, bucket `floorplans`, 8 RPC) | BLOCKED | Live DB trả `PGRST205`/`PGRST202` do chưa chạy Migration 004 trên Supabase SQL Editor; không có quyền DDL từ máy cục bộ | `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql` |
| 8 | Manual Browser E2E (Playwright / thao tác trực tiếp mọi màn hình Admin/Doctor/Patient trên live prod) | NOT TESTED | Chưa cài Playwright trong repo và tránh tạo dữ liệu thử nghiệm trực tiếp lên tài khoản thật trên production | — |

---

## E. Danh sách file đã sửa trong đợt audit này

- `.env.local` — Chuẩn hóa `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` và đủ các biến `EXPO_PUBLIC_*` khớp `.env.example` cho project `qjxdvjtozwmhwcbxagib`.
- `src/core/errors.ts` — Thêm mã lỗi `SCHEMA_OUTDATED`.
- `src/core/data/remote.ts` — Map `PGRST202`, `PGRST205`, `42P01`, `42883`, `42703` sang `SCHEMA_OUTDATED`.
- `src/shared/i18n/vi.ts` — Bổ sung thông báo tiếng Việt rõ ràng cho `SCHEMA_OUTDATED`.
- `src/core/data/branch-repository.ts` — Validate `name`, `address`, `latitude`/`longitude`, và chống trùng `code` (ném `NAME_TAKEN`) trước khi gọi RPC cũng như ở chế độ local.
- `src/app/admin/branches.tsx` — Hiển thị `<ErrorState>` kèm nút thử lại khi tải danh sách chi nhánh hoặc lịch sử bị lỗi; bổ sung validate chi tiết tọa độ/email/trùng mã cơ sở kèm lỗi inline; hỗ trợ dấu phẩy thập phân; chặn double-submit.
- `src/features/branches/ui/admin-gps-settings-card.tsx` — Chặn double-submit khi lưu cấu hình GPS.
- `src/features/indoor/ui/admin-location-qr-panel.tsx` — Chặn double-submit khi tạo/thu hồi/thay thế QR.
- `src/features/indoor/ui/doctor-room-qr-card.tsx` — Chặn double-submit khi tạo/thu hồi QR phòng khám.
- `supabase/migrations/20261228_004_dynamic_gps_indoor_qr.sql` — Nâng cấp `idx_branches_code` thành unique partial index và thêm kiểm tra trùng `code` trong `app_admin_save_branch`.
- `tests/dynamic-gps-qr.test.ts` — Bổ sung regression test cho chống trùng mã cơ sở và mapping lỗi `SCHEMA_OUTDATED`.
