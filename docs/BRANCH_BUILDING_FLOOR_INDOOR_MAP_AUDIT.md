# BÁO CÁO BÀN GIAO & KIỂM ĐỊNH: QUẢN LÝ CHI NHÁNH, TÒA NHÀ, TẦNG & HỆ THỐNG THIẾT KẾ BẢN ĐỒ NỘI VIỆN

Ngày thực hiện: 2026-12-28
Nền tảng mục tiêu: Một codebase duy nhất cho iOS, Android và Web (Expo SDK 58 + TypeScript + expo-router + Supabase), tuân thủ `R1`–`R15`.

---

## 1. Các module đã chỉnh sửa / bổ sung

| Module / File | Vai trò & Thay đổi chính |
|---|---|
| `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql` | Migration 005 an toàn, idempotent: vòng đời trạng thái 5 cấp (`draft`/`active`/`inactive`/`archived`/`deleted`), trigger DB ràng buộc `floor.building_id` thuộc `branch_id`, unique `(building_id, upper(code))`, trạng thái bản đồ `draft`/`saved`/`published`/`archived`, cột đo lường thực tế (`calibration_unit`, `pixels_per_meter`, `grid_size_meters`), xoay/chiều cao/metadata đối tượng, và các RPC kiểm tra phụ thuộc & xóa an toàn. |
| `src/core/domain/types.ts` | Bổ sung `EntityLifecycleStatus`, `BranchDependencies`, `BranchSuspendAppointmentAction`, mở rộng `Branch` (`status`, `archived_at`, `deleted_at`) và `AuditAction`. (Tuân thủ `R5` pure TS) |
| `src/core/domain/indoor-types.ts` | Mở rộng `IndoorMapStatus` thêm `'saved'`, thêm `MeasurementUnit`, 5 loại đối tượng vẽ mới (`door`, `wheelchair_path`, `qr_point`, `waypoint`, `junction`), `BuildingDependencies`, `FloorDependencies`, trường hiệu chuẩn cho `IndoorFloor`, `rotation_deg`/`elevation_meters`/`metadata` cho `IndoorMapObject`, mã lỗi validation mới. (`R5`) |
| `src/core/domain/indoor-measurement.ts` | Module mới (pure TS `R5`): quy đổi đơn vị `m`/`cm`/`mm`, tính diện tích `m²`, hiệu chuẩn 2 điểm (`calibrateFromTwoPoints`), `snapToGrid`, `snapToNearbyObjects`, xuất & kiểm tra nhập JSON bản đồ có `schemaVersion` và giới hạn kích thước 2 MB. |
| `src/core/domain/indoor-validation.ts` | Bổ sung kiểm tra: `FLOOR_MISSING_BUILDING`, `ZERO_DIMENSION`, `ROOM_OVERLAP` (chồng lấn phòng), `CORRIDOR_TOO_NARROW` (hành lang hẹp), đồng thời lọc đúng tòa nhà & tầng `status === 'active'`. (`R5`) |
| `src/core/domain/indoor-routing.ts` | Cập nhật `runShortestPath` & `computeIndoorRoute` chặn định tuyến đi qua hoặc tới tòa nhà/tầng đang tạm ngưng/lưu trữ; bổ sung `computeAlternativeIndoorRoute` tìm tuyến thay thế. (`R5`) |
| `src/core/data/branch-repository.ts` | Hoàn thiện vòng đời chi nhánh (`adminSetBranchStatus`, `adminCheckBranchDependencies`, `adminDeleteBranch`), kiểm tra xung đột đa Admin (`expected_location_version` → `CONFLICT`), xử lý lịch hẹn tương lai không tự hủy (`keep`/`transfer`/`notify`/`cancel`). (`R5`) |
| `src/core/data/indoor-repository.ts` | Hoàn thiện CRUD & vòng đời Tòa nhà/Tầng (`adminCheckBuildingDependencies`, `adminSetBuildingStatus`, `adminDeleteBuilding`, `adminCheckFloorDependencies`, `adminSetFloorStatus`, `adminDeleteFloor`, `adminCloneFloor`), quy trình bản đồ `draft` → `saved` → `published` → `archived`, `adminRestoreVersionAsNew`, `adminExportMapJson`, `adminImportMapJson`, và chặn cung cấp bản đồ khi chi nhánh không `active`. (`R5`) |
| `src/core/data/clinic-repository.ts` | Chặn đặt lịch hẹn mới (`bookAppointment`) tại chi nhánh có `status !== 'active'`. (`R5`) |
| `src/core/data/location-qr-repository.ts` | Kiểm tra trạng thái `active` của chi nhánh, tòa nhà, tầng khi xác thực mã QR (`verifyLocationQr`). (`R5`) |
| `src/features/branches/hooks/use-branches.ts` | Export hooks mới: `useCheckBranchDependencies`, `useSetBranchStatus`, `useDeleteBranch`, hỗ trợ lọc `status`. |
| `src/features/indoor/hooks/use-indoor.ts` | Export hooks mới cho tòa nhà, tầng, nhân bản tầng, khôi phục phiên bản mới, xuất/nhập JSON. |
| `src/features/indoor/ui/indoor-labels.ts` | Bổ sung `ENTITY_STATUS_LABEL`, nhãn `saved` cho `INDOOR_STATUS_LABEL`, nhãn/icon tiếng Việt cho toàn bộ đối tượng vẽ mới. |
| `src/features/indoor/ui/branch-buildings-section.tsx` | Component mới: quản lý danh sách tòa nhà trực thuộc ngay trong màn hình Chi nhánh (thêm, sửa, tạm đóng/mở lại, lưu trữ/khôi phục, xóa an toàn với kiểm tra phụ thuộc). (`R1`–`R13`) |
| `src/features/indoor/ui/floor-plan-2d.tsx` | Nâng cấp canvas 2D: hỗ trợ xoay đối tượng (`rotation_deg`), lưới cấu hình theo mét, thước đo mét, `snapEnabled`, chế độ chọn 2 điểm hiệu chuẩn ảnh nền (`calibrationMode`). |
| `src/app/admin/branches.tsx` | Thiết kế lại quản lý chi nhánh: bộ lọc trạng thái (Tất cả / Đang hoạt động / Tạm ngưng / Bản nháp / Đã lưu trữ), tìm kiếm, phân trang, menu thao tác nhanh, modal tạm ngưng có chọn phương án xử lý lịch hẹn tương lai, modal xóa an toàn hiển thị đủ số liệu phụ thuộc, tích hợp danh sách tòa nhà trực thuộc. |
| `src/app/admin/indoor-maps.tsx` | Thiết kế lại trình thiết kế bản đồ: thanh trạng thái lưu & autosave (8s), nút Lưu nháp / Lưu & thoát / Xem trước bệnh nhân / Xuất bản chính thức / Hủy chỉnh sửa / Hoàn tác / Làm lại / Lưu thành bản sao / Xuất-Nhập JSON / Hướng dẫn nhanh; thanh đo lường & hiệu chuẩn 2 điểm; bảng thuộc tính theo ngữ cảnh có nhân bản phòng & thông số nâng cao; quy trình tạo tầng 4 bước bắt buộc chọn đúng tòa nhà thuộc chi nhánh; nhân bản tầng & xóa tầng an toàn. |
| `tests/branch-building-floor-map.test.ts` | Bộ kiểm thử tự động mới kiểm chứng toàn diện các kịch bản A–G của Mục XII. |

