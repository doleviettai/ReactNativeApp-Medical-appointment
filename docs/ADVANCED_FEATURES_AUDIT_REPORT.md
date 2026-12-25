# Báo cáo Audit, Sửa lỗi & Nâng cấp Dẫn đường GPS trong ứng dụng — ClinicCare

Ngày cập nhật: 2026-12-25  
Phạm vi: Toàn bộ 5 chức năng nâng cao (Frontend, Domain/Repository, Migration SQL, Routing/GPS và kiểm thử runtime thực tế trên localhost).

---

## 1. Tổng quan kết quả Audit

| Hạng mục | Kết quả |
|---|---|
| **Tổng số lỗi / thiếu sót nghiêm trọng tìm được** | **18** (16 lỗi nghiệp vụ/kiến trúc + 1 hạng mục nâng cấp lớn GPS In-App + 1 lỗi SSR Hydration trên dev web) |
| **Tổng số lỗi đã sửa trực tiếp** | **17** |
| **Lỗi chưa sửa hoàn toàn** | **1** (Expo SDK 58 dev SSR hydration mismatch ở `@expo/vector-icons` khi `app.json` bật `"web": { "output": "server" }`; không chặn render/tương tác sau mount) |
| **TypeScript (`npm run typecheck`)** | **PASS (0 lỗi)** |
| **ESLint (`npx eslint src`, tuân thủ R1–R15)** | **PASS (0 lỗi, 0 cảnh báo)** |
| **Unit & Integration Tests (`npm test`)** | **PASS (6/6 suites, 12/12 test cases, 0 fail)** |
| **Production Web Bundle (`npx expo export --platform web`)** | **PASS (0 lỗi)** |
| **Live Runtime QA (`http://localhost:8085`)** | **PASS cả 5 chức năng** (có 1 cảnh báo SSR hydration lúc load đầu trang) |

---

## 2. Xác nhận riêng 4 tiêu chí bắt buộc về GPS & Dẫn đường

1. **GPS có xác định được vị trí thật không?**
   - **Web**: **CÓ** — sử dụng `navigator.geolocation.getCurrentPosition` và `navigator.geolocation.watchPosition` thực tế (xin quyền đúng thời điểm người dùng nhấn *Bắt đầu dẫn đường GPS*, tắt `clearWatch` ngay khi thoát, xử lý từ chối quyền / timeout / mất tín hiệu / độ chính xác yếu, không hardcode tọa độ giả lập).
   - **Native (iOS/Android)**: **CHƯA KIỂM THỬ TRÊN THIẾT BỊ THẬT** — hiện chạy trong Expo Go chưa cài native module `expo-location`, nên adapter native (`src/shared/platform/location.ts`) trả về `'unavailable'` trung thực và mở bộ chọn điểm xuất phát thủ công (không giả lập GPS). Để kích hoạt phần cứng GPS trên thiết bị thật iOS/Android, cần cài `npx expo install expo-location` và kiểm thử trên thiết bị/emulator thực.
2. **Bản đồ có hiển thị trực tiếp trong app không?**
   - **CÓ** — Đã nâng cấp từ khung chấm tọa độ tĩnh sang bản đồ tương tác thực tế `InAppRouteMap` (`src/shared/ui/in-app-route-map.tsx`) hiển thị tile **OpenStreetMap** và **Carto Voyager** trực tiếp bên trong app bằng `expo-image` + Web Mercator projection (hỗ trợ kéo/pan, zoom `+`/`-` từ 11–18, recenter vị trí hiện tại, fit toàn tuyến đường, chuyển đổi kiểu bản đồ). Đã xác nhận trực tiếp trên `http://localhost:8085/client/navigate`.
