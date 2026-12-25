# Tiến độ triển khai 5 chức năng nâng cao — ClinicCare

Cập nhật lần cuối: 2026-12-25

## Trạng thái tổng thể
- [x] **1. Offline-First & Background Sync** — Hoàn thành & Đã kiểm thử
- [x] **2. Doctor Absence & Bulk Reschedule** — Hoàn thành & Đã kiểm thử
- [x] **3. Branch Map, GPS & Routing** — Hoàn thành & Đã kiểm thử
- [x] **4. Medication Reminder & Follow-up** — Hoàn thành & Đã kiểm thử
- [x] **5. No-Show Analytics & Risk Management** — Hoàn thành & Đã kiểm thử

## Migration đã tạo
- `supabase/migrations/20261225_001_advanced_features.sql` — Bổ sung các bảng `branches`, `idempotency_keys`, `doctor_absences`, `reschedule_batches`, `reschedule_batch_items`, `prescriptions`, `prescription_items`, `medication_reminders`, `follow_ups`, `payments`, `no_show_policies`, `patient_risk_flags`, `patient_risk_flag_history`, `notifications`, `audit_logs`, khóa ngoại, unique constraints và index an toàn (idempotent).

## Kết quả kiểm thử
- `npm run typecheck` (`tsc --noEmit`): **PASS (0 lỗi)**
- `npx eslint src`: **PASS (0 lỗi, 0 cảnh báo)** — tuân thủ toàn bộ R1–R15.
- `node --test .test-dist/tests/advanced-features.test.js`: **PASS (5/5 suites, 7/7 test cases, 0 fail)**.

## Phần phụ thuộc bên ngoài (Fallback đã sẵn sàng)
- `EXPO_PUBLIC_ROUTING_API_URL`: Nếu chưa cấu hình, hệ thống dùng Haversine fallback và ghi rõ không phải ETA giao thông trực tiếp.
- Native persistent storage (`expo-sqlite` / `react-native-mmkv`), native GPS (`expo-location`) và native local notification (`expo-notifications`): Đã tách sẵn adapter đa nền tảng (`src/shared/platform/*.ts` và `*.web.ts`); trên Web sử dụng IndexedDB, Geolocation API và Web Notification API; trên Native hoạt động an toàn trong Expo Go không cần cài native binary mới cho tới khi chuyển sang dev build.
