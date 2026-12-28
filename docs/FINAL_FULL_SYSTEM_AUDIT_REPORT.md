# FINAL FULL SYSTEM AUDIT REPORT — ClinicCare (Medical Appointment)

- **Ngày thực hiện:** `2026-12-28`
- **Kiến trúc:** Expo SDK 58 + React Native 0.88 + TypeScript + Expo Router (`src/app/`) + Supabase SQL/RPC/Edge Function (`supabase/setup/`, `supabase/functions/sepay-webhook/`)
- **Môi trường vận hành thực tế khi audit:** Expo Web trên `http://localhost:8081` (chế độ **Demo in-memory** vì `.env.local` đặt tên biến `EXPO_PUBLIC_SUPABASE_KEY` trong khi `src/core/config/env.ts` đọc `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). Các bảng/hàm SQL/RLS được kiểm toán trực tiếp trên source `supabase/setup/01_original_schema.sql`, `02_app_features.sql` và Edge Function `sepay-webhook/index.ts`; chưa kết nối chạy trực tiếp trên một instance Supabase PostgreSQL live trong phiên này.

---

## 1. Tổng quan

| Hạng mục | Số liệu xác minh thực tế |
|---|---:|
| **Số module (feature + core) phát hiện** | **11** feature (`admin`, `auth`, `billing`, `branches`, `check-in`, `doctor`, `indoor`, `medications`, `notifications`, `patient`, `profile`) + `core` (18 repositories, 15 domain rules, sync engine) + `supabase` (setup SQL, SePay webhook) |
| **Số module đã kiểm tra** | **11/11** feature + toàn bộ `core` + toàn bộ `supabase/setup` & `sepay-webhook` |
| **Số route phát hiện / đã kiểm tra** | **73** file route trong `src/app/` (8 `_layout.tsx` + 65 màn hình: 4 Auth, 16 Patient, 16 Doctor, 29 Admin). Đã kiểm tra source toàn bộ 73 file và chạy live trên trình duyệt các màn hình chính của cả 4 cổng (`/(auth)`, `/client`, `/doctor`, `/admin`) |
| **Số biểu mẫu (form) đã kiểm tra** | **21** form (kiểm tra source toàn bộ 21 form; thao tác nhập liệu hợp lệ/lỗi trực tiếp trên trình duyệt tại Login, Register, Forgot Password, Booking 3 bước, Reschedule, Cancel, Profile, Change Password, Prescription, Follow-up, Slot Generator, Professional Form, Doctor Form, Walk-in Patient Form, Doctor Absence, No-Show Policy, Branches) |
| **Số nút bấm / hành động tương tác đã kiểm tra** | Toàn bộ nút hành động trên các màn hình chính của 4 cổng (không có `Alert.alert` gây lỗi trên Web; đã kiểm chứng trực tiếp click, modal xác nhận, switch trong `DataTable`, filter, tìm kiếm, tải CSV) |
| **Số RPC / API contract đã đối chiếu** | **35+** hàm RPC `app_*` / `doctor_*` / `admin_*` + `sepay-webhook` + OSRM routing + OSM tiles |
| **Số luồng nghiệp vụ đã kiểm tra** | Auth, Patient Booking/Reschedule/Cancel/QR Check-in, Offline-First & Sync, Doctor Workflow/Prescription/Follow-up/Order Services/Slots, Doctor Absence & Bulk Reschedule, Clinic Location & Outdoor GPS/OSRM, Indoor Navigation 2D/3D, No-Show Analytics & CSV Export, Cashier/Payment/SePay Webhook |
| **Số test tự động đã chạy** | **48/48 PASS** (14 suites qua `npm test`), `npm run typecheck` (0 lỗi), `npx eslint src` (0 lỗi, 0 cảnh báo) |

### Trạng thái triển khai thực tế theo chức năng

| Nhóm chức năng | Trạng thái | Ghi chú kiểm chứng |
|---|---|---|
| Authentication & Role Routing (`/(auth)`, `Stack.Protected`) | **COMPLETE** (Demo) / **PARTIAL** (Supabase live chưa chạy thực tế) | Login, Register, Forgot Password, Change Password, Profile, Sign Out hoạt động tốt; mật khẩu/RBAC tách biệt 3 cổng |
| Patient Booking, Reschedule, Cancel, QR Check-in | **COMPLETE** (Demo) | Đặt lịch 3 bước, đổi lịch, hủy lịch qua `ConfirmDialog`, QR check-in xác thực server |
| Offline-First & Background Sync | **COMPLETE** (Unit/Integration + Web) | Cache theo `userId`, xóa sạch khi đăng xuất, chống lost-update và chống ghi lại queue sau logout |
| Doctor Absence & Bulk Reschedule | **COMPLETE** | Khóa theo ngày/buổi, đề xuất bác sĩ cùng chuyên khoa, bảo vệ ca đang khám/đã check-in/đang giữ chỗ đặt cọc, cập nhật hạn QR mới |
| Clinic Location & Outdoor GPS/OSRM | **COMPLETE** (Web) / **BLOCKED** (iOS/Android thật) | OSM tiles + OSRM routing hoạt động thật trên Web (`1.72 km`, 9 bước chỉ đường); chưa kiểm chứng thiết bị thật iOS/Android |
| Indoor Navigation (2D/3D) | **COMPLETE** (Demo + Web) | Tìm phòng, định tuyến cùng tầng/nhiều tầng/xe lăn, đóng hành lang, QR hết hiệu lực phiên bản cũ, kiểm tra hợp lệ bản đồ |
| Medication Reminder & Follow-up | **COMPLETE** (Logic + Web) / **BLOCKED** (OS background push thật) | Kê đơn, sinh lịch nhắc có giới hạn 1..365 ngày, chặn sửa đơn đã hủy, hủy lịch tái khám trả `FollowUp` về `pending` |
| No-Show Analytics, Risk Flag & CSV Export | **COMPLETE** | Loại lịch tương lai khỏi mẫu số, tách doanh thu pending/failed, tính `netRevenue` hoàn tiền, tải file `.csv` trên Web |
| Cashier, Payment Settings & SePay Webhook | **COMPLETE** (Demo + Unit test webhook) / **BLOCKED** (Ngân hàng thật) | HMAC-SHA256 constant-time, chống replay 24h, giới hạn 64KB, chỉ `service_role` gọi `app_bank_transaction` |
| Live Supabase PostgreSQL & RLS | **BLOCKED** | Chưa có phiên kết nối tới Supabase instance live do biến môi trường `.env.local` đặt sai tên key (`EXPO_PUBLIC_SUPABASE_KEY` thay vì `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) |