3. **Có tuyến đường và hướng dẫn từng bước không?**
   - **CÓ** — Đã tích hợp **OSRM Routing Engine** (`router.project-osrm.org`, hỗ trợ cấu hình qua `EXPO_PUBLIC_ROUTING_API_URL`) với `overview=full&geometries=geojson&steps=true`. Vẽ polyline đường đi thực tế trên bản đồ và hiển thị đầy đủ bước chỉ đường tiếng Việt thực tế từ OSRM kèm khoảng cách còn lại, ETA, giờ đến dự kiến và tùy chọn đọc giọng nói tiếng Việt (`vi-VN`, mặc định tắt). Đã xác nhận thực tế trên localhost: tuyến từ Chợ Bến Thành → ClinicCare Quận 1 trả về `0.61 km`, `~1 phút`, và **6 bước chỉ đường tiếng Việt thực tế** (*Bắt đầu di chuyển theo Phan Chu Trinh — 79 m*, *Rẽ trái vào Lê Thánh Tôn — 317 m*, *Đi thẳng vào Phạm Hồng Thái — 145 m*, …).
4. **Khi đi sai đường, hệ thống có tìm tuyến mới không?**
   - **CÓ** — Đã triển khai engine phát hiện lệch tuyến và tự động rerouting trong `src/core/domain/navigation-rules.ts` (`evaluateNavigationProgress`) kết nối trực tiếp vào `watchLocation` trên `src/app/client/navigate.tsx`: kiểm tra `accuracyMeters <= 50m` để tránh báo nhầm khi GPS nhiễu, yêu cầu **3 lần cập nhật liên tiếp** lệch tuyến `> 45m`, áp dụng **cooldown 10 giây** và **rate limit tối đa 6 lần / 5 phút**, sau đó tự động gọi lại OSRM cập nhật polyline, khoảng cách, ETA và danh sách hướng dẫn. Đã xác nhận bằng unit/integration test (`Audit Regression: In-App GPS Navigation & Edge Cases`).

---

## 3. Chi tiết các lỗi đã phát hiện & cách sửa theo từng chức năng

### Chức năng 1 — Offline-First & Background Sync (5 lỗi đã sửa)
1. **Race condition khi `syncNow` chạy đồng thời**: `subscribeDb` kích hoạt đệ quy `syncNow` ngay trong lúc `executeSyncQueueItem` gọi `emitChange()`.  
   → **Đã sửa**: Thêm khóa tuần tự theo user (`activeRuns` trong `OfflineSyncManager.processQueue`) và `syncInFlightRef` trong `OfflineProvider`.
2. **Rò rỉ cache khi đổi tài khoản trong lúc `syncNow` đang chạy**: `syncNow` của tài khoản cũ có thể ghi bundle vào storage/state sau khi đổi sang tài khoản mới.  
   → **Đã sửa**: Đối chiếu `activeUserIdRef.current === syncUserId` trước mọi thao tác ghi storage và `setState`.
3. **Thiếu timer tự động retry theo exponential backoff**: Item lỗi mạng được gán `next_retry_at` nhưng không có bộ hẹn giờ tự chạy lại.  
   → **Đã sửa**: Thêm `getNextRetryDelayMs` trong `sync-engine.ts` và `setTimeout` tự động retry trong `OfflineProvider`.
4. **Idempotency & conflict bảo vệ dữ liệu Server chưa chặt**: `cancel_appointment` không kiểm tra `userId`/`operation` trong `idempotencyKeys`; thao tác `medication_mark_*` thiếu idempotency và có thể ghi đè trạng thái mới hơn trên server (ví dụ offline `missed` ghi đè `taken`).  
   → **Đã sửa**: Kiểm tra đầy đủ `userId` + `operation`, thêm kiểm tra `expectedUpdatedAt` và chặn `medication_mark_missed` ghi đè `taken` (`STATE_CHANGED`).
5. **Bác sĩ vẫn bấm check-in được khi đang offline**: `src/app/doctor/appointment/[id].tsx` không gọi `assertOnlineForCheckIn(isOnline)`.  
   → **Đã sửa**: Chặn `check_in` khi `!isOnline` và báo lỗi `OFFLINE_NOT_ALLOWED`.

### Chức năng 2 — Doctor Absence & Bulk Reschedule (5 lỗi đã sửa)
6. **`notify_patient_reselect` và `manual_handling` không bảo vệ lịch `ongoing`/`completed`/`checked_in`**: Chỉ `reassign_doctor`/`change_slot` gọi `validateReassignment`.  
   → **Đã sửa**: Kiểm tra `isReassignableCategory(classifyAffectedAppointment(appt))` cho **mọi** chiến lược trong `executeBulkReschedule`.
