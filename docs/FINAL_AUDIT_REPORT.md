# BÁO CÁO AUDIT TOÀN DIỆN & XÁC MINH HAI VÒNG — ClinicCare (Medical Appointment)

Ngày hoàn tất: `2026-12-25`  
Phạm vi: Toàn bộ source code hiện tại (Frontend React Native / Expo Router, Domain & Repository, Platform Adapters, Database Migration SQL, Bảo mật / Phân quyền, và 5 chức năng nâng cao), kiểm thử 2 vòng độc lập.

---

## A. Tổng quan

| Chỉ số | Số lượng |
|---|---:|
| **Tổng số lỗi phát hiện (Vòng 1 + Vòng 2)** | **24** (18 lỗi Vòng 1 + 1 lỗi runtime `<Notice>` từ Browser QA Vòng 1 + 5 lỗi tinh vi từ Code Audit Vòng 2) |
| **Tổng số lỗi đã sửa trực tiếp trong source code** | **24** |
| **Tổng số lỗi còn tồn tại trong phạm vi có thể tự sửa** | **0** |
| **Lỗi P0 còn lại** | **0** |
| **Lỗi P1 còn lại** | **0** |
| **Lỗi P2 còn lại** | **0** *(ghi nhận 1 cải tiến UX nhỏ: danh sách rủi ro No-Show hiện hiển thị top 10 bệnh nhân chưa có ô tìm kiếm bệnh nhân 0 no-show)* |
| **Lỗi P3 còn lại** | **0** |

---

## B. Kết quả theo module

- **Frontend (Expo SDK 58 + Expo Router + React Native Web)**:
  - **PASS** — Đã sửa tận gốc lỗi SSR Hydration Mismatch trên web (`app.json` chuyển `"web": { "output": "single" }`, `OfflineProvider` dùng `useSyncExternalStore`).
  - **PASS** — Đã sửa lỗi runtime `Unexpected text node cannot be a child of a <View>` trên `<Notice>` (`src/shared/ui/feedback.tsx`) khi nội dung có nội suy biểu thức JSX.
  - **PASS** — Hoàn thiện luồng xác nhận đặt cọc (`DEPOSIT_REQUIRED` → `ConfirmDialog`), xử lý `SLOT_LOCKED`/`DOCTOR_ABSENT`, init step theo `?doctorId=`, tích hợp offline banner & queue tại `booking.tsx`, `client/appointments.tsx`, `doctor/appointments.tsx`, `doctor/appointment/[id].tsx`.
  - **PASS** — Chặn đặt lịch bác sĩ ngừng hoạt động tại `client/doctor/[id].tsx`, ẩn nút *Đổi lịch* không hợp lệ trên desktop split-view bác sĩ, ràng buộc trạng thái kê đơn/tái khám (`confirmed`/`completed`).
- **Backend / Repository Layer (`src/core/data/*`)**:
  - **PASS** — Chặn vượt khóa lịch nghỉ (`SLOT_LOCKED` / `DOCTOR_ABSENT`) tại `moveAppointment`, `adminCreateAppointment`, `bookAppointment`; `insertSlots` tự khóa khung giờ tạo mới nằm trong khoảng nghỉ đang hiệu lực; `adminCreateAppointment` sinh đầy đủ `checkin_qr_token` và `branch_id`.
  - **PASS** — Sửa `adminNoShow` chặn đánh dấu `no_show` cho lịch tương lai hoặc lịch đã check-in.
  - **PASS** — Chuẩn hóa validation (`isIsoDate` chống `RangeError`, kiểm tra `Number.isFinite` và `deposit_percent` 0..100, mặc định `branch_id` cho bác sĩ mới).
  - **PASS** — Sửa nhất quán dữ liệu seed trong `mock-db.ts` (payment `pending` hoạt động, không còn lịch hủy gắn `payment_status: 'refunded'` mà không có giao dịch hoàn tiền, bác sĩ ngừng hoạt động `d7` không nhận lịch tương lai, timestamp `seedEvents` không vượt quá hiện tại).
- **Database (`supabase/migrations/20261225_001_advanced_features.sql`)**:
  - **PASS** — 15 bảng, khóa ngoại, check constraints, partial unique index `uq_doctor_absence_active WHERE status = 'active'`, `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` an toàn và idempotent. Không phá hủy dữ liệu cũ.