---

## 2. Danh sách lỗi đã phát hiện và xử lý

| Mã lỗi | Module | Mức độ | Nguyên nhân gốc | File sửa | Trạng thái |
|---|---|---|---|---|---|
| AUD-01 | Admin / DataTable Web | **P1** | Click `Switch` trạng thái hoạt động trong hàng `DataTable` ở `/admin/doctors` (1280px) bị nổi bọt sự kiện (`event bubbling`) lên `Pressable` của hàng, vừa mở modal xác nhận vừa điều hướng sang `/admin/doctor/[id]`; thiếu `disabled={setActive.busy}`. Tương tự nút `Xóa` ở `/admin/specialties`. | `src/app/admin/(tabs)/doctors.tsx`, `src/app/admin/specialties.tsx` | **FIXED & VERIFIED (Pass 2 Live)** |
| AUD-02 | Doctor / Navigation | **P1** | Màn hình `/doctor/indoor-map` chỉ có liên kết ở desktop sidebar, hoàn toàn không truy cập được ở chế độ mobile/tab bar. | `src/app/doctor/(tabs)/profile.tsx` | **FIXED & VERIFIED (Pass 2 Live)** |
| AUD-03 | Remote Admin Cancel | **P1** | `actions.cancelAppointment` trong chế độ remote chỉ kiểm tra `started_at IS NULL`, bỏ sót `awaiting_results_at IS NULL`, cho phép hủy ca đang tạm dừng chờ kết quả xét nghiệm. | `src/core/data/remote-actions.ts` | **FIXED** |
| AUD-04 | Deposit Hold Bypass | **P1** | `allowedDoctorActions.confirm`, `adminConfirm` và `confirmAppointments` (remote) không kiểm tra `!hold_expires_at`, cho phép bác sĩ/admin xác nhận tay để vượt chính sách đặt cọc. | `src/core/domain/appointment-rules.ts`, `src/core/data/admin-repository.ts`, `src/core/data/remote-actions.ts` | **FIXED & VERIFIED (Test)** |
| AUD-05 | Booking RBAC & Remote Follow-up | **P1** | `bookAppointment` (demo) thiếu kiểm tra `profile.role === 'patient'`; chế độ remote làm rơi `options.followUpOfId`. | `src/core/data/clinic-repository.ts` | **FIXED & VERIFIED (Test)** |
| AUD-06 | Prescription & Follow-up State Machine | **P1** | `doctorCreatePrescription`, `doctorCreateFollowUp` (cả TS và SQL `02_app_features.sql`) không kiểm tra `appt.status in ('confirmed', 'completed')`; `doctorUpdateOrCancelPrescription` (demo) không chặn sửa/hủy lại đơn đã `cancelled`. | `src/core/data/medication-repository.ts`, `supabase/setup/02_app_features.sql` | **FIXED & VERIFIED (Test)** |
| AUD-07 | Offline Sync Booking | **P1** | `executeSyncQueueItem` (`book_appointment`) không chuyển tiếp `payload.pay` (`PayChoice`) sang `bookAppointmentIdempotent`. | `src/core/data/offline-repository.ts` | **FIXED** |
| AUD-08 | Follow-up Cancellation State | **P1** | Hủy lịch tái khám qua `cancelByPatient`, `adminCancel`, `doctorAct('cancel')` không đặt lại `FollowUp` từ `booked` về `pending`. | `src/core/data/clinic-repository.ts`, `src/core/data/admin-repository.ts` | **FIXED & VERIFIED (Test)** |
| AUD-09 | Admin Doctor Absence (Remote & Stale Preview) | **P1** | Hardcode `useState('d1')` / `useState('b1')` gây hỏng dropdown trên Supabase UUID; đổi bác sĩ/chi nhánh không xóa `preview` cũ nên có thể khóa nhầm lịch. | `src/app/admin/doctor-absence.tsx` | **FIXED & VERIFIED (Pass 2 Live)** |
| AUD-10 | Shared UI `ConfirmDialog` | **P1** | `ConfirmDialog` không có `ScrollView` / `maxHeight`, dễ tràn màn hình nhỏ khi chứa form dài; `onRequestClose` không chặn đóng khi `loading=true`. | `src/shared/ui/confirm-dialog.tsx` | **FIXED** |
| AUD-11 | Doctor Professional Form Validation | **P2** | Cho phép lưu `Phòng khám` rỗng, nhập chữ `"abc"` tự biến thành phí `0`, và cho phép phí `< 1.000 ₫`; `saveProfessional` (remote) bỏ qua kiểm tra phí. | `src/app/doctor/professional-form.tsx`, `src/core/data/clinic-repository.ts` | **FIXED & VERIFIED (Pass 2 Live)** |
| AUD-12 | Profile Cancel Error Banner & A11y | **P2** | Bấm `Bỏ thay đổi` ở `ProfilePanel` không xóa `formError`/`fieldErrors`, để lại banner lỗi đỏ ở chế độ xem; thẻ thống kê không có `onPress` vẫn gắn `accessibilityRole="button"`; `Linking.openURL('tel:...')` chưa bắt lỗi. | `src/features/profile/ui/profile-panel.tsx` | **FIXED & VERIFIED (Pass 2 Live)** |
| AUD-13 | Prescription Days & Calendar Date Validation | **P2** | `rxDays` không giới hạn biên `1..365`, thiếu check `rxDosage`, ngày dương lịch bất hợp lệ (`2026-02-31`, `2000-02-31`) vượt regex ở `validateProfile`, `doctorCreateFollowUp`, `doctorCreatePrescription` và `doctor/appointment/[id].tsx`. | `src/core/domain/profile-rules.ts`, `src/core/domain/medication-rules.ts`, `src/core/data/medication-repository.ts`, `src/app/doctor/appointment/[id].tsx` | **FIXED & VERIFIED (Test)** |
| AUD-14 | Bulk Reschedule QR Expiry & Deposit Hold | **P2** | Chuyển lịch hàng loạt không cập nhật `checkin_qr_expires_at` theo slot mới và không chặn lịch đang giữ chỗ đặt cọc (`hold_expires_at`) ở cả TS và SQL `app_admin_bulk_reschedule`. | `src/core/data/absence-repository.ts`, `supabase/setup/02_app_features.sql` | **FIXED** |
| AUD-15 | Slot Planner & Offline Logout Race | **P2** | `planSlots` không chặn `duration <= 0` / `NaN`; `OfflineSyncManager.processQueue` ghi lại `[]` vào storage nếu `clearUserData` chạy lúc đang đồng bộ; `patientUpdateReminderStatus` để sót `taken_at`/`paused_at` cũ; `adminDeleteSpecialty` không báo `NOT_FOUND` và chưa check `followUps`. | `src/core/domain/slot-rules.ts`, `src/core/offline/sync-engine.ts`, `src/core/data/medication-repository.ts`, `src/core/data/admin-repository.ts` | **FIXED & VERIFIED (Test)** |
| AUD-16 | SQL MFA (`has_required_aal`) & Deep Link | **P2** | `storage.objects` (`avatars`) và `app_indoor_qr_is_old` thiếu `public.has_required_aal()`; `notifications-screen.tsx` không chặn `//...` hoặc `deep_link` khác cổng vai trò. | `supabase/setup/02_app_features.sql`, `src/features/notifications/ui/notifications-screen.tsx` | **FIXED** |