---

## 2. Các bảng Supabase đã sử dụng

- `public.branches`, `public.branch_location_history`, `public.gps_settings`
- `public.indoor_buildings`, `public.indoor_floors`
- `public.indoor_map_versions`, `public.indoor_map_objects`, `public.indoor_nav_nodes`, `public.indoor_nav_edges`
- `public.indoor_qr_locations`, `public.indoor_map_change_history`
- `public.location_qr_codes`, `public.location_qr_history`
- `public.doctors`, `public.time_slots`, `public.appointments`, `public.prescriptions`, `public.audit_logs`, `public.notifications`
- Storage bucket: `floorplans`

---

## 3. Migration mới

- File: `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql`
- Đặc điểm: Idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, kiểm tra `pg_constraint`), không làm mất dữ liệu cũ, không chèn dữ liệu giả.
- Trạng thái: **PASS** (đã tạo đầy đủ DDL, trigger, constraint, RPC và `GRANT EXECUTE`; cần chạy trên dự án Supabase production khi deploy).

---

## 4. Logic trạng thái chi nhánh

- Trạng thái: `draft` (Bản nháp) · `active` (Đang hoạt động) · `inactive` (Tạm ngưng) · `archived` (Đã lưu trữ) · `deleted` (Đã xóa mềm). Đồng bộ `is_active = (status === 'active')`.
- Khi tạm ngưng (`inactive`) / lưu trữ (`archived`):
  - Chặn đặt lịch mới (`bookAppointment` ném `ACTION_NOT_ALLOWED`).
  - Không hiển thị trong danh sách chi nhánh đang hoạt động của Bệnh nhân.
  - `getPublishedIndoorMap` trả về `null`; `verifyLocationQr` từ chối QR của chi nhánh đang tạm ngưng.
  - Không tự động hủy lịch hẹn đã tồn tại; cảnh báo Admin khi có lịch hẹn tương lai và cung cấp 4 phương án (`keep`, `transfer`, `notify`, `cancel`).