- **Security & Authorization**:
  - **PASS** — `<Stack.Protected>` tách biệt hoàn toàn 4 trạng thái (`(auth)`, `client`, `doctor`, `admin`).
  - **PASS** — Mọi hàm repository đều xác thực vai trò và quyền sở hữu (`requireAdmin`, `requireDoctor`, kiểm tra `patient_id === userId` / `doctor_id === doctor.id`), không thể đổi ID trên URL để truy cập hồ sơ người khác. Không log secret hay dữ liệu nhạy cảm.
- **1. Offline-First & Background Sync**:
  - **PASS** — Đã sửa race condition mất dữ liệu (lost update) khi `enqueue()` xảy ra trong lúc `OfflineSyncManager.processQueue()` đang chạy.
  - **PASS** — Chuyển tiếp `depositPaid` / `followUpOfId` trong `bookAppointmentIdempotent` & `executeSyncQueueItem`; bảo vệ fallback offline ở cả màn hình bệnh nhân và bác sĩ (`hasOfflineCache`); củng cố `IndexedDbStorage` (`offline-storage.web.ts`) chống promise lỗi vĩnh viễn và lỗi transaction abort.
- **2. Doctor Absence & Bulk Reschedule**:
  - **PASS** — Tái sử dụng logic từ `src/core/domain/appointment-rules.ts` (`isSlotBookable`, `isSlotPast`, `slotsOverlap`, `isActive`).
  - **PASS** — Đã bổ sung `ABSENCE_LOCKED` trong `slotLock` (`slot-rules.ts`) + nhãn tiếng Việt (`vi.ts`), tự đồng bộ `branchId` khi đổi bác sĩ trên UI, và xác minh khóa/mở lại lịch không còn lỗi console.
- **3. GPS, Map & In-app Navigation**:
  - **PASS (Web)** — Đã xác minh thực tế trên `http://localhost:8086/client/navigate`: bản đồ `InAppRouteMap` hiển thị tile OSM/Carto trực tiếp trong app; tuyến OSRM từ Chợ Bến Thành → ClinicCare Q.1 trả về `0.61 km`, `~1 phút`, 6 bước chỉ đường tiếng Việt thực tế; nút zoom `+`/`-` (`17 ↔ 16`) hoạt động tốt kể cả khi bật `followUser`.
  - **PASS** — Đã sửa deadzone pan (`> 8px` qua `onTouchStart`) tránh cướp tap, clamp tọa độ world pan, tránh overlap `offlineOverlay`, sửa stale closure `voiceEnabledRef`, chống response cũ ghi đè (`routeRequestIdRef`), chống storm OSRM khi route ban đầu lỗi (cooldown 10s), cải thiện thuật toán tự tiến bước chỉ đường khi đi qua giao lộ giữa hai GPS fix, và bọc `try/catch` + kiểm tra tọa độ hữu hạn trong `location.web.ts`.
  - **Giới hạn thiết bị thật (iOS/Android)**: Xem Mục F.
- **4. Medication Reminder & Follow-up**:
  - **PASS** — Đồng bộ đối chiếu (reconcile) lịch nhắc ngay cả khi danh sách rỗng (đảm bảo hủy sạch thông báo cũ); gắn `syncEpoch` cho `localStatusOverride` để tránh rò rỉ trạng thái cũ qua nhiều chu kỳ offline → online → offline; bọc `try/catch` cho `Notification.requestPermission()`.
- **5. No-Show Analytics**:
  - **PASS** — Loại trừ lịch tương lai khỏi mẫu số, tách riêng giao dịch `pending`/`failed` khỏi doanh thu thực thu, khử trùng theo `id`/`idempotency_key`, tính đúng `netRevenue` khi hoàn tiền toàn phần/một phần.
  - **PASS** — Sửa thông báo toast khi lưu ngưỡng & mức cọc độc lập, bổ sung xuất file `.csv` thực sự tải xuống trên Web (`csv-export.web.ts`, đã kiểm chứng tải file `Bao_cao_NoShow_2026-11-26_2026-12-25.csv` 3.0 kB) và `Share.share` trên Native (`csv-export.ts`).

---

## C. Thay đổi source code