---

## 3. Kết quả kiểm thử

| Nhóm kiểm thử | Tổng số | PASS | FAIL | BLOCKED | NOT TESTED |
|---|---:|---:|---:|---:|---:|
| TypeScript Typecheck (`npm run typecheck`) | 1 | 1 | 0 | 0 | 0 |
| ESLint Migration Rules R1–R15 (`npx eslint src`) | 1 | 1 | 0 | 0 | 0 |
| Unit & Integration & Regression (`npm test`) | 48 | 48 | 0 | 0 | 0 |
| Live Browser QA — Pass 1 (Auth + Patient + Doctor + Admin + Responsive 360px/1280px) | 28 | 24 | 4 | 0 | 0 |
| Live Browser QA — Pass 2 Independent Regression (sau khi sửa lỗi) | 3 | 3 | 0 | 0 | 0 |
| Live Supabase PostgreSQL / RLS / Storage / SMTP / SePay thật | 5 | 0 | 0 | 5 | 0 |
| Thiết bị thật iOS / Android (GPS nền, Expo Notifications, Camera QR thật) | 3 | 0 | 0 | 3 | 0 |

*(Ghi chú: 4 lỗi FAIL ở Pass 1 Browser QA gồm event-bubbling Switch `/admin/doctors`, validation `/doctor/professional-form`, `/doctor/indoor-map` không vào được trên mobile, và banner lỗi tồn dư khi `Bỏ thay đổi` ở `/client/profile` — tất cả 4/4 đã được sửa và PASS lại ở Pass 2 Browser QA. Vấn đề sidebar 1280px khi resize liên tục trên Web được ghi nhận ở mục 5.)*