7. **Race condition khi 2 Admin cùng Bulk Reschedule một lịch hẹn**: Admin thứ 2 có thể dời tiếp lịch mà Admin thứ 1 vừa chuyển xong.  
   → **Đã sửa**: Xác minh lịch hẹn vẫn thuộc bác sĩ và khung giờ nghỉ hiện tại trước khi chuyển; nếu đã bị đổi trước đó sẽ trả về `STATE_CHANGED`.
8. **Có thể chạy Bulk Reschedule trên lịch nghỉ đã mở lại (`reopened`)**: Thiếu kiểm tra `absence.status !== 'active'`.  
   → **Đã sửa**: Ném `AppError('STATE_CHANGED')` nếu lịch nghỉ không còn `active`.
9. **Giao diện Admin thiếu chiến lược `change_slot`**: Chỉ có 3 chiến lược, chưa hỗ trợ đổi sang khung giờ trống khác của cùng bác sĩ.  
   → **Đã sửa**: Bổ sung nút chọn `Đổi khung giờ khác` (`change_slot`) dùng `isSlotBookable` từ `src/core/domain/appointment-rules.ts`.
10. **Lỗi ràng buộc SQL khi mở lại lịch nghỉ lần 2**: `UNIQUE (doctor_id, absence_date, session, status)` sẽ xung đột khi có 2 bản ghi `reopened`.  
    → **Đã sửa**: Chuyển sang partial unique index `WHERE status = 'active'` trong `supabase/migrations/20261225_001_advanced_features.sql`.

### Chức năng 3 — GPS, Bản đồ & Dẫn đường trong ứng dụng (Nâng cấp toàn diện + 2 lỗi đã sửa)
11. **Chưa có bản đồ thực, tuyến đường, chỉ dẫn từng bước, live GPS watch và rerouting**: Phiên bản cũ chỉ là khung chấm `%` tĩnh và mở Google/Apple Maps ngoài app.  
    → **Đã nâng cấp**: Xây dựng `navigation-rules.ts`, `fetchNavigationRoute` (OSRM), `watchLocation`, `voice-guidance`, `InAppRouteMap`, màn hình `src/app/client/navigate.tsx`, tích hợp nút *"Dẫn đường đến phòng khám"* ngay trên `PatientAppointmentCard` và `branches.tsx`.
12. **`fetchRouteEstimate` báo sai `isLiveTraffic: true` cho OSRM**: OSRM không cung cấp dữ liệu kẹt xe trực tiếp.  
    → **Đã sửa**: Đặt `isLiveTraffic: false` trung thực cho OSRM và hiển thị ghi chú rõ trên UI.

### Chức năng 4 — Medication Reminder & Follow-up (4 lỗi đã sửa)
13. **`doctorUpdateOrCancelPrescription` (`revise`) hủy lịch nhắc cũ trước khi validate đơn mới**: Nếu đơn sửa lỗi (`intake_times` rỗng), lịch nhắc cũ đã bị hủy mất.  
    → **Đã sửa**: Validate và sinh `newReminders` trên đối tượng ứng viên trước, chỉ hủy lịch cũ và ghi DB khi hợp lệ.
14. **`doctorCreateFollowUp` không chặn ngày tái khám trong quá khứ**.  
    → **Đã sửa**: Kiểm tra `input.recommendedDate < clinicDate()` → `VALIDATION`.
15. **Thiếu nút khôi phục lịch nhắc đang `paused` và thiếu `expectedUpdatedAt` khi đánh dấu offline** trên `src/app/client/medications.tsx`.  
    → **Đã sửa**: Thêm nút *Khôi phục* (`pending`, reset `paused_at = null`) và đính kèm `expectedUpdatedAt` vào sync queue payload.
16. **`syncLocalMedicationNotifications` không gỡ bỏ các reminder đã hủy/tạm dừng/hết hạn khỏi `scheduledIds`**.  
    → **Đã sửa**: Đồng bộ đối chiếu (reconcile) `scheduledIds` theo danh sách batch active hiện tại trên cả Native và Web adapter.

