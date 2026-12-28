# BÁO CÁO ĐỒNG BỘ DỮ LIỆU ĐỊA ĐIỂM BÁC SĨ & BẢN ĐỒ NỘI VIỆN (DOCTOR LOCATION DATA SYNC)

**Cấu trúc dữ liệu bắt buộc:** `Chi nhánh (branches) → Tòa nhà (indoor_buildings) → Tầng (indoor_floors) → Phòng trên bản đồ chính thức (indoor_map_objects) → Bác sĩ (doctors / doctor_location_assignments)`

---

## 1. Các lỗi đồng bộ dữ liệu & Database phát hiện được

| # | Lớp / Bảng / RPC | Lỗi phát hiện | Nguyên nhân gốc | Cách sửa |
|---|---|---|---|---|
| 1 | `supabase/migrations/20261231_008_full_admin_permissions_and_integrity_fix.sql` (`app_admin_check_building_dependencies`, `app_admin_check_floor_dependencies`) | Lỗi PostgreSQL runtime `column "is_active" does not exist` khi kiểm tra ràng buộc xóa Tòa nhà / Tầng. | Bảng `public.doctor_location_assignments` (tạo ở Migration 006) dùng cột `status IN ('active','inactive','archived')`, không có cột `is_active`. | Sửa lại trong Migration `20261231_009_doctor_location_sync_and_integrity.sql` sang `status = 'active'`. |
| 2 | `doctor_location_assignments` ↔ `indoor_map_objects.doctor_ids` ↔ `doctors` | **Bác sĩ xuất hiện đồng thời ở 2 phòng (ghost doctor)** sau khi Admin chuyển bác sĩ từ P101 sang P202. | (a) `app_admin_save_doctor_assignment` và bản local chỉ đặt `is_primary = false` ở phân công cũ nhưng giữ nguyên `status = 'active'`. (b) Bản local push `doctor.id` vào `liveRoom.doctor_ids` của phòng mới nhưng **không gỡ** khỏi phòng cũ; bản SQL chưa cập nhật `indoor_map_objects.doctor_ids`. | Thêm `replace_primary` (mặc định `true` khi lưu phòng chính) để chuyển phân công chính cũ sang `inactive`; thêm hàm đồng bộ hai chiều `app_sync_doctor_map_objects` (SQL) và `syncDoctorMapObjects` (TS) gỡ `doctor_id` khỏi mọi phòng không còn phân công active và gắn đúng vào các phòng còn phân công active. |
| 3 | `app_admin_delete_doctor_assignment` (SQL & TS) | Khi gỡ phân công phòng của bác sĩ, `indoor_map_objects.doctor_ids` và `doctors.room_object_id`/`room` vẫn còn dữ liệu cũ. | Chỉ xóa dòng trong `doctor_location_assignments` mà không dọn bảng liên quan. | Tự động thăng cấp phân công active còn lại (nếu có) hoặc xóa trắng `building_id/floor_id/room_object_id/room` trên `doctors`, thu hồi QR phòng cũ và chạy `syncDoctorMapObjects`. |
| 4 | Phân quyền đổi phòng của Bác sĩ (`doctor/professional-form.tsx` & backend) | Bác sĩ có thể nhập tên phòng tự do qua `saveProfessional`, không kiểm tra bản đồ đã xuất bản và không đồng bộ `doctor_location_assignments` / `indoor_map_objects`. | Chưa có RPC đổi phòng chuyên biệt cho bác sĩ có kiểm tra phạm vi chi nhánh. | Bổ sung RPC `public.app_doctor_change_my_room` (Migration 009) và `doctorChangeMyRoom` (TS): kiểm tra `auth.uid()` thuộc `doctors`, chỉ cho phép đổi phòng thuộc **đúng `branch_id` hiện tại của bác sĩ** và thuộc bản đồ đã `published`, đồng bộ hai chiều nguyên tử (atomic) toàn bộ bảng, thu hồi QR cũ và gửi thông báo cho bệnh nhân có lịch sắp tới. |
| 5 | Thông báo lịch hẹn khi đổi phòng | Bệnh nhân có lịch hẹn `pending`/`confirmed` sắp tới không nhận được thông báo khi bác sĩ chuyển phòng. | Chưa có bước sinh `notifications` khi `room_object_id` thay đổi. | Tự động tạo thông báo `category = 'doctor_room_changed'` kèm `deep_link` chỉ đường mới cho các lịch hẹn sắp tới cùng chi nhánh; **không tự động hủy hoặc di chuyển lịch hẹn sang chi nhánh khác**. |
| 6 | Realtime & Cache (`src/core/data/remote.ts`, `indoor-repository.ts`) | Thay đổi trên `doctors`, `doctor_location_assignments`, `indoor_map_objects` không tự kích hoạt realtime refresh ở tab/thiết bị khác; `getAppointmentIndoorTarget` và `getDoctorIndoorWorkspace` tìm theo `doctor_ids` trước `room_object_id`. | Kênh Realtime chưa lắng nghe 3 bảng trên; thứ tự ưu tiên tra cứu phòng cũ có thể chọn nhầm phòng cũ. | Đăng ký Realtime cho `doctors`, `indoor_map_objects`, `doctor_location_assignments` (cả trong `supabase_realtime` publication ở Migration 009 và `src/core/data/remote.ts`); ưu tiên tra cứu `active primary assignment` → `doctor.room_object_id` → `doctor_ids` → `room.code`. |
| 7 | Loại đối tượng phòng (`doctor_office`) | Phòng có `object_type = 'doctor_office'` bị loại khỏi danh sách chọn phòng của bác sĩ. | `doctor-assignment-rules.ts` và Migration 006 chỉ cho phép `object_type = 'room'`. | Chấp nhận cả `'room'` và `'doctor_office'` đồng nhất từ domain rules, repository đến SQL RPC. |

