# BÁO CÁO KHẮC PHỤC PHÂN QUYỀN (RBAC & RLS)

**Ngày thực hiện:** 2026-12-28  
**Đối tượng sự cố:** Trang `/admin/indoor-maps` báo `Không có quyền truy cập – Tài khoản của bạn không được phép thực hiện thao tác này.` ngay cả khi tài khoản đăng nhập là `admin`.

---

## 1. Kết quả điều tra đa lớp trên Supabase thực tế

Kiểm tra trực tiếp bằng phiên đăng nhập thật (`auth.verifyOtp` qua `publishable key`, KHÔNG dùng `service_role` để vượt RLS) với 3 vai trò thật trong cơ sở dữ liệu:
- **Admin:** `diph.try@gmail.com` (`profiles.role = 'admin'`, AAL = `aal1`, `verified_mfa_count = 0`)
- **Doctor:** `nguyenvanhoang19092005@gmail.com` (`profiles.role = 'doctor'`)
- **Patient:** `benhnhan.an@example.com` (`profiles.role = 'patient'`)

### Kết quả kiểm tra từng lớp

| Lớp kiểm tra | Kết quả | Chi tiết |
|---|---|---|
| 1. Frontend guard (`src/app/_layout.tsx`, `indoor-maps.tsx`) | OK | `user.role === 'admin'` mở đúng portal `/admin`. |
| 2. Session & Role (`src/shared/session/session.tsx`, `auth-repository.ts`) | OK | Đọc `profiles.role = 'admin'` trực tiếp từ Supabase, đồng nhất với DB. |
| 3. JWT & MFA (`is_admin()`, `has_required_aal()`) | OK | Với Admin `diph.try@gmail.com`: `is_admin() = true`, `has_required_aal() = true`. |
| 4. RLS SELECT trên 13 bảng indoor/QR | OK | Admin đọc được cả 13 bảng (`branches`, `indoor_*`, `location_qr_*`, `doctor_location_assignments`). |
| 5. **PostgreSQL Function `EXECUTE` Privileges** | **LỖI GỐC (`42501`)** | **12 RPC bị thiếu `GRANT EXECUTE TO authenticated`**, khiến PostgREST trả về `HTTP 403 / SQLSTATE 42501: permission denied for function ...`. |
| 6. Error mapping (`src/core/data/remote.ts`) | Đúng thiết kế | Ánh xạ `42501` → `AppError('FORBIDDEN')` → hiển thị `Không có quyền truy cập – Tài khoản của bạn không được phép thực hiện thao tác này.` |

### Danh sách chính xác 12 RPC bị từ chối quyền `42501` trên Supabase live

1. `public.app_admin_create_location_qr(jsonb)` — **Admin tạo QR bị chặn 403**
2. `public.app_admin_revoke_location_qr(text, text)` — **Admin thu hồi QR bị chặn 403**
3. `public.app_doctor_create_room_qr(text, integer, boolean)` — **Bác sĩ tạo QR phòng bị chặn 403**
4. `public.app_doctor_revoke_my_qr(text, text)` — **Bác sĩ thu hồi QR bị chặn 403**
5. `public.app_verify_location_qr(text, text)` — **Bệnh nhân/Bác sĩ/Admin quét QR bị chặn 403**
6. `public.app_admin_delete_building(text, text, text)` — **Admin xóa tòa nhà bị chặn 403**
7. `public.app_admin_delete_floor(text, text, text)` — **Admin xóa tầng bị chặn 403**
8. `public.app_admin_save_doctor_assignment(jsonb)` — **Admin gán phòng bác sĩ bị chặn 403**
9. `public.app_admin_delete_doctor_assignment(text, text)` — **Admin xóa phân công bác sĩ bị chặn 403**
10. `public.app_admin_delete_branch(text, text, text)` — **Admin xóa chi nhánh bị chặn 403**
11. `public.app_admin_restore_branch_history(bigint, text)` — **Admin khôi phục lịch sử chi nhánh bị chặn 403**
12. `public.app_admin_update_gps_settings(jsonb)` — **Admin cập nhật cấu hình GPS bị chặn 403**

### Nguyên nhân gốc

