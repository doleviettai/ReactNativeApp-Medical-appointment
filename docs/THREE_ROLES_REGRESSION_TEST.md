# BÁO CÁO KIỂM THỬ HỒI QUY 3 QUYỀN: ADMIN – DOCTOR – PATIENT (THREE ROLES REGRESSION TEST)

**Ngày kiểm thử:** 2026-12-28  
**Lệnh đã chạy thực tế:**
- `npm run typecheck` (`tsc --noEmit`) → **PASS** (0 lỗi)
- `npx eslint .` → **PASS** (0 lỗi, 9 warnings có sẵn từ trước)
- `npm test` (11 file kiểm thử, 31 suites, 83 test cases) → **PASS** (83/83 pass, 0 fail)

---

## 1. Kết quả các kịch bản nghiệp vụ bắt buộc (Test A – Test H)

| Kịch bản | Nội dung kiểm tra | Bằng chứng kiểm thử | Kết quả |
|---|---|---|---|
| **Test A – Tạo / gắn bác sĩ** | Kiểm tra bắt buộc `Chi nhánh → Tòa → Tầng (đã publish) → Phòng hợp lệ`; từ chối `branchId` trống hoặc mã phòng tự do `P.999-FAKE`. | `tests/doctor-location-sync-and-three-roles.test.ts` + `tests/master-gps-indoor-offline-audit.test.ts` | **PASS** (logic/repository) |
| **Test B – Chuyển phòng (P101 → P202)** | Chuyển bác sĩ sang phòng mới → phòng cũ không còn hiển thị bác sĩ, phòng mới hiển thị ngay trên bản đồ (`listPublishedMapRoomDoctors`), Workspace bác sĩ & Appointment Target của bệnh nhân cập nhật ngay, QR phòng cũ bị thu hồi (`revoked`), thông báo bệnh nhân được phát sinh. | `tests/doctor-location-sync-and-three-roles.test.ts` | **PASS** |
| **Test C – Thay đổi tầng** | Chuyển bác sĩ từ Tầng 1 sang Tầng 2 cùng tòa nhà → phòng tầng 1 bị gỡ sạch, phòng tầng 2 được liên kết đúng tòa/tầng. | `tests/doctor-location-sync-and-three-roles.test.ts` | **PASS** |
| **Test D – Thay đổi chi nhánh** | Đổi chi nhánh trên form reset sạch tòa/tầng/phòng phụ thuộc; lịch hẹn cũ không bị tự động hủy hoặc tự động di chuyển trái quy tắc. | `tests/branch-building-floor-map.test.ts` + `src/app/admin/doctor-form.tsx` | **PASS** (repository & rules) |
| **Test E – Xóa / ngừng phòng / gỡ phân công** | Gỡ phân công dọn sạch `indoor_map_objects.doctor_ids` và `doctors` không gây lỗi FK; `detectClosedAssignedRooms` phát hiện phòng đóng/xóa và đếm lịch ảnh hưởng mà không làm hỏng dữ liệu lịch sử; kiểm tra ràng buộc xóa Tòa/Tầng đã sửa lỗi cột `status = 'active'` trong Migration 009. | `tests/doctor-location-sync-and-three-roles.test.ts`, `tests/master-gps-indoor-offline-audit.test.ts`, `tests/real-world-flows-and-qr.test.ts` | **PASS** (local tests); **BLOCKED** (chưa thực thi trực tiếp trên Supabase live instance) |
| **Test F – Bản đồ nội viện (Admin → Patient & Doctor)** | Bản đồ chỉ hiện thông tin bác sĩ khi bấm vào phòng (`RoomInfoCard`), ẩn email/SĐT cá nhân; cập nhật phân công đồng bộ ngay sang `listPublishedMapRoomDoctors` và chỉ đường nội viện. | `tests/doctor-location-sync-and-three-roles.test.ts`, `tests/indoor-navigation.test.ts` | **PASS** |
| **Test G – Phân quyền 3 vai trò & đồng thời** | Bác sĩ chỉ đổi được phòng trong chi nhánh của mình; chặn đổi sang tòa/chi nhánh khác (`VALIDATION`); chặn bệnh nhân gọi `doctorChangeMyRoom` (`FORBIDDEN`); optimistic concurrency (`expected_updated_at`) & offline mutation queue concurrency được kiểm thử. | `tests/doctor-location-sync-and-three-roles.test.ts`, `tests/advanced-features.test.ts` | **PASS** (unit/integration); **BLOCKED** (chưa test 2 phiên live song song trên Supabase cloud) |
| **Test H – Mất mạng / Retry / Idempotency** | Không tạo dữ liệu trùng khi retry (`idempotency_key`), exponential backoff, khôi phục hàng đợi offline, không báo thành công giả khi `saveAssignMut` thất bại. | `tests/advanced-features.test.ts`, `tests/real-world-flows-and-qr.test.ts` | **PASS** |

---

## 2. Kết quả toàn bộ 11 bộ kiểm thử tự động (`npm test`)

1. `tests/advanced-features.test.ts` — **PASS**
2. `tests/clinic-location.test.ts` — **PASS**
3. `tests/indoor-navigation.test.ts` — **PASS**
4. `tests/gps-geolocation.test.ts` — **PASS**
5. `tests/sepay-webhook.test.ts` — **PASS**
6. `tests/dynamic-gps-qr.test.ts` — **PASS**
7. `tests/branch-building-floor-map.test.ts` — **PASS**
8. `tests/master-gps-indoor-offline-audit.test.ts` — **PASS**
9. `tests/danang-indoor-map.test.ts` — **PASS**
10. `tests/real-world-flows-and-qr.test.ts` — **PASS**
11. `tests/doctor-location-sync-and-three-roles.test.ts` *(mới)* — **PASS**

**Tổng cộng:** 83/83 test **PASS**, 0 **FAIL**.

---

## 3. Các mục chưa thể xác minh tự động (cần kiểm tra trên môi trường live)

- [ ] Áp dụng `supabase/migrations/20261231_009_doctor_location_sync_and_integrity.sql` lên dự án Supabase thực tế và chạy kiểm thử RPC trực tiếp (`app_admin_save_doctor_assignment`, `app_admin_delete_doctor_assignment`, `app_doctor_change_my_room`, `app_admin_check_building_dependencies`, `app_admin_check_floor_dependencies`).
- [ ] Kiểm thử giao diện trực quan (responsive Desktop/Laptop/Tablet/Android/iPhone) và Realtime giữa 2 trình duyệt/thiết bị đang mở song song sau khi áp dụng migration 009.