---

## 2. Các bảng Database & Migration liên quan

- **Bảng liên quan:** `public.branches`, `public.indoor_buildings`, `public.indoor_floors`, `public.indoor_map_versions`, `public.indoor_map_objects`, `public.indoor_nav_nodes`, `public.indoor_nav_edges`, `public.doctors`, `public.doctor_location_assignments`, `public.appointments`, `public.time_slots`, `public.location_qr_codes`, `public.notifications`, `public.audit_logs`.
- **Migration mới đã tạo (idempotent, không xóa dữ liệu thật, không chứa dữ liệu mẫu):**
  - `supabase/migrations/20261231_009_doctor_location_sync_and_integrity.sql`
    - Sửa `app_admin_check_building_dependencies` & `app_admin_check_floor_dependencies` (`status = 'active'`).
    - Tạo `app_sync_doctor_map_objects(UUID)`.
    - Nâng cấp `app_admin_save_doctor_assignment(JSONB)` và `app_admin_delete_doctor_assignment(TEXT, TEXT)`.
    - Tạo `app_doctor_change_my_room(TEXT, TEXT, TEXT, TEXT)`.
    - Đưa `doctors`, `indoor_map_objects`, `doctor_location_assignments` vào `supabase_realtime`.

---

## 3. File mã nguồn dữ liệu đã chỉnh sửa

- `src/core/domain/types.ts` — Thêm `NotificationCategory` `'doctor_room_changed'`.
- `src/core/domain/doctor-assignment-rules.ts` — Hỗ trợ `room` + `doctor_office`, thêm `getRoomAssignedDoctors()` (trả về thông tin công khai không nhạy cảm, chống trùng lặp phòng cũ).
- `src/features/admin/model/forms.ts` & `src/features/admin/ui/labels.ts` — Bắt buộc `branch_id`, `building_id`, `floor_id`, `room_object_id` trong `validateDoctorDraft`.
- `src/core/data/indoor-repository.ts` — Đồng bộ hai chiều `syncDoctorMapObjects`, thông báo `notifyUpcomingPatientsOfRoomChange`, `listPublishedMapRoomDoctors`, `doctorChangeMyRoom`, ưu tiên `room_object_id` trong `getAppointmentIndoorTarget` & `getDoctorIndoorWorkspace`.
- `src/core/data/remote.ts` — Bổ sung Realtime subscription cho `doctors`, `indoor_map_objects`, `doctor_location_assignments`.
- `src/features/indoor/hooks/use-indoor.ts` — Export `usePublishedMapRoomDoctors` & `useDoctorChangeMyRoom`.