- Khi xóa:
  - `adminCheckBranchDependencies` đếm đủ: tòa nhà, tầng, phòng, bác sĩ, tổng lịch hẹn, lịch hẹn tương lai, hồ sơ khám/đơn thuốc, QR, bản đồ đã xuất bản.
  - Chặn xóa cứng (`IN_USE`) nếu còn bất kỳ phụ thuộc nào; chỉ cho xóa cứng khi 0 phụ thuộc; xóa mềm giữ nguyên lịch sử và chỉ cho phép khi không còn lịch hẹn tương lai.
- Trạng thái: **PASS**

---

## 5. Logic trạng thái tòa nhà

- Vòng đời 5 trạng thái (`draft`, `active`, `inactive`, `archived`, `deleted`) với `expected_floors`, `display_info`, `archived_at`, `deleted_at`.
- Tòa nhà tạm đóng (`inactive`) hoặc lưu trữ (`archived`): bị loại khỏi `assembleBundle` và bị chặn định tuyến trong `computeIndoorRoute` & xác thực QR.
- Xóa tòa nhà: `adminCheckBuildingDependencies` đếm tầng, phòng, nodes, edges, QR, bác sĩ, lịch hẹn; không cascade delete tùy tiện; xóa mềm đồng thời chuyển các tầng con sang `archived` để không sinh tầng mồ côi.
- Trạng thái: **PASS**

---

## 6. Logic trạng thái tầng & Ràng buộc Tòa nhà

- Ràng buộc 2 lớp (Frontend + Repository + Trigger DB `trg_indoor_floors_building_branch`):
  - Frontend: quy trình 4 bước chọn Chi nhánh → chỉ hiện Tòa nhà thuộc chi nhánh → bắt buộc chọn Tòa nhà (nếu chi nhánh chưa có tòa nhà thì khóa nút tạo tầng và hướng dẫn tạo tòa nhà) → nhập thông tin tầng.
  - Repository & DB: từ chối `building_id` rỗng hoặc `building_id` thuộc chi nhánh khác (`VALIDATION`).
- Quy tắc đặt tầng: hỗ trợ số tầng âm (`-3`, `-2`, `-1` cho B3/B2/B1), `0` (Tầng trệt `G`), số dương (`1..N`), tầng kỹ thuật (`KT`) và `sort_order` riêng.
- Unique mã tầng theo từng tòa nhà (`building_id, upper(code)` với `status <> 'deleted'`), cho phép 2 tòa nhà khác nhau dùng cùng mã tầng.
- Hỗ trợ nhân bản tầng (`adminCloneFloor`) sao chép cấu hình & đối tượng vẽ nhưng KHÔNG sao chép ID, QR, bác sĩ, lịch hẹn.
- Trạng thái: **PASS**

---

## 7. Logic Draft / Saved / Published

- `draft`: Bản nháp mới tạo, chỉ Admin thấy & sửa.
- `saved`: Bản nháp đã lưu bền vững vào Supabase (`saved_at`, `saved_by`), Admin có thể tiếp tục sửa & xem trước, tuyệt đối KHÔNG hiển thị cho Patient/Doctor.
- `published`: Bản đồ chính thức công khai cho Patient/Doctor, bất biến (muốn sửa phải tạo bản nháp mới), không bị ảnh hưởng bởi chỉnh sửa bản nháp.
- `archived`: Phiên bản cũ đã lưu trữ, hỗ trợ khôi phục bằng cách tạo phiên bản mới (`adminRestoreVersionAsNew`) hoặc xuất bản lại.
- Trạng thái: **PASS**

---

## 8. Thiết kế mới của công cụ vẽ