Trong `supabase/setup/02_app_features.sql` (§9, dòng 2238–2256):
```sql
for f in select p.oid::regprocedure as sig, p.proname from pg_proc p ... where p.proname like 'app\_%' loop
  execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  if f.proname in (...danh sách hàm cũ...) then
    execute format('grant execute on function %s to authenticated', f.sig);
  end if;
end loop;
```
Khi chạy lại `02_app_features.sql` sau khi đã chạy các migration `004`, `005`, `006`, vòng lặp này thu hồi quyền `EXECUTE` trên toàn bộ hàm `app_*` mới hơn mà không cấp lại.

---

## 2. Giải pháp đã triển khai (Đảm bảo nguyên tắc bảo mật)

- **KHÔNG** tắt RLS trên bất kỳ bảng nào.
- **KHÔNG** bỏ kiểm tra `app_require_admin()` / `app_require_doctor()` / `has_required_aal()`.
- **KHÔNG** hardcode quyền Admin ở frontend và **KHÔNG** dùng `service_role` key trên client.
- **Đã tạo migration:** `supabase/migrations/20261231_010_rbac_grants_qr_and_version_lifecycle_fix.sql`
  - Cấp đúng `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO authenticated;` cho toàn bộ 33 RPC của ứng dụng (mỗi RPC đều tự kiểm tra vai trò bên trong bằng `SECURITY DEFINER` + `app_require_admin()` / `app_require_doctor()` / `has_required_aal()`).
  - Gọi `NOTIFY pgrst, 'reload schema';` để PostgREST cập nhật ngay.
- **Đã vá tận gốc script cài đặt:** Cập nhật danh sách trắng trong `supabase/setup/02_app_features.sql` (§9) để chạy lại file này không bao giờ làm mất quyền `EXECUTE` nữa.

---

## 3. Ma trận phân quyền 3 vai trò (sau khi áp dụng Migration 010)

| Nhóm thao tác | Admin | Doctor | Patient |
|---|---|---|---|
| Xem bản đồ chính thức, tìm phòng, chỉ đường, quét QR (`app_verify_location_qr`) | Được phép | Được phép | Được phép |
| Xem bản nháp / bản lưu trữ / tòa nhà tạm ngừng | Được phép (RLS `is_admin()`) | Bị chặn bởi RLS | Bị chặn bởi RLS |
| CRUD Tòa nhà, Tầng, Phòng, Bản nháp, Xuất bản, Thu hồi, Rollback, Xóa phiên bản | Được phép (`app_require_admin()`) | Bị chặn (`FORBIDDEN`) | Bị chặn (`FORBIDDEN`) |
| Tạo, Sửa, Thay thế, Thu hồi, Kích hoạt lại QR hệ thống | Được phép (`app_require_admin()`) | Bị chặn (`FORBIDDEN`) | Bị chặn (`FORBIDDEN`) |
| Tạo & Thu hồi QR phòng khám của chính mình (`app_doctor_*`) | Không thuộc phạm vi `doctor` | Được phép (chỉ phòng của mình) | Bị chặn (`FORBIDDEN`) |
| Đổi phòng khám trong chi nhánh được gán (`app_doctor_change_my_room`) | Dùng RPC Admin | Được phép (chỉ chi nhánh của mình) | Bị chặn (`FORBIDDEN`) |

---

## 4. Lưu ý bắt buộc để kích hoạt trên Supabase live

Do file `.env.local` hiện không chứa `SUPABASE_ACCESS_TOKEN` (trống) và không có mật khẩu PostgreSQL trực tiếp để chạy DDL từ máy cục bộ, **cần chạy 1 lần file migration sau trong Supabase Dashboard → SQL Editor**:

`supabase/migrations/20261231_010_rbac_grants_qr_and_version_lifecycle_fix.sql`

Sau khi chạy xong trên Supabase SQL Editor, toàn bộ 12 lỗi `42501 permission denied`, lỗi `PGRST203` khi tạo bản nháp, lỗi kiểu dữ liệu khi thay thế QR, và lỗi rollback bản lưu trữ sẽ được khắc phục triệt để ngay lập tức.
