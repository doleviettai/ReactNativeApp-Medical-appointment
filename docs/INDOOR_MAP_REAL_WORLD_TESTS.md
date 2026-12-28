# BÁO CÁO KIỂM THỬ NGHIỆP VỤ THỰC TẾ — INDOOR MAP, GPS, QR & CÁC MODULE CLINICCARE

Ngày chạy kiểm thử: 2026-12-28  
Bộ test tự động: `npm test` (10 file test, gồm `tests/real-world-flows-and-qr.test.ts` mới bổ sung) + `npm run typecheck` + `npx eslint .`.

---

## 1. Kết quả 10 Luồng Nghiệp Vụ Đầu Cuối (Section XIV)

| Luồng | Mô tả kịch bản thực tế | Kết quả kiểm thử tự động | Ghi chú thực tế / Giới hạn môi trường |
|---|---|---|---|
| **Luồng 1: Admin tạo bản đồ** | Tạo chi nhánh → tạo tòa → tạo tầng → tạo phòng (`doctor_office`/`room`) → kiểm tra tường xoay 90° xuyên đường (phải chặn) → tạo node/edge hợp lệ → lưu nháp → publish → đọc lại bản published. | **PASS** (`real-world-flows-and-qr.test.ts`, `indoor-navigation.test.ts`, `danang-indoor-map.test.ts`) | Đã xác minh trên logic repository & validator; kiểm tra trên UI live + Supabase thực tế cần chạy sau khi apply migration 008. |
| **Luồng 2: Admin xóa & tạm ngưng** | Kiểm tra phụ thuộc đa bảng (chi nhánh, tòa, tầng, phòng) → chặn hard delete khi còn dữ liệu → cho phép hard delete khi trống → tạm ngưng giữ lịch sử. | **PASS** (`real-world-flows-and-qr.test.ts`, `branch-building-floor-map.test.ts`, `master-gps-indoor-offline-audit.test.ts`) | Đã xác minh cả trường hợp thất bại (`IN_USE`) và thành công. |
| **Luồng 3: Admin quản lý QR** | Tạo QR → mã hóa ISO 18004 (v1–v10, Level M) → xuất PNG & data URI → xác thực → thu hồi → quét lại trả `QR_REVOKED` → thay thế QR đã hết hạn (không kế thừa hạn cũ) → quét QR mới thành công. | **PASS** (Logic + Encoder + PNG) / **BLOCKED** (Camera điện thoại thật) | Không có thiết bị Android/iPhone vật lý trong môi trường CLI để chiếu camera thật. |
| **Luồng 4: Doctor quản lý phòng** | Bác sĩ mở workspace → thấy đúng chi nhánh/tòa/tầng/phòng + thấy QR quản trị của Admin (`adminRoomQr`) → tạo QR cá nhân → xác thực trả đúng thông tin công khai (không lộ SĐT/email) → thu hồi / tự thu hồi khi đổi phòng. | **PASS** (`real-world-flows-and-qr.test.ts`, `dynamic-gps-qr.test.ts`) | Xác minh bảo mật thông tin công khai và phân quyền bác sĩ. |
| **Luồng 5: Patient tìm phòng nội viện** | Tìm phòng theo khoa/bác sĩ/mã → dẫn đường cùng tầng & liên tầng (thang máy/cầu thang) → chế độ xe lăn → tránh hành lang đóng → tự cập nhật khi đổi version bản đồ. | **PASS** (`indoor-navigation.test.ts`, `master-gps-indoor-offline-audit.test.ts`) | Đã sửa thêm lỗi race condition khi quét QR khác chi nhánh trong `indoor-nav.tsx`. |
| **Luồng 6: GPS & dẫn đường đến bệnh viện** | Admin đổi tọa độ chi nhánh → đồng bộ version mới → kiểm tra máy trạng thái quyền GPS, lọc nhiễu/teleport, hủy request khi timeout, tính tuyến OSRM + hướng dẫn tiếng Việt, phát hiện đi lệch tuyến & đến nơi. | **PASS** (`clinic-location.test.ts`, `gps-geolocation.test.ts`, `advanced-features.test.ts`) / **PARTIAL** (GPS phần cứng thực tế) | Cần kiểm tra thêm trên thiết bị di động thật ngoài trời (Android/iOS/Cốc Cốc/Safari). |
| **Luồng 7: Offline & Background Sync** | Pre-warm cache lịch hẹn/QR/đơn thuốc/bản đồ → ngắt mạng → kiểm tra hàng đợi idempotent + backoff → `forceRetryFailed` reset bộ đếm thử lại → đăng xuất/đổi tài khoản xóa sạch cả `cc_offline_v1:*` và `cc_med_reminders:*`. | **PASS** (`advanced-features.test.ts`, `real-world-flows-and-qr.test.ts`) | Đã loại bỏ nguy cơ rò rỉ dữ liệu giữa các tài khoản. |
| **Luồng 8: Bác sĩ nghỉ đột xuất (Bulk Reschedule)** | Khóa theo ngày/buổi (kể cả ca 11:30–12:30 vắt qua 12:00) → lọc bác sĩ cùng chuyên khoa → bảo vệ lịch `checked_in`/`ongoing` → không trùng lịch khi mở lại ca sau `notify_patient_reselect` → báo rõ kết quả từng lịch. | **PASS** (`advanced-features.test.ts`, `real-world-flows-and-qr.test.ts`) | Đã sửa lỗi double-booking khi mở lại lịch nghỉ và lỗi tự chọn bác sĩ khác chuyên khoa. |
| **Luồng 9: Medication Reminder & Tái khám** | Bác sĩ kê đơn → tạo lịch nhắc nhiều ngày → từ chối lịch thiếu giờ uống → sửa/hủy đơn hủy lịch cũ & tạo lịch mới → đặt lịch tái khám → ưu tiên hiển thị lịch `pending` lên đầu. | **PASS** (`advanced-features.test.ts`) | Thông báo cục bộ khi khởi động lại thiết bị cần kiểm tra trên bản dev build Android/iOS thực tế. |
| **Luồng 10: No-show Analytics** | Loại trừ lịch tương lai khỏi mẫu số → tách biệt lịch hủy và no-show → tính doanh thu dự kiến / thực thu / hoàn tiền / thuần chính xác → gắn cờ đặt cọc bắt buộc có lý do & không ghi trùng trạng thái. | **PASS** (`advanced-features.test.ts`, `real-world-flows-and-qr.test.ts`) | Đã xác minh công thức thống kê & bảo vệ audit log. |