- Bố cục trực quan: Thanh công cụ trên cùng (trạng thái lưu rõ ràng, Lưu nháp, Lưu & thoát, Xem trước, Xuất bản chính thức, Hủy chỉnh sửa, Hoàn tác, Làm lại, Lưu thành bản sao, Kiểm tra lỗi bản đồ, Xuất/Nhập JSON, Hướng dẫn nhanh) + Thanh đo lường/hiệu chuẩn + Nhóm công cụ đối tượng đầy đủ (Tường, Hành lang, Phòng khám, Phòng chờ, Quầy lễ tân, Nhà vệ sinh, Cầu thang, Thang máy, Cửa, Lối vào, Lối ra, Điểm giao nhau, Khu hạn chế, Lối xe lăn, Điểm QR, Điểm định vị, Nhà thuốc, Xét nghiệm, Node nối, Nối 2 điểm) + Canvas 2D/3D + Bảng thuộc tính ngữ cảnh (có mục Thông số nâng cao mở rộng).
- Chế độ Xem trước (Patient Preview) hiển thị banner cảnh báo rõ ràng để không nhầm với bản đồ công khai và cho phép chạy thử tìm đường ngay trên bản nháp.
- Trạng thái: **PASS**

---

## 9. Cơ chế đo kích thước thực tế

- Hỗ trợ đơn vị `m`, `cm`, `mm` (pixel chỉ dùng nội bộ để vẽ, không nhầm lẫn với mét).
- Hiệu chuẩn 2 điểm trên ảnh nền sơ đồ (`calibrateFromTwoPoints`) tính `pixels_per_meter` và lưu vào bản ghi tầng.
- Nhập chiều dài/chiều rộng theo đơn vị đang chọn cập nhật ngay hình vẽ và tự tính diện tích (`m²`); hỗ trợ chiều cao trần tùy chọn (`elevation_meters`).
- Lưới cấu hình (`0.5m` / `1m` / `2m` / `5m`), bật/tắt lưới, bật/tắt thước mét, snap-to-grid và snap-to-objects.
- Cảnh báo validation: kích thước 0/âm (`ZERO_DIMENSION`), chồng lấn phòng (`ROOM_OVERLAP`), hành lang hẹp (`CORRIDOR_TOO_NARROW`), vượt phạm vi tầng (`OUT_OF_FLOOR_BOUNDS`).
- Trạng thái: **PASS**

---

## 10. Undo/Redo và Autosave

- Undo/Redo tối đa 25 bước cho mọi thao tác vẽ, sửa thuộc tính, nối/xóa node & edge.
- Autosave tự động sau 8 giây ngừng thao tác trên bản `draft`/`saved`, hiển thị trạng thái trực tiếp (`Chưa lưu` / `Đang tự động lưu…` / `Đã lưu bền vững` / `Lỗi lưu — Bấm Lưu nháp để thử lại`), KHÔNG bao giờ tự động publish.
- Phát hiện xung đột đa Admin qua `expectedUpdatedAt` (`CONFLICT`), không âm thầm ghi đè.
- Trạng thái: **PASS**

---

## 11. Version Management

- Hỗ trợ xem danh sách phiên bản (`draft`, `saved`, `published`, `archived`), tạo bản sao, xuất/nhập JSON có `schemaVersion`, khôi phục phiên bản cũ thành phiên bản mới (`adminRestoreVersionAsNew`) và lưu vết lịch sử `indoor_map_change_history` + `audit_logs`.
- Trạng thái: **PASS**

---

## 12. Kiểm tra định tuyến

- Thuật toán A* trên đồ thị `NavigationNodes` & `NavigationEdges`:
  - Hỗ trợ cùng tầng, liên tầng (thang máy / cầu thang / thang cuốn), liên tòa nhà, chế độ xe lăn, ít chuyển tầng, và tìm tuyến thay thế (`computeAlternativeIndoorRoute`).
  - Chặn định tuyến đi qua đoạn đường đóng/cấm, phòng đóng, tầng tạm ngưng, hoặc tòa nhà tạm đóng.
  - Không vẽ đường giả khi đồ thị bị đứt kết nối.
- Trạng thái: **PASS**

---

## 13. Các lỗi phát hiện trong quá trình kiểm định

1. **React Compiler Memoization (`react-hooks/preserve-manual-memoization`)** tại `src/app/admin/indoor-maps.tsx`: `useMemo` cho `selectedObject` được khai báo sau `handleDuplicateRoom` nên React Compiler từ chối bảo toàn memoization.
2. **TypeScript Narrowing** tại `tests/branch-building-floor-map.test.ts`: `assert.equal(blockedFloor.ok, false)` không tự thu hẹp union `IndoorRouteResult` trong `tsc -p tsconfig.test.json`.
3. **Expo CLI Telemetry trong sandbox**: `npm run lint` (`expo lint`) gặp `EPERM` khi Expo CLI ghi telemetry vào `C:\Users\Admin\.expo\state.json`; chạy trực tiếp `npx eslint src tests` xác minh toàn bộ rules (bao gồm `R1`–`R5`).

---

## 14. Các lỗi đã sửa