| File | Lý do thay đổi |
|---|---|
| `app.json` | Chuyển `expo.web.output` từ `"server"` sang `"single"` để loại bỏ lỗi SSR hydration mismatch của `@expo/vector-icons` trên ứng dụng client SPA. |
| `src/core/domain/slot-rules.ts` | Thêm `ABSENCE_LOCKED` vào `SlotLock` để chặn xóa slot đang khóa nghỉ; sửa `isIsoDate` tránh crash `RangeError`. |
| `src/core/domain/navigation-rules.ts` | Cải thiện thuật toán tiến bước `currentStepIndex` trong `evaluateNavigationProgress` khi đi qua giao lộ giữa 2 GPS fix. |
| `src/core/offline/sync-engine.ts` | Sửa lỗi lost-update trong `runQueueLocked` bằng cách đọc lại queue mới nhất trước khi lưu và merge theo `item.id`. |
| `src/core/data/store.ts` | Chặn `moveAppointment` chuyển lịch vào slot khóa/vắng; `insertSlots` tự khóa slot mới nằm trong khoảng nghỉ đang hiệu lực. |
| `src/core/data/clinic-repository.ts` | Bổ sung kiểm tra `isSlotCoveredByAbsence` trong `bookAppointment`, thêm `getPatientDepositRequirement`, trim `phone` khi đăng ký. |
| `src/core/data/admin-repository.ts` | Sửa `adminNoShow` chặn lịch tương lai/đã check-in; sửa `adminCreateAppointment` kiểm tra khóa nghỉ & sinh đủ `checkin_qr_token`/`branch_id`; gán `branch_id` mặc định khi tạo bác sĩ. |
| `src/core/data/offline-repository.ts` | Chuyển tiếp `depositPaid`/`followUpOfId` trong `bookAppointmentIdempotent` & `executeSyncQueueItem`; xóa `paused_at` khi `medication_mark_taken`. |
| `src/core/data/absence-repository.ts` | Bổ sung kiểm tra `isIsoDate` hợp lệ cho `absenceDate` ở `previewDoctorAbsence` & `createDoctorAbsence`. |
| `src/core/data/analytics-repository.ts` | Kiểm tra `Number.isFinite` và biên `deposit_percent` (0..100) trong `adminUpdateNoShowPolicy`. |
| `src/core/data/mock-db.ts` | Sửa nhánh seed payment `pending` từng không bao giờ chạy, đồng bộ `payment_status: 'refunded'` với bản ghi `Payment`, ngừng seed lịch tương lai cho bác sĩ `d7` ngừng hoạt động, clamp timestamp `seedEvents`. |
| `src/shared/offline/offline-context.tsx` | Dùng `useSyncExternalStore` cho `nativeOnline` (an toàn SSR & tuân thủ React Compiler ESLint). |
| `src/shared/platform/offline-storage.web.ts` | Reset `dbPromise` khi lỗi/blocked, xử lý `tx.onabort`, bọc `try/catch` fallback sang `MemoryStorage`. |
| `src/shared/platform/location.web.ts` | Bọc `try/catch` và kiểm tra tọa độ hữu hạn trong `toGpsFix`, `requestCurrentLocation`, `watchLocation`. |
| `src/shared/platform/local-notifications.web.ts` | Bọc `try/catch` cho `Notification.requestPermission()`. |
| `src/shared/platform/csv-export.ts` & `.web.ts` *(mới)* | Tải file `.csv` (UTF-8 BOM) thực tế trên Web và dùng `Share.share` trên Native. |
| `src/shared/i18n/vi.ts` | Bổ sung nhãn tiếng Việt cho `SLOT_LOCK_LABEL.ABSENCE_LOCKED`. |
| `src/shared/ui/feedback.tsx` | Sửa `<Notice>` tự bọc mảng text/number nội suy vào `<ThemedText>`, loại bỏ hoàn toàn lỗi React Native text-node. |
| `src/shared/ui/in-app-route-map.tsx` | Sửa kẹt zoom-out khi `followUser=true`, deadzone pan 8px qua `onTouchStart`, clamp world pan, tách vị trí `offlineOverlay`. |
| `src/app/client/(tabs)/booking.tsx` | Thêm modal xác nhận đặt cọc (`DEPOSIT_REQUIRED`), xử lý `SLOT_LOCKED`/`DOCTOR_ABSENT`, sửa init `step` theo `?doctorId=`, tích hợp offline banner & queue. |
| `src/app/client/(tabs)/appointments.tsx` | Không để `loading`/`error` che mất cache offline khi đang ngoại tuyến. |
| `src/app/client/doctor/[id].tsx` | Ẩn nút đặt lịch và hiện cảnh báo nếu bác sĩ ngừng hoạt động. |
| `src/app/client/medications.tsx` | Gắn `syncEpoch` cho `localStatusOverride` và reconcile thông báo ngay cả khi danh sách rỗng. |
| `src/app/client/navigate.tsx` | Sửa stale closure `voiceEnabledRef`, chống out-of-order response (`routeRequestIdRef`), chống storm OSRM bằng cooldown 10s. |
| `src/app/client/branches.tsx` | Sửa chú thích ETA theo `source === 'provider'` và xóa style thừa. |
| `src/app/doctor/(tabs)/appointments.tsx` | Tích hợp `useOffline()` + `SyncStatusBanner`, fallback `doctorBundle`, chặn thao tác khi offline, bảo vệ nút *Đổi lịch* bằng `canReschedule`. |
| `src/app/doctor/appointment/[id].tsx` | Fallback `doctorBundle` khi offline, guard `!user`, chặn mọi mutation khi offline, chỉ hiển thị kê đơn/tái khám khi `confirmed`/`completed` kèm validation. |
| `src/app/admin/doctor-absence.tsx` | Đồng bộ `branchId` khi chọn bác sĩ khác. |
| `src/app/admin/no-show-analytics.tsx` | Sửa toast lưu ngưỡng vs bật/tắt chính sách, kiểm tra input số, tích hợp `exportCsvFile`. |
| `tests/advanced-features.test.ts` | Bổ sung bộ test `Final Audit Regression` (4 test cases mới → tổng 16/16 test cases). |

