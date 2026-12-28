# BÁO CÁO RÀ SOÁT & SỬA LỖI GIAO DIỆN / TRẢI NGHIỆM TOÀN HỆ THỐNG (UI/UX FULL AUDIT)

**Dự án:** ClinicCare (Expo SDK 58 + React Native + TypeScript + Expo Router — 1 codebase cho iOS, Android & Web)  
**Quy tắc tuân thủ:** `docs/MIGRATION_RULES.md` (R1–R15), `AGENTS.md`

---

## 1. Lỗi giao diện & popup phát hiện được trên toàn hệ thống

| # | Màn hình / Thành phần | Lỗi phát hiện | Nguyên nhân gốc | Cách sửa trực tiếp | Trạng thái |
|---|---|---|---|---|---|
| 1 | `src/shared/ui/select-field.tsx` (ảnh hưởng `/admin/doctor-form` và tất cả biểu mẫu Admin/Doctor/Patient) | Bấm chọn Chi nhánh / Tòa / Tầng / Phòng mở một `<Modal>` toàn màn hình với nền tối `theme.overlay`, che khuất toàn bộ biểu mẫu đang nhập. | `SelectField` luôn render `OptionSheet` bọc `<Modal>` toàn màn hình cho mọi thao tác chọn, kể cả danh sách ngắn trên desktop/tablet/web. | Chuyển mặc định `SelectField` sang **inline dropdown / combobox** (`presentation="dropdown"`) mở ngay dưới ô nhập, không làm tối trang, không che các trường khác; hỗ trợ tìm kiếm nhanh, trạng thái `loading` riêng, `loadError` + nút `Thử tải lại`, nút đóng `✕`, phím `ESC` trên Web (`useEscapeKey` dùng `globalThis`, tuân thủ R3), tự đóng ngay khi `disabled=true` (derived state `isOpen = open && !disabled`). | **FIXED** |
| 2 | `src/features/billing/ui/bank-transaction-dialog.tsx` (`AcceptBankDialog`) | Tạo **2 popup chồng lên nhau (stacked modals)** khi chọn khoản thu bên trong `ConfirmDialog`. | `AcceptBankDialog` đặt `SelectField` bên trong `ConfirmDialog`, mà trước đây `SelectField` mở thêm một `<Modal>` thứ 2. | Khi `SelectField` mặc định mở inline dropdown, không còn hiện tượng modal chồng modal trong `AcceptBankDialog` và mọi dialog tương tự. | **FIXED** |
| 3 | `src/shared/ui/confirm-dialog.tsx` | Overlay/Modal vẫn được mount ẩn khi `open={false}` và thiếu nút đóng `✕` rõ ràng / phím `ESC` trên Web. | Component luôn return `<Modal visible={open} ...>` thay vì unmount khi đóng. | Thêm guard `if (!open) return null;` để không bao giờ giữ overlay/focus sau khi đóng; thêm nút đóng `✕` trên header và hỗ trợ phím `ESC` trên Web (vô hiệu hóa khi `loading`). | **FIXED** |
| 4 | `src/app/admin/doctor-form.tsx` | (a) Khi bản đồ đang tải hoặc chưa publish, hiển thị ô nhập tự do `Mã phòng tạm thời`, cho phép lưu mã phòng tùy ý không thuộc bản đồ. (b) Danh sách Chi nhánh không hiện địa chỉ. (c) Không có breadcrumb `Chi nhánh → Tòa → Tầng → Phòng`. (d) Thiếu trạng thái loading/error/retry riêng cho từng dropdown. | Thiếu kiểm soát trạng thái tải của `useBranches` / `usePublishedIndoorMap`, có nhánh fallback `<TextField>` và `validateDoctorDraft` chỉ kiểm tra `d.room.trim()`. | Xóa hoàn toàn ô nhập phòng tự do; bắt buộc chọn đủ `Chi nhánh → Tòa nhà → Tầng (đã publish) → Phòng` trên `validateDoctorDraft`; thêm breadcrumb trực quan, hiển thị tên + địa chỉ chi nhánh, truyền `loading`/`loadError`/`onRetry`/`emptyMessage` cho từng `SelectField`; hiển thị cảnh báo + nút chuyển nhanh sang `/admin/indoor-maps` khi chưa có bản đồ hoặc tầng chưa có phòng hợp lệ. | **FIXED** |
| 5 | `src/app/doctor/professional-form.tsx` | Bác sĩ có thể gõ tự do bất kỳ tên phòng nào vào `<TextField label="Phòng khám">`. | Màn hình dùng `TextField` tự do và gọi `saveProfessional` chỉ cập nhật chuỗi `room`. | Thay bằng chuỗi `SelectField` `Tòa nhà → Tầng (đã xuất bản) → Phòng khám` giới hạn trong đúng **chi nhánh hiện tại** của bác sĩ và lưu qua `doctorChangeMyRoom`. | **FIXED** |
| 6 | `src/app/client/indoor-nav.tsx` & `src/app/doctor/indoor-map.tsx` | Bấm vào phòng trên bản đồ 2D/3D của Bệnh nhân chưa hiện danh sách bác sĩ phụ trách; bản đồ Bác sĩ không mở thẻ thông tin khi chạm phòng. | `client/indoor-nav.tsx` chỉ render tên/mã phòng; `doctor/indoor-map.tsx` chưa truyền `onSelectObject`/`onSelectRoom`. | Tạo `src/features/indoor/ui/room-info-card.tsx` chỉ mở khi chạm vào phòng (giữ bản đồ 2D/3D gọn, không hiển thị tràn tên bác sĩ); hiển thị tên bác sĩ, chuyên khoa, trạng thái hoạt động, nhiều bác sĩ hoặc trạng thái "Phòng hiện chưa được phân công bác sĩ", nút "Xem BS" và nút "Chỉ đường tới đây"; ẩn hoàn toàn email/SĐT cá nhân của bác sĩ. | **FIXED** |
| 7 | `src/app/client/doctor/[id].tsx` | Chỉ hiện mã phòng dạng text; không hiện Chi nhánh, Tòa nhà, Tầng, không có nút xem bản đồ/chỉ đường; hiển thị SĐT cá nhân của bác sĩ cho bệnh nhân. | Chưa kết nối `useBranches` và `usePublishedIndoorMap`. | Hiển thị đầy đủ Chi nhánh (tên + địa chỉ), Tòa nhà, Tầng, Phòng khám; thêm nút `Xem trên bản đồ & Chỉ đường nội viện` deep-link thẳng tới `/client/indoor-nav?branchId=...&roomId=...`; gỡ hiển thị SĐT cá nhân của bác sĩ. | **FIXED** |
| 8 | `src/app/admin/doctor/[id].tsx` | Chỉ hiện chuỗi `doctor.room`, chưa hiện rõ cấu trúc `Chi nhánh → Tòa nhà → Tầng → Phòng` và phòng luân phiên. | Chưa tra cứu từ `useBranches`, `usePublishedIndoorMap`, `useDoctorLocationAssignments`. | Bổ sung mục `Địa điểm làm việc (Chi nhánh → Tòa → Tầng → Phòng)` hiển thị đầy đủ vị trí chính thức và các phòng luân phiên đang hoạt động. | **FIXED** |