### Chức năng 5 — No-Show Analytics (2 lỗi đã sửa)
17. **Lỗi kế toán trừ đúp `netRevenue` khi có giao dịch `refunded`, bỏ sót hoàn tiền một phần trên giao dịch `paid`, và chưa khử trùng theo `idempotency_key`**:  
    → **Đã sửa**: Tính `netRevenue` chính xác trên từng giao dịch duy nhất (khử trùng theo `id` và `idempotency_key`), không trừ khoản hoàn của lịch khác vào doanh thu `paid` của lịch hợp lệ.
18. **UI cấu hình chính sách đặt cọc chưa đồng bộ giá trị từ policy và thiếu nút lưu cấu hình độc lập**:  
    → **Đã sửa**: Đồng bộ mặc định theo `riskData.policy` và thêm nút *Lưu ngưỡng & mức cọc*.

### Lỗi chưa sửa hoàn toàn (1 mục)
- **Expo SDK 58 Dev SSR Hydration Mismatch (`@expo/vector-icons`)**: Khi chạy `expo start --web` với `app.json` cấu hình `"web": { "output": "server" }`, lần tải đầu tiên có overlay cảnh báo hydration mismatch của `@expo/vector-icons/build/createIconSet.js` (do font icon chưa load đồng bộ giữa Node SSR và browser). Sau khi đóng overlay hoặc client re-render, toàn bộ ứng dụng và 5 chức năng hoạt động bình thường không có lỗi runtime/API nào khác.

---

## 4. Danh sách file đã thay đổi / thêm mới

- `src/core/domain/navigation-rules.ts` *(mới)* — Pure TS: Web Mercator tile/polyline math, OSRM GeoJSON & turn-by-turn tiếng Việt, GPS quality, off-route detection (accuracy gate + 3 fixes + debounce/rate limit), arrival detection.
- `src/core/data/branch-repository.ts` — Thêm `fetchNavigationRoute` (OSRM), sửa `isLiveTraffic: false`, xử lý offline/quota/timeout.
- `src/shared/platform/location.ts` & `src/shared/platform/location.web.ts` — Bổ sung `GpsFix` (accuracy, heading, speed) và `watchLocation` kèm cleanup `clearWatch`.
- `src/shared/platform/voice-guidance.ts` & `src/shared/platform/voice-guidance.web.ts` *(mới)* — Đọc hướng dẫn tiếng Việt (`vi-VN`, tắt mặc định).
- `src/shared/ui/in-app-route-map.tsx` *(mới)* — Bản đồ tương tác đa nền tảng (OSM/Carto tiles, pan, zoom, polyline, user/clinic markers, fit route, recenter, map style toggle).
- `src/app/client/navigate.tsx` *(mới)* — Màn hình dẫn đường turn-by-turn trực tiếp trong ứng dụng kèm arrival panel & QR check-in.
- `src/app/client/_layout.tsx` — Đăng ký route `navigate`.
- `src/app/client/branches.tsx` — Thay khung chấm tĩnh bằng `InAppRouteMap`, đưa *Dẫn đường trong ứng dụng* thành hành động chính.
- `src/features/patient/ui/appointment-card.tsx` — Thêm nút *Dẫn đường đến phòng khám* mở trực tiếp `/client/navigate`.
- `src/features/branches/hooks/use-branches.ts` — Export `useNavigationRoute`.
- `src/core/offline/sync-engine.ts` — Per-user serialization lock cho `processQueue`, thêm `getNextRetryDelayMs`.
- `src/core/data/offline-repository.ts` — Siết chặt idempotency (`userId` + `operation`) và server-wins conflict protection cho medication reminders.
- `src/shared/offline/offline-context.tsx` — Chống race condition `syncNow`, chống rò rỉ cache khi đổi tài khoản, tự động retry theo `next_retry_at`.
- `src/app/doctor/appointment/[id].tsx` — Chặn `check_in` khi offline bằng `assertOnlineForCheckIn`.
- `src/core/data/absence-repository.ts` — Bảo vệ lịch `ongoing`/`completed`/`checked_in` trên mọi chiến lược, chống race condition 2 Admin, kiểm tra `absence.status === 'active'`.
- `src/app/admin/doctor-absence.tsx` — Bổ sung chiến lược `change_slot`.
- `src/core/data/medication-repository.ts` — Sửa atomicity khi revise đơn thuốc, chặn ngày tái khám quá khứ, reset `paused_at` khi khôi phục.
- `src/app/client/medications.tsx` — Thêm nút khôi phục lịch nhắc `paused`, gửi `expectedUpdatedAt` khi thao tác offline.
- `src/shared/platform/local-notifications.ts` & `src/shared/platform/local-notifications.web.ts` — Reconcile gỡ lịch nhắc đã hủy/tạm dừng/hết hạn.
- `src/core/domain/no-show-analytics.ts` — Sửa kế toán `netRevenue` (hoàn tiền toàn phần/một phần) và khử trùng `idempotency_key`.
- `src/app/admin/no-show-analytics.tsx` — Đồng bộ policy input & thêm nút lưu cấu hình độc lập.
- `supabase/migrations/20261225_001_advanced_features.sql` — Sửa `uq_doctor_absence_active` thành partial unique index `WHERE status = 'active'`.
- `tests/advanced-features.test.ts` — Mở rộng từ 7 lên **12 test cases** (6 suites) bao phủ toàn bộ lỗi đã sửa và hệ thống dẫn đường GPS.