---

## 2. Kết quả kiểm tra QR, GPS và Offline

### QR Code
- **Encoder & PNG (`src/core/utils/qr.ts`, `src/core/utils/png.ts`)**: PASS trên 4 nhóm payload (token ngắn 22 ký tự, `CCQR:v1` 32 ký tự, URL 78 ký tự, URL UTF-8 tiếng Việt 156 ký tự). Đảm bảo chuẩn ISO/IEC 18004 Level M (15% sửa lỗi), quiet zone 4 module, PNG 1-bit đen `#000000` trên nền `#FFFFFF`.
- **Web Scanner (`src/shared/ui/qr-scanner.web.tsx`)**: Đã bổ sung kiểm tra HTTPS, `BarcodeDetector` trên stream video và fallback chọn ảnh QR. Cần test thực tế trên Chrome, Cốc Cốc, Safari khi mở HTTPS/localhost.
- **Physical Device Scan**: **BLOCKED** trong môi trường CLI (không có camera & thiết bị Android/iPhone vật lý).

### GPS
- **Logic định vị, lọc nhiễu, OSRM routing, off-route, arrival**: PASS toàn bộ unit & integration test.
- **Offline tiles**: Đã gỡ bỏ điều kiện ẩn tile khi offline trong `InAppRouteMap`.
- **Hardware GPS / Voice TTS**: Cần xác minh thực tế trên Android/iPhone thật.

### Offline
- **Cache isolation & retry**: PASS. Xác nhận `clearUserScopedStorage` xóa sạch cả khóa `cc_med_reminders:${userId}` và `cc_offline_v1:${userId}:*`; `forceRetryFailed` reset retry budget cho lỗi mạng và không retry mù lỗi nghiệp vụ (`SLOT_TAKEN`).