---

## 2. Danh sách file UI/UX đã chỉnh sửa / tạo mới

- `src/shared/platform/escape-key.ts` *(mới)* — Hook `useEscapeKey` đóng dropdown/dialog bằng phím ESC trên Web, tuân thủ R3 (không dùng `window`/`document`).
- `src/shared/ui/select-field.tsx` — Nâng cấp thành inline dropdown/combobox có tìm kiếm, loading, error+retry, nút đóng, ESC; giữ `OptionSheet` cho sheet độc lập.
- `src/shared/ui/confirm-dialog.tsx` — Unmount khi `open=false`, thêm nút đóng `✕` và ESC trên Web.
- `src/features/indoor/ui/room-info-card.tsx` *(mới)* — Thẻ thông tin phòng & bác sĩ phụ trách khi chạm phòng trên bản đồ 2D/3D.
- `src/app/admin/doctor-form.tsx` — Bắt buộc chuỗi `Chi nhánh → Tòa → Tầng → Phòng`, bỏ ô nhập phòng tự do, breadcrumb, quản lý tạm ngưng/kích hoạt/gỡ phân công.
- `src/app/admin/doctor/[id].tsx` — Hiển thị đầy đủ chuỗi địa điểm chính thức và phòng luân phiên.
- `src/app/doctor/professional-form.tsx` — Chọn phòng hợp lệ theo bản đồ đã xuất bản trong phạm vi chi nhánh của bác sĩ.
- `src/app/doctor/indoor-map.tsx` — Hỗ trợ chạm phòng 2D/3D để xem thông tin phòng, bác sĩ và chỉ đường.
- `src/app/client/indoor-nav.tsx` — Hiển thị `RoomInfoCard` khi chạm phòng 2D/3D, hỗ trợ `params.roomId` mở đúng tầng & phòng.
- `src/app/client/doctor/[id].tsx` — Hiển thị đầy đủ Chi nhánh/Tòa/Tầng/Phòng + nút xem bản đồ & chỉ đường, bỏ SĐT cá nhân.

---

## 3. Kiểm tra kỹ thuật & giới hạn chưa xác minh trực tiếp

- `npm run typecheck` (`tsc --noEmit`): **PASS** (0 lỗi).
- `npx eslint .` (bao gồm các quy tắc khóa R1–R5): **PASS** (0 lỗi, 9 warning có sẵn từ trước ở các file không thuộc phạm vi sửa).
- **Chưa xác minh trực quan trên thiết bị thật (iOS/Android/Desktop browser runtime):** Trong môi trường sandbox hiện tại không có simulator/trình duyệt kết nối Supabase live để chụp ảnh từng viewport (Desktop/Laptop/Tablet/Android/iPhone). Cần mở `npm start` (`w`, `a`, `i`) sau khi chạy migration 009 để kiểm tra trực quan cuối cùng.