---

## 5. API, Database & Migration đã kiểm tra

- **Repository / API Layer** (in-memory repository phản chiếu schema Supabase): `offline-repository.ts`, `absence-repository.ts`, `branch-repository.ts`, `medication-repository.ts`, `analytics-repository.ts`, `clinic-repository.ts`.
- **External Routing API**: Đã kiểm thử thực tế với **OSRM** (`https://router.project-osrm.org/route/v1/driving/...`) qua trình duyệt tại `http://localhost:8085/client/navigate` — trả về HTTP 200, GeoJSON LineString và 6 bước chỉ đường thực tế tại TP.HCM.
- **Database Migration**: Đã rà soát toàn bộ `supabase/migrations/20261225_001_advanced_features.sql` (15 bảng, ràng buộc khóa ngoại, check constraints, unique indexes) và sửa lỗi partial unique index trên `doctor_absences`.

---

## 6. Routing Provider, Biến môi trường & Giới hạn thực tế

- **Routing Provider đang sử dụng**: **OSRM** (`https://router.project-osrm.org` mặc định; có thể trỏ sang server OSRM riêng hoặc proxy tương thích thông qua `EXPO_PUBLIC_ROUTING_API_URL` và `EXPO_PUBLIC_ROUTING_API_KEY` trong `.env.local`).
- **Map Tile Provider**: **OpenStreetMap** (`tile.openstreetmap.org`) và **Carto Voyager** (`a.basemaps.cartocdn.com`), hiển thị trực tiếp trong ứng dụng.
- **Biến môi trường còn thiếu / tùy chọn**:
  - `EXPO_PUBLIC_ROUTING_API_URL`: Tùy chọn (nếu để trống sẽ dùng public OSRM `https://router.project-osrm.org`; khuyến nghị cấu hình server OSRM/Mapbox riêng cho môi trường production để tránh giới hạn rate limit của public OSRM).
  - `EXPO_PUBLIC_ROUTING_API_KEY`: Tùy chọn (nếu dùng proxy/provider yêu cầu API key).
- **Các giới hạn thực tế còn tồn tại**:
  1. Ứng dụng hiện dùng in-memory repository (`src/core/data/store.ts`) cho dữ liệu demo; reload trình duyệt sẽ làm mới phiên đăng nhập và state in-memory (nhưng dữ liệu offline bundle trên Web vẫn lưu trong IndexedDB).
  2. Chưa có dữ liệu bản đồ/routing tải sẵn offline: khi mất Internet trong lúc dẫn đường, hệ thống hiển thị cảnh báo rõ ràng thay vì giả lập bản đồ/tuyến đường.
  3. Trên iOS/Android thiết bị thật: cần cài thêm `expo-location`, `expo-notifications`, `expo-speech` và `expo-sqlite` / `expo-secure-store` (qua `npx expo install`) và kiểm thử thực tế trên thiết bị/emulator trước khi phát hành production native.
  4. Public OSRM không cung cấp dữ liệu giao thông (live traffic) trực tiếp; hệ thống luôn đánh dấu `isLiveTraffic: false` và thông báo rõ cho người dùng.