---

## D. Kiểm thử lần 1

| Hạng mục | Lệnh / Phạm vi | Kết quả |
|---|---|---|
| **Typecheck** | `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 lỗi) |
| **Lint (R1–R15)** | `npx eslint src` | **PASS** (0 lỗi, 0 cảnh báo) |
| **Unit & Integration** | `npm test` (7 suites, 16 test cases) | **PASS** (16/16 pass, 0 fail) |
| **Production Web Build** | `npx expo export --platform web --output-dir dist` | **PASS** (998 modules, 0 lỗi) |
| **Database Migration** | Rà soát `supabase/migrations/20261225_001_advanced_features.sql` | **PASS** (15 bảng, partial unique index hợp lệ) |
| **Live E2E & API (Localhost)** | Trình duyệt tại `http://localhost:8086` (3 cổng + OSRM API) | **PASS** Patient, Doctor, OSRM (`0.61 km`, `~1 phút`, 6 bước, zoom `17 ↔ 16`), Analytics CSV download; phát hiện 1 lỗi runtime `<Notice>` trên `/admin/doctor-absence` → đã sửa ngay sau vòng 1 |

---

## E. Kiểm thử lần 2 (Vòng Audit Độc Lập)

Vòng audit độc lập lần 2 được thực hiện lại từ đầu trên toàn bộ diff và ứng dụng live:

1. **Review code & diff độc lập**: Phát hiện thêm 5 lỗi tinh vi (3 P1, 2 P2): thiếu check `hasOfflineCache` tại `doctor/(tabs)/appointments.tsx`, nguy cơ storm OSRM khi route đầu lỗi tại `navigate.tsx`, deadzone pan chưa chạy do `dragStartRef` tại `in-app-route-map.tsx`, non-null assertion `user!.id` tại `doctor/appointment/[id].tsx`, và `localStatusOverride` có thể áp lại qua chu kỳ offline lần 2 tại `medications.tsx`. **Tất cả 5 lỗi đã được sửa trực tiếp.**
2. **Xác minh tự động sau sửa vòng 2**:
   - `npm run typecheck`: **PASS (0 lỗi)**
   - `npx eslint src`: **PASS (0 lỗi, 0 cảnh báo)**
   - `npm test`: **PASS (7/7 suites, 16/16 test cases, 0 fail)**
   - `npx expo export --platform web --output-dir dist`: **PASS (998 modules, 0 lỗi)**