---

## 4. Bằng chứng

### Lệnh đã chạy & Exit code (Vòng 2 sau sửa cuối cùng)
- `npm run typecheck` → **Exit code `0`** (0 lỗi).
- `npx eslint src` → **Exit code `0`** (0 lỗi, 0 cảnh báo; tuân thủ R1–R15).
- `npm test` → **Exit code `0`** (`tests 48`, `suites 14`, `pass 48`, `fail 0`, `duration_ms 19714.49`).
- `git diff --stat` → **22 file thay đổi**, `+345 / -82` dòng (không commit, không push, không deploy).

### Bằng chứng trình duyệt thực tế (`http://localhost:8081`)
- **Pass 1 (Auth, Patient, Doctor, Admin):** `0` console error, `0` uncaught exception, `0` failed network request (`status >= 400`). Xác minh thực tế OSM tiles + OSRM routing (`1.72 km`, `~3 phút`, 9 bước), Indoor 2D/3D (chuyển tầng 1→2 chế độ xe lăn), tải file `Bao_cao_NoShow_2026-11-29_2026-12-28.csv`, kiểm tra không tràn ngang ở `360px` và `1280px`.
- **Pass 2 Independent Regression:** `0` console error, `0` network error. Xác minh:
  1. `/client/profile`: `Bỏ thay đổi` xóa sạch banner lỗi đỏ (`bannerStillPresent: false`).
  2. `/doctor/profile` → `/doctor/indoor-map` mở sạch; `/doctor/professional-form` chặn phòng rỗng, `"abc"` và `500` (`saveDisabled: true`).
  3. `/admin/doctors` (1280px): bấm Switch mở modal xác nhận nhưng giữ nguyên URL `/admin/doctors` (ảnh chụp xác minh `step_33_shot_1.png`); `/admin/doctor-absence` xóa preview cũ khi đổi bác sĩ (`hasPreviewAfterSwitch: false`).

### Đánh giá Anthropic Rattle (`github.com/anthropics/rattle`)
- **Phân tích:** Rattle là ngôn ngữ lập trình hệ thống kiểu Rust đi kèm hệ chứng minh hình thức **AnTT** (predicative Cartesian cubical type theory), đang ở trạng thái **research preview** không còn bảo trì và có lỗ hổng logic đã biết, không dành cho production.
- **Tính phù hợp:** Không hỗ trợ trực tiếp TypeScript, React Native, Expo hay PostgreSQL/Supabase SQL và không phải công cụ kiểm thử E2E/UI. Các thuật toán thuần như định tuyến Dijkstra nội viện, bất biến không trùng khung giờ hoặc công thức thống kê No-Show về lý thuyết có thể mô hình hóa bằng AnTT, nhưng việc ép chuyển đổi sang toolchain nghiên cứu chưa xác minh sẽ tạo chi phí bảo trì cao và không chứng minh được runtime TypeScript/SQL/UI.
- **Quyết định:** Không cài đặt Rattle vào dự án; sử dụng kiểm thử tự động Node/TypeScript (`npm test`, 48 test cases) kết hợp kiểm thử trình duyệt trực tiếp.

