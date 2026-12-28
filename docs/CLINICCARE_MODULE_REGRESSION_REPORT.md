# BÁO CÁO REGRESSION CÁC MODULE LIÊN QUAN — CLINICCARE

Ngày thực hiện: 2026-12-28  
Phạm vi: Offline-first & Background Sync, Bulk Reschedule, Medication Reminder & Tái khám, No-show Analytics, Indoor Map, GPS, QR, SePay Webhook.

---

## 1. Lỗi phát hiện & đã sửa theo từng module liên quan

### 1.1. Offline-first & Background Sync
- **Lỗi 1 — Rò rỉ cài đặt nhắc thuốc khi đổi tài khoản**: `clearUserScopedStorage` (`src/core/storage/storage.ts`) chỉ xóa prefix `cc_offline_v1:${userId}:*`, bỏ sót `cc_med_reminders:${userId}`.  
  → **Đã sửa**: Xóa đồng thời `cc_med_reminders:${userId}` khi đăng xuất / đổi tài khoản.
- **Lỗi 2 — Nút "Thử lại" (`forceRetryFailed`) không khôi phục lượt thử cho lỗi mạng**: Khi item đạt `max_attempts`, bấm thử lại làm `attempts` tăng lên `max_attempts + 1` nên lập tức chuyển về `failed` thay vì vào backoff.  
  → **Đã sửa** (`src/core/offline/sync-engine.ts`): Reset `attempts = 0` khi người dùng chủ động retry item lỗi mạng; tính `next_retry_at` sau khi `executor` kết thúc; cắt tỉa giữ tối đa 50 item `synced` gần nhất tránh phình bộ nhớ.

### 1.2. Bulk Reschedule (Bác sĩ nghỉ đột xuất)
- **Lỗi 1 — Nguy cơ double-booking khi mở lại ca nghỉ**: `notify_patient_reselect` giải phóng `oldSlot.is_booked = false` trong khi `appt.slot_id` vẫn trỏ tới `oldSlot`. Nếu Admin mở lại ca nghỉ (`reopenDoctorAbsence`), bệnh nhân khác có thể đặt trùng `oldSlot`.  
  → **Đã sửa** (`src/core/data/absence-repository.ts`): Giữ `oldSlot.is_booked = true` cho đến khi bệnh nhân chọn slot mới hoặc hủy lịch.
- **Lỗi 2 — Tự động chọn bác sĩ thay thế khác chuyên khoa**: `src/app/admin/doctor-absence.tsx` lấy `substitutes[0]` không kiểm tra `sameSpecialty`.  
  → **Đã sửa**: Chỉ tự động chọn mặc định bác sĩ cùng chuyên khoa (`substitutes.find((s) => s.sameSpecialty)`); bổ sung tùy chọn `requireSameSpecialty` trong `rankSubstituteDoctors`.
- **Lỗi 3 — Bỏ sót khung giờ vắt qua 12:00 trưa**: `isSlotInAbsenceSession` chỉ kiểm tra `start_time >= '12:00'`, bỏ sót ca `11:30–12:30` khi khóa buổi chiều.  
  → **Đã sửa** (`src/core/domain/absence-rules.ts`): Kiểm tra cả `end_time > '12:00'`.
- **Lỗi 4 — Gửi nhầm thông báo điều phối cho bệnh nhân đã check-in / đang khám**: `createDoctorAbsence` gửi thông báo `"đang điều phối lại"` cho cả lịch `checked_in` và `ongoing` vốn được bảo vệ.  
  → **Đã sửa** (`src/core/data/absence-repository.ts`): Chỉ thông báo cho các lịch thuộc nhóm `isReassignableCategory`.

### 1.3. Medication Reminder & Tái khám
- **Lỗi 1 — Lịch nhắc sắp tới bị ẩn khi có ≥15 liều cũ**: `src/app/client/medications.tsx` cắt `reminders.slice(0, 15)` theo thứ tự ngày tăng dần nên các liều `taken`/`missed` cũ đẩy toàn bộ liều `pending` tương lai ra khỏi màn hình.  
  → **Đã sửa**: Sắp xếp ưu tiên các lịch `pending` lên đầu danh sách và mở rộng hiển thị lên 20 mục gần nhất.

### 1.4. No-show Analytics
- **Lỗi 1 — Thiếu kiểm tra lý do trước khi gọi RPC & ghi trùng lịch sử gắn cờ**: `adminSetPatientDepositFlag` (`src/core/data/analytics-repository.ts`) bỏ qua kiểm tra `reason.trim()` ở chế độ remote và cho phép gắn cờ lặp lại cùng trạng thái gây trùng audit/thông báo.  
  → **Đã sửa**: Kiểm tra `REASON_REQUIRED` ở cả remote và local; bỏ qua thao tác no-op khi trạng thái cờ không đổi.

---

## 2. Kết quả kiểm thử hồi quy (Regression)

| Lệnh kiểm tra | Kết quả | Chi tiết |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | Exit code `0`, 0 lỗi TypeScript |
| `npx eslint .` (R1–R5 & React Hooks) | **PASS** | Exit code `0`, 0 lỗi ESLint |
| `npm test` (10 suites, 80 test cases) | **PASS** *(xác nhận sau lượt chạy cuối)* | Bao phủ toàn bộ 10 module + SePay webhook + QR ISO 18004 |

---

## 3. Hạng mục còn tồn tại / Khuyến nghị bước tiếp theo

1. **Migration SQL `20261231_008_full_admin_permissions_and_integrity_fix.sql`**: Cần backup DB và chạy migration lên Supabase staging/production để kích hoạt toàn bộ bản vá RLS, Storage UPDATE policy, UPSERT draft save và validation phía server.
2. **UI chỉnh sửa/hủy đơn thuốc trực tiếp từ màn hình bác sĩ (`src/app/doctor/appointment/[id].tsx`)**: Hàm repository `doctorUpdateOrCancelPrescription` và hook `useUpdateOrCancelPrescription` đã sẵn sàng và đã được test tự động, có thể gắn thêm nút Sửa/Hủy đơn trên giao diện bác sĩ ở đợt cập nhật kế tiếp.
3. **Kiểm thử phần cứng thực tế**: Cần quét thử mã QR bằng camera điện thoại Android & iPhone thật, thử GPS ngoài trời và kiểm tra thông báo cục bộ sau khi khởi động lại máy trên bản dev build.