3. **Trình duyệt QA độc lập vòng 2 (`http://localhost:8086`)**:
   - **Regression `/admin/doctor-absence`**: Khóa lịch `BS. Trần Thị Bích Ngọc` → `<Notice>` xanh hiển thị sạch, **0 lỗi console**, mở lại lịch thành công (**PASS**).
   - **No-Show Analytics & Risk Flag**: Kích hoạt chính sách đặt cọc, gắn cờ & gỡ cờ bệnh nhân rủi ro thành công (**PASS**).
   - **Patient Booking (`/client/booking`)**: Đặt lịch thành công `#2001` (**PASS**).
   - **Tổng lỗi console / uncaught error / hydration error toàn phiên**: **0 lỗi**.

---

## F. Các vấn đề chưa thể xử lý (do giới hạn môi trường / thiết bị / hạ tầng ngoài local)

1. **Thiết bị thật iOS/Android & Native Modules**: Dự án hiện chạy trên Expo Go chưa cài native binary (`expo-location`, `expo-notifications`, `expo-speech`, `expo-sqlite`, `expo-secure-store`). GPS thật, thông báo đẩy OS và lưu trữ native cần cài qua `npx expo install` và kiểm thử trên thiết bị/emulator thật (hiện tại Web đã kiểm thử GPS/OSRM/IndexedDB/CSV thực tế, còn adapter native trả về trạng thái trung thực, không giả lập).
2. **Backend Supabase thực tế**: Ứng dụng hiện vận hành bằng in-memory repository (`src/core/data/*`) phản chiếu đúng schema SQL của `supabase/migrations/20261225_001_advanced_features.sql`. Khi kết nối Supabase project thật cần chạy migration SQL lên PostgreSQL và thay thế các hàm repository bằng `@supabase/supabase-js` + Auth/RLS.
3. **Live Traffic & Production Routing Quota**: Public OSRM (`https://router.project-osrm.org`) không trả dữ liệu kẹt xe trực tiếp (`isLiveTraffic: false`) và có rate limit. Môi trường production nên cấu hình `EXPO_PUBLIC_ROUTING_API_URL` (server OSRM/Mapbox/Google proxy riêng) và `EXPO_PUBLIC_ROUTING_API_KEY`.

---

## G. Hướng dẫn chạy dự án

### 1. Cài đặt & Biến môi trường
```bash
npm install
copy .env.example .env.local
```
Biến môi trường trong `.env.local` (chỉ dùng tiền tố `EXPO_PUBLIC_`):
- `EXPO_PUBLIC_API_URL` (mặc định `http://localhost:3000`)
- `EXPO_PUBLIC_CLINIC_PHONE` (mặc định `1900 6868`)
- `EXPO_PUBLIC_ROUTING_API_URL` *(tùy chọn — để trống sẽ dùng public OSRM `https://router.project-osrm.org`)*
- `EXPO_PUBLIC_ROUTING_API_KEY` *(tùy chọn — chỉ dùng key public nếu routing proxy yêu cầu)*

### 2. Chạy Frontend (Expo Web / Android / iOS)
```bash
npm start            # nhấn w = Web, a = Android, i = iOS
# Hoặc chạy trực tiếp Web:
npx expo start --web --port 8086
```

### 3. Backend & Database
- **Chế độ Local hiện tại**: Chạy tích hợp sẵn in-memory repository (không cần khởi chạy server backend riêng). Tài khoản demo điền nhanh ngay trên màn hình đăng nhập:
  - Bệnh nhân: `benhnhan@cliniccare.vn` / `cliniccare123`
  - Bác sĩ: `bacsi@cliniccare.vn` / `cliniccare123`
  - Quản trị: `admin@cliniccare.vn` / `cliniccare123`
- **Database Migration (khi triển khai Supabase/PostgreSQL)**:
  ```bash
  # Áp dụng file migration lên Supabase PostgreSQL:
  supabase db push
  # File migration: supabase/migrations/20261225_001_advanced_features.sql
  ```

### 4. Chạy kiểm thử & Build
```bash
npm run typecheck
npx eslint src
npm test
npx expo export --platform web --output-dir dist
```