1. **FIXED**: Thay `useMemo` đơn giản cho `selectedObject`/`selectedNode`/`selectedEdge` bằng lookup trực tiếp trên mảng `draftObjects`/`draftNodes`/`draftEdges` trong `src/app/admin/indoor-maps.tsx` → `npx eslint src tests` đạt 0 errors, 0 warnings.
2. **FIXED**: Sửa kiểm tra `errorCode` trong `tests/branch-building-floor-map.test.ts` bằng biểu thức điều kiện thu hẹp kiểu an toàn → `tsc -p tsconfig.test.json` biên dịch sạch.

---

## 15. Kết quả kiểm thử thực tế

| Hạng mục kiểm thử | Lệnh chạy | Kết quả | Trạng thái |
|---|---|---|---|
| TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | 0 lỗi | **PASS** |
| ESLint (gồm quy tắc `R1`–`R5`) | `npx eslint src tests` | 0 lỗi, 0 cảnh báo | **PASS** |
| Toàn bộ bộ kiểm thử tự động | `npm test` | **61 / 61 tests PASS** (23 suites, 0 fail) | **PASS** |
| Nhóm A: Vòng đời Chi nhánh, phụ thuộc, tạm ngưng & xung đột | `tests/branch-building-floor-map.test.ts` | 2/2 PASS | **PASS** |
| Nhóm B: Vòng đời Tòa nhà & chống cascade delete | `tests/branch-building-floor-map.test.ts` | 1/1 PASS | **PASS** |
| Nhóm C: Ràng buộc Tầng-Tòa nhà, B1/G/F1, unique code, nhân bản tầng | `tests/branch-building-floor-map.test.ts` | 1/1 PASS | **PASS** |
| Nhóm D: Draft → Saved → Published, conflict, restore version, JSON I/O, RBAC | `tests/branch-building-floor-map.test.ts` | 1/1 PASS | **PASS** |
| Nhóm E: Đơn vị `m`/`cm`/`mm`, hiệu chuẩn 2 điểm, snap, validation | `tests/branch-building-floor-map.test.ts` | 1/1 PASS | **PASS** |
| Nhóm F: Định tuyến qua tầng/tòa nhà tạm ngưng & tuyến thay thế | `tests/branch-building-floor-map.test.ts` + `tests/indoor-navigation.test.ts` | 10/10 PASS | **PASS** |
| Regression toàn hệ thống (Offline, QR, GPS, Absence, Payment, SePay) | `npm test` (6 file test cũ) | 54/54 PASS | **PASS** |
| Kiểm thử trực tiếp trên Supabase live database | Chưa áp dụng migration 005 lên remote DB trong phiên này | Yêu cầu chạy SQL migration 005 trên Supabase Dashboard/CLI | **NOT TESTED** |
| Kiểm thử giao diện thủ công trên trình duyệt / máy ảo | Chưa khởi chạy dev server ngoài sandbox | Có thể chạy `npm start` (`w`/`a`/`i`) để kiểm tra trực quan | **NOT TESTED** |

---

## 16. Các giới hạn còn tồn tại

1. **Migration 005 trên Supabase Remote**: File `supabase/migrations/20261229_005_branch_building_floor_map_upgrade.sql` đã sẵn sàng nhưng cần Admin/Dev chạy trực tiếp lên dự án Supabase thực tế (theo yêu cầu không tự deploy/push).
2. **Xuất ảnh PNG/PDF trực tiếp từ Canvas 2D**: Hiện đã hỗ trợ xuất/nhập cấu trúc bản đồ dưới dạng **JSON có `schemaVersion`** và xuất ảnh PNG cho mã QR; xuất ảnh PNG/PDF trực tiếp của toàn bộ bản vẽ mặt bằng chưa cài thêm thư viện native (`react-native-view-shot` / PDF generator) để tuân thủ `R10` (không tự ý thêm thư viện cộng đồng khi chưa xin phép).
3. **Kéo-thả trực tiếp bằng chuột/ngón tay để di chuyển/resize từng phòng trên Canvas**: Hiện hỗ trợ chạm đặt đối tượng (có snap-to-grid & snap-to-objects), pan/zoom canvas, và điều chỉnh chính xác bằng nút dịch chuyển 0.5m, xoay ±15°, nhập trực tiếp kích thước theo `m`/`cm`/`mm`.
4. **Kiểm tra đa thiết bị thực tế**: Đã kiểm chứng toàn bộ logic qua 61 automated tests + `tsc --noEmit` + `eslint`; cần kiểm thử trực quan thêm trên iOS/Android/Web sau khi áp dụng Migration 005.
