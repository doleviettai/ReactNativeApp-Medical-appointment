# KẾT QUẢ KIỂM THỬ HỆ THỐNG BẢN ĐỒ NỘI VIỆN 2D/3D, QR & PHÂN QUYỀN

**Ngày chạy:** 2026-12-28  
**Môi trường:** Windows, Node.js v24.14.1, Expo SDK 58, TypeScript 6.0.3, Supabase live project (`EXPO_PUBLIC_SUPABASE_URL`).

---

## 1. Kết quả kiểm tra chất lượng mã nguồn (Typecheck, Lint, Automated Test)

| Lệnh kiểm tra | Kết quả | Chi tiết |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | **PASS (0 lỗi)** | Kiểm tra toàn bộ mã nguồn ứng dụng & domain. |
| `EXPO_NO_TELEMETRY=1 npm run lint` (`expo lint`) | **PASS (0 lỗi)** | 0 lỗi, 0 cảnh báo ở `src/app/admin/indoor-maps.tsx` và `src/features/indoor/**` (chỉ còn 3 cảnh báo unused-var có sẵn ở `branches.tsx`). Tuân thủ đủ R1–R5. |
| `npm test` (12 file test / 32 suites) | **PASS (86/86 tests)** | 0 fail, 0 skipped, thời gian chạy ~20.3s. Bao gồm suite mới `tests/indoor-rbac-qr-and-version-lifecycle.test.ts` (3 integration tests chuyên sâu). |

---

## 2. Kết quả kiểm thử tích hợp theo kịch bản nghiệp vụ (Phần 9)

| # | Kịch bản kiểm thử | Trạng thái | Nguồn xác minh |
|---|---|---|---|
| 1 | Admin sinh QR mới (`adminCreateLocationQr`) | PASS (code & integration test) / **Chờ chạy Migration 010 trên Supabase live** | `indoor-rbac-qr-and-version-lifecycle.test.ts`, `real-world-flows-and-qr.test.ts` |
| 2 | Admin sửa & thay thế QR (`adminUpdateLocationQr`, `adminReplaceLocationQr`) | PASS (code & integration test) / **Chờ chạy Migration 010 trên Supabase live** | `indoor-rbac-qr-and-version-lifecycle.test.ts` |
| 3 | Admin thu hồi & kích hoạt lại QR (`adminRevokeLocationQr`, `adminReactivateLocationQr`) | PASS (code & integration test) / **Chờ chạy Migration 010 trên Supabase live** | `indoor-rbac-qr-and-version-lifecycle.test.ts` |
| 4–8 | Admin thêm, sửa, tạm ngừng, xóa tòa nhà (trống hard-delete vs có dữ liệu phụ thuộc soft-delete) | PASS (code & integration test) / **Chờ chạy Migration 010 cho `app_admin_delete_building`** | `branch-building-floor-map.test.js`, `indoor-rbac-qr-and-version-lifecycle.test.ts` |
| 9 | Admin thêm, sửa, xóa tầng (chặn thêm vào tòa nhà ngừng hoạt động, chặn trùng mã tầng) | PASS (code & integration test) / **Chờ chạy Migration 010 cho `app_admin_delete_floor`** | `branch-building-floor-map.test.js`, `indoor-rbac-qr-and-version-lifecycle.test.ts` |
| 10–13 | Admin thêm, sửa, kéo thả, thay đổi kích thước bản đồ & xóa đối tượng | PASS | `master-gps-indoor-offline-audit.test.js`, `danang-indoor-map.test.js` |
| 14–18 | Lưu bản nháp, xuất bản, cập nhật bản chính, so sánh 2 phiên bản, thu hồi, khôi phục bản cũ, xóa bản không còn tham chiếu | PASS (code & integration test) / **Chờ chạy Migration 010 trên Supabase live** | `indoor-rbac-qr-and-version-lifecycle.test.ts`, `indoor-navigation.test.js` |
| 19–20 | Doctor xem phòng được phân công, đổi phòng trong chi nhánh, tạo & thu hồi QR phòng | PASS (code & integration test) / **Chờ chạy Migration 010 cho `app_doctor_*_qr`** | `doctor-location-sync-and-three-roles.test.js`, `indoor-rbac-qr-and-version-lifecycle.test.ts` |
| 21–23 | Patient quét QR, xem bản đồ chính thức, tìm phòng và chỉ đường | PASS (code & integration test) / **Chờ chạy Migration 010 cho `app_verify_location_qr`** | `indoor-navigation.test.js`, `real-world-flows-and-qr.test.ts` |
| 24–27 | Reload dữ liệu, xung đột phiên bản (`CONFLICT` qua `expected_updated_at`), offline/mất mạng, tài khoản không đủ quyền (`FORBIDDEN`) | PASS | `advanced-features.test.js`, `indoor-rbac-qr-and-version-lifecycle.test.ts` |

---

## 3. Hạng mục bị chặn do quyền truy cập hạ tầng (Ghi rõ trung thực, không đánh dấu hoàn thành giả)

1. **Chưa thể tự thực thi DDL SQL trực tiếp lên Supabase production từ terminal này:**
   - Lý do: Trong `.env.local`, `SUPABASE_ACCESS_TOKEN` đang để trống (`""`) và không có chuỗi kết nối `DATABASE_URL` / mật khẩu PostgreSQL trực tiếp (chỉ có `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` và `SUPABASE_SERVICE_ROLE_KEY`, mà PostgREST không cho chạy DDL tùy ý).
   - Hành động cần người quản trị thực hiện 1 lần: Mở **Supabase Dashboard → SQL Editor**, dán và chạy file:
     `supabase/migrations/20261231_010_rbac_grants_qr_and_version_lifecycle_fix.sql`
   - Sau khi chạy xong, toàn bộ 12 RPC đang trả `403 / 42501` trên Supabase live sẽ hoạt động ngay với đúng quyền Admin / Doctor / Patient.
2. **Kiểm thử quét QR bằng camera điện thoại vật lý:**
   - Môi trường agent không có camera điện thoại vật lý. Đã kiểm thử tự động bộ mã hóa chuẩn ISO/IEC 18004 (`encodeQr` + `qrToPng` + `extractQrToken` trong `real-world-flows-and-qr.test.ts`) và xác minh payload chỉ chứa token `CCQR:v1:...` không lộ dữ liệu nhạy cảm. Cần quét thử trực tiếp bằng điện thoại sau khi áp dụng Migration 010.