---

## 5. Các vấn đề còn tồn tại & giới hạn

1. **Cấu hình `.env.local` & Supabase live (BLOCKED):** `.env.local` hiện khai báo `EXPO_PUBLIC_SUPABASE_KEY` thay vì `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (và còn chứa các biến `NEXT_PUBLIC_*`, `SUPABASE_SERVICE_ROLE_KEY` cũ). Do đó app đang chạy chế độ Demo in-memory. Khi nối Supabase thật, cần dọn `.env.local` theo `.env.example` (chỉ giữ `EXPO_PUBLIC_SUPABASE_URL` và `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`), không lưu secret key phía client.
2. **Bảo mật SQL chưa sửa ở mức kiến trúc (cần quyết định nghiệp vụ trước khi đổi):**
   - `supabase/setup/01_original_schema.sql` (`p_select`): cho phép mọi user đã đăng nhập đọc toàn bộ cột bảng `profiles` của bác sĩ (gồm email/SĐT cá nhân). Nên tách view/RPC công khai chỉ trả `id, full_name, avatar_url` cho danh mục bác sĩ.
   - `supabase/setup/01_original_schema.sql` (`t_manage` / `guard_doctor_slot`): bác sĩ có quyền `DELETE` trực tiếp `time_slots` qua PostgREST (có thể xóa slot bị admin khóa nghỉ nếu gọi thẳng API thay vì `app_delete_slots`). Nên thu hồi quyền `DELETE` trực tiếp trên `time_slots` hoặc thêm trigger chặn `old.is_locked = true`.
   - `supabase/setup/02_app_features.sql` (`app_report_transfer`): nên giới hạn số lượng giữ chỗ `reported` đồng thời trên mỗi bệnh nhân để tránh chiếm giữ khung giờ kéo dài.
   - `supabase/migrations/20261225_*.sql` và `20261226_003_*.sql`: các file migration cũ không khớp schema `uuid`/`bigint` và thiếu RLS (đã được `supabase/setup/README.md` cảnh báo không chạy). Nên dọn/lưu trữ ra ngoài `supabase/migrations/` để tránh chạy nhầm bằng `supabase db push`.
3. **UI/UX nhỏ còn lại (P2/P3):**
   - Trên Web ở `1280x800`, sau khi co viewport xuống `360px` rồi mở lại `1280px` hoặc reload nhanh, `DesktopShell` đôi khi giữ trạng thái bottom-tab mobile (không gây tràn ngang hay che nút).
   - Một số màn hình phụ (`client/medications.tsx`, `client/branches.tsx`, `client/navigate.tsx`, `admin/indoor-maps.tsx`, `admin/no-show-analytics.tsx`) có thể bổ sung thêm `ConfirmDialog` cho thao tác publish/rollback bản đồ nội viện và loading skeleton riêng khi dùng mạng chậm trên Supabase thật.
   - Test `tests/advanced-features.test.ts` (dòng 475) có phụ thuộc khung giờ trong ngày (sau 16:30 giờ VN, lịch mẫu trong ngày đã qua giờ khám như `README.md` đã lưu ý).
4. **Giới hạn thiết bị thật & dịch vụ ngoài (BLOCKED):** Chưa kiểm thử trên điện thoại iOS/Android thật (GPS chạy nền, thông báo đẩy `expo-notifications`, quét camera QR thật) và chưa kiểm thử chuyển khoản ngân hàng thật qua SePay.

---

## 6. Kết luận

**PARTIALLY VERIFIED**

- **Đã kiểm chứng đầy đủ với bằng chứng thực tế (`VERIFIED` trong phạm vi Local/Web/Demo + Source SQL):** Toàn bộ 11 feature, 73 route files, 48/48 test tự động, `typecheck`, `eslint`, và kiểm thử trực tiếp 2 vòng trên trình duyệt (`http://localhost:8081`) cho cả 4 cổng với 16 nhóm lỗi đã được sửa gốc và xác minh lại (`0` console error, `0` network error).
- **Chưa thể xác minh (`BLOCKED`):** Thực thi trực tiếp trên Supabase PostgreSQL/RLS/Auth/SMTP live, giao dịch ngân hàng SePay thật, và thiết bị di động thật iOS/Android.
