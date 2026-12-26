# Báo cáo Bàn giao Hệ thống Bản đồ & Chỉ đường Bên trong Bệnh viện (Indoor Navigation 2D/3D)

## 1. Kiến trúc đã triển khai

Hệ thống Indoor Navigation 2D/3D được tích hợp trực tiếp vào ứng dụng cross-platform **ClinicCare** (Expo SDK 58 + TypeScript + Expo Router, một codebase cho iOS, Android & Web), tuân thủ nghiêm ngặt kiến trúc phân lớp và các quy tắc `R1–R15` trong `docs/MIGRATION_RULES.md`:

- **Domain thuần TypeScript (`src/core/domain/`, R5 — không import React/RN/Expo)**:
  - `src/core/domain/indoor-types.ts`: Mô hình phân cấp `Branch → IndoorBuilding → IndoorFloor → IndoorMapVersion → IndoorMapObject / IndoorNavNode / IndoorNavEdge / IndoorQrLocation / IndoorMapChangeHistory`, tiêu chí định tuyến, hợp đồng mở cho cảm biến định vị (`IndoorPositioningAdapter`).
  - `src/core/domain/indoor-validation.ts`: Bộ kiểm tra hợp lệ trước xuất bản (9 nhóm luật tự động, bao gồm kiểm tra giao cắt đoạn thẳng – hình chữ nhật Liang-Barsky để chặn đường đi xuyên tường / khu vực cấm và duyệt BFS kiểm tra tính liên thông từ lối vào).
  - `src/core/domain/indoor-routing.ts`: Thuật toán tìm đường A* / Dijkstra đa tòa nhà – đa tầng, bộ sinh hướng dẫn từng bước tiếng Việt theo hình học vector (tính góc rẽ trái/phải/thẳng bằng tích có hướng và xác định phòng nằm bên trái/phải), kiểm tra hiệu lực tuyến đang đi (`checkActiveRouteValidity`), và tạo/xác thực checksum mã QR nội viện (`buildIndoorQrCode`, `verifyIndoorQrFormat`).
- **Tầng dữ liệu & Đồng bộ (`src/core/data/`, `src/shared/platform/`)**:
  - `src/core/data/indoor-repository.ts`: Toàn bộ API đọc/ghi có kiểm tra phân quyền `requireAdmin` ở tầng nghiệp vụ, tách biệt chặt theo `branch_id`, quản lý vòng đời `draft / published / archived`, kiểm tra hợp lệ trước xuất bản, khôi phục phiên bản, đóng/mở lối đi trực tiếp và xác thực QR.
  - `src/core/data/indoor-seed.ts`: Dữ liệu khởi tạo (fixture) cho chi nhánh `b1` (Tòa nhà A 3 tầng + Tòa nhà B 1 tầng có cầu nối) và `b2` (Quận 3) gắn với bác sĩ & phòng khám thật trong hệ thống. Không hardcode danh sách cố định — Admin tạo/sửa/xóa tự do cho bất kỳ chi nhánh mới nào.
  - `src/shared/platform/indoor-sync.ts` & `indoor-sync.web.ts`: Lưu trữ offline (IndexedDB trên Web / AsyncStorage fallback trên Native) và đồng bộ realtime giữa các tab trình duyệt qua `BroadcastChannel`.
- **Tầng UI Cross-platform (`src/features/indoor/`, `src/app/`)**:
  - `src/features/indoor/ui/floor-plan-2d.tsx`: Bản đồ 2D tương tác (pan, zoom, lớp nền bản vẽ tham chiếu, lưới mét, phòng/tường/hành lang/thang máy/cầu thang/tiện ích, tuyến đường có mũi tên chỉ hướng, chế độ Admin Editor chọn/vẽ/nối cạnh).
  - `src/features/indoor/ui/floor-plan-3d.tsx`: Chế độ 3D Isometric đa tầng liên kết trực tiếp dữ liệu phòng, trục thang máy/cầu thang và tuyến đường thực tế (xoay 360°, nghiêng góc nhìn, zoom, ẩn/hiện từng tầng, làm nổi bật tầng hiện tại & tầng đích, chạm phòng xác định đúng tòa nhà và tầng).
  - `src/app/admin/indoor-maps.tsx`, `src/app/client/indoor-nav.tsx`, `src/app/doctor/indoor-map.tsx`.

---

## 2. Các chức năng Admin

- **Quản lý cấu trúc phân cấp**: Thêm/cập nhật Tòa nhà (mã, tên, khu vực) và Tầng (số tầng, tên, kích thước mét) theo từng chi nhánh mà không trộn lẫn dữ liệu.
- **Trình chỉnh sửa sơ đồ 2D trực quan**:
  - Thêm phòng khám (tự động gắn điểm cửa `entry_node_id`), tường ngăn, hành lang, thang máy, cầu thang, nhà vệ sinh, khu vực hạn chế, điểm định tuyến.
  - Nối 2 điểm định tuyến thành cạnh (hỗ trợ cả nối thang máy/cầu thang liên tầng), di chuyển X/Y, thay đổi kích thước Rộng/Cao, bật/tắt hỗ trợ xe lăn, xóa đối tượng.
  - Phóng to, thu nhỏ, kéo bản đồ, **Hoàn tác (Undo) / Làm lại (Redo)**.
- **Hỗ trợ nhập bản vẽ có sẵn**: Nhập URL ảnh sơ đồ mặt bằng làm lớp nền tham chiếu với độ mờ tùy chỉnh; hệ thống chặn xuất bản nếu chỉ có ảnh mà chưa số hóa mạng lưới định tuyến.
- **Vòng đời Bản nháp – Xuất bản – Lưu trữ**:
  - Không cho sửa trực tiếp bản đang xuất bản (tránh hỏng bản đồ bệnh nhân đang xem).
  - Tạo bản nháp từ bản chính thức, lưu nháp, xem trước 2D/3D, chạy kiểm tra hợp lệ, xuất bản nguyên tử (tự động lưu trữ bản cũ), xem lịch sử thay đổi và **Khôi phục (Rollback)** phiên bản trước.
- **Kiểm tra hợp lệ tự động trước xuất bản**: Chặn xuất bản nếu có phòng thiếu tên/mã, trùng mã phòng, tọa độ ngoài phạm vi tầng, điểm cô lập, hành lang đứt đoạn, thang máy/cầu thang chưa nối tầng, phòng không thể tiếp cận từ lối vào, hoặc đoạn đường đi xuyên tường / khu vực cấm.
- **Đóng/mở lối đi trực tiếp & Quản lý mã QR**: Đóng/mở ngay từng đoạn hành lang hoặc thang máy kèm lý do; tạo mã QR định vị có checksum gắn với điểm định tuyến.

---

## 3. Các chức năng Bệnh nhân

- **Tìm nhanh theo lịch hẹn**: Tự động nhận diện lịch hẹn sắp tới, hiển thị bác sĩ, chuyên khoa, giờ khám, tòa nhà, tầng, phòng và nút 1 chạm **Tìm đường đến phòng khám** (tự cảnh báo nếu phòng khám đổi vị trí ở phiên bản bản đồ mới).
- **Tìm kiếm đa tiêu chí & Tiện ích nhanh**: Tìm theo tên bác sĩ, khoa/chuyên khoa, tên phòng, mã phòng, dịch vụ, tòa nhà, tầng; lọc nhanh Nhà vệ sinh, Nhà thuốc, Thang máy, Cầu thang, Tiếp nhận, Khu chờ, Xét nghiệm, Cấp cứu, Lối vào/ra. Không hiển thị phòng đã ngừng hoạt động.
- **Định vị nội viện trung thực**:
  - Quét/nhập mã QR nội viện (xác thực checksum + chi nhánh, không tin tọa độ tùy ý từ client).
  - Chọn điểm xuất phát thủ công từ các điểm công cộng (sảnh chính, lễ tân, thang máy) khi chưa quét QR.
  - Phân biệt rõ nhãn nguồn vị trí (QR xác thực vs chọn thủ công), không giả lập GPS ngoài trời là định vị trong nhà.
- **Chỉ đường thông minh & Tiếp cận cho mọi lứa tuổi**:
  - Hỗ trợ 4 tiêu chí: Đường ngắn nhất, Ưu tiên thang máy, **Xe lăn / Tiếp cận** (loại bỏ cầu thang bộ, cảnh báo rõ khi thang máy tạm ngừng), Ít đổi tầng nhất.
  - Chuyển đổi linh hoạt giữa **Bản đồ 2D**, **Mô hình 3D**, và **Chỉ dẫn chữ từng bước** (người cao tuổi không bắt buộc phải đọc bản đồ).
  - Nút tăng cỡ chữ (`Chữ: Chuẩn / Lớn / Rất lớn`), bật/tắt **đọc chỉ dẫn bằng giọng nói tiếng Việt**, tự động chuyển tầng trên bản đồ theo bước hiện tại, nút “Đi nhầm đường?” để quét lại QR, tự động cảnh báo và tính lại tuyến khi hành lang đóng hoặc bản đồ cập nhật.
  - Chế độ ngoại tuyến hiển thị rõ cảnh báo dữ liệu đã lưu có thể đã cũ.

---

## 4. Các chức năng Bác sĩ

- Màn hình `src/app/doctor/indoor-map.tsx` (chỉ xem — không được sửa sơ đồ chung):
  - Hiển thị nổi bật phòng làm việc được phân công trên bản đồ 2D/3D theo phiên bản đã xuất bản mới nhất.
  - Cảnh báo ngay nếu vị trí/mã phòng làm việc thay đổi trong phiên bản sơ đồ mới.
  - Xem nhanh đường đi từ phòng làm việc tới các khu chức năng liên quan (xét nghiệm, nhà thuốc, lễ tân, cấp cứu, phòng khám khác).

---

## 5. Cấu trúc Database và Migration

Migration PostgreSQL / Supabase an toàn, idempotent tại [20261226_003_indoor_navigation.sql](file:///e:/VKU/HK1_2026-2027/Đa%20nền%20tảng/ReactNativeApp-Medical-appointment/supabase/migrations/20261226_003_indoor_navigation.sql):

- `public.indoor_buildings` (FK → `branches`, unique `(branch_id, code)`)
- `public.indoor_floors` (FK → `branches`, `indoor_buildings`, check `width_meters > 0`, `height_meters > 0`)
- `public.indoor_map_versions` (trạng thái `draft | published | archived`, unique `(branch_id, version_number)`)
- `public.indoor_map_objects` (tọa độ & kích thước hình học `x, y, width, height`, `code, name, department, doctor_ids, service_tags, entry_node_id, is_walkable, is_restricted`)
- `public.indoor_nav_nodes` (tọa độ `x, y`, `node_type`, `connector_group_id`, `is_public_start`)
- `public.indoor_nav_edges` (FK `from_node_id`, `to_node_id`, `distance_meters`, `edge_type`, `is_open`, `closed_reason`, `wheelchair_accessible`, `is_restricted`)
- `public.indoor_qr_locations` (PK `(id, map_version_id)`, `qr_code`, FK → `indoor_nav_nodes`)
- `public.indoor_map_change_history` (lịch sử audit chỉnh sửa & xuất bản)
- **RLS Policies**: Chỉ `admin` có quyền ghi; `patient` và `doctor` chỉ được `SELECT` các phiên bản `status = 'published'`.

---

## 6. Thuật toán định tuyến

- Triển khai **A\*** (với heuristic khoảng cách Euclidean cùng tầng / trọng số chuyển tầng hợp lệ — tương đương Dijkstra khi khác tầng) trên đồ thị có hướng/hai chiều `NavigationGraph`.
- Lọc cứng cạnh đóng (`!is_open`), cạnh cấm (`is_restricted`), và với chế độ `wheelchair`: loại hoàn toàn `stairs`, `escalator` và mọi cạnh `wheelchair_accessible === false`.
- **Sinh chỉ dẫn từng bước từ hình học thật**: gộp các đoạn đi thẳng liên tiếp, tính góc rẽ bằng tích vô hướng & tích có hướng vector để phân loại `straight`, `slight_left/right`, `turn_left/right`, `u_turn`, gộp bước đi thang máy/cầu thang liên tầng, và xác định phòng đích nằm bên trái/phải/trước mặt.

---

## 7. Công nghệ bản đồ 2D/3D

- **2D (`FloorPlan2D`)**: Pure React Native `View` + `Pressable` + `expo-image` + `StyleSheet.create`, chạy đồng nhất trên iOS, Android và Web mà không cần thư viện native nặng hay DOM web.
- **3D (`FloorPlan3D`)**: Phép chiếu 3D Isometric (xoay trục Z theo góc `yaw` và nghiêng theo `pitch`) dựng từ chính tọa độ thực của `IndoorFloor`, `IndoorMapObject`, trục thang máy/cầu thang và `IndoorRoute`.

---

## 8. Phương thức định vị trong nhà

- **Đã triển khai thực tế**:
  1. **QR Code nội viện có checksum xác thực** (`CC-INDOOR:<branchId>:<qrId>:<checksum>`), tra cứu server/repository để lấy đúng tòa nhà, tầng, node.
  2. **Chọn vị trí xuất phát thủ công** theo danh sách điểm công cộng do Admin cấu hình.
- **Kiến trúc mở cho phần cứng (`INDOOR_HARDWARE_ADAPTERS`)**: Đã định nghĩa interface `IndoorPositioningAdapter` cho **Bluetooth BLE Beacon**, **Wi-Fi RTT**, và **UWB**. Các adapter hiện trả về `isInfrastructureAvailable() === false` một cách trung thực vì chưa có hạ tầng cảm biến vật lý.

---

## 9. Danh sách API (Repository & Hooks)

- **Admin (yêu cầu quyền `admin`)**:
  - `adminListIndoorVersions`, `adminGetMapVersionBundle`
  - `adminSaveBuilding`, `adminSaveFloor`
  - `adminCreateDraftMap`, `adminSaveDraftContents`
  - `adminValidateMapVersion`, `adminPublishMapVersion`, `adminRollbackMapVersion`
  - `adminToggleEdgeOpenStatus`, `adminCreateQrLocation`
- **Bệnh nhân / Bác sĩ (chỉ đọc bản `published`)**:
  - `getPublishedIndoorMap`, `searchIndoorRooms`
  - `getAppointmentIndoorTarget`, `getDoctorIndoorWorkspace`
  - `resolveIndoorQrCode`, `calculateIndoorRoute`

---

## 10. Kết quả kiểm thử thực tế

- `npm run typecheck` (`tsc --noEmit`): **PASS (0 lỗi)**.
- `npx eslint .` (bao gồm các quy tắc `R1–R5` và React Compiler): **PASS (0 lỗi)**.
- `npm test`: **30 / 30 test PASS** (9 suites, bao gồm toàn bộ **9 kịch bản kiểm thử bắt buộc Test 1–Test 9** trong `tests/indoor-navigation.test.ts` và 21 test hồi quy các module cũ — không ảnh hưởng lịch hẹn, bác sĩ, bệnh nhân, chi nhánh, thanh toán).
- `npx expo export --platform web --output-dir dist`: **PASS** (đóng gói production bundle Web thành công).

---

## 11. Các lỗi đã phát hiện và sửa trong quá trình kiểm thử & audit

1. **Chữ ký `useQuery`**: Ban đầu truyền `(fetcher, deps)` thay vì `(key, fetcher)` theo convention của dự án → đã sửa sang key-based `useQuery` trong `src/features/indoor/hooks/use-indoor.ts` để tự động đồng bộ realtime khi có mutation.
2. **React Native 0.88 `StyleSheet.absoluteFillObject`**: Không tồn tại trên typings mới → đổi sang `StyleSheet.absoluteFill` trong `floor-plan-2d.tsx` và `floor-plan-3d.tsx`.
3. **React Compiler `react-hooks/set-state-in-effect` & `preserve-manual-memoization`**: Loại bỏ `setState` đồng bộ trong `useEffect` bằng `useMemo` dẫn xuất trực tiếp (`effectiveVersionId`, `effectiveBuildingId`, `effectiveFloorId`) tại cả 3 màn hình Admin/Patient/Doctor, tránh re-render dây chuyền.

---

## 12. Các giới hạn còn tồn tại

- Quét QR bằng camera trực tiếp cần tích hợp `expo-camera` (chưa cài thêm native package theo quy tắc R10); hiện người dùng có thể nhập mã QR hoặc chọn điểm QR xác thực trực tiếp để kiểm thử đầy đủ luồng xác thực.
- Giọng nói tiếng Việt hoạt động trực tiếp trên Web qua Web Speech API (`vi-VN`); trên Native iOS/Android cần cài `expo-speech` trong development build để kích hoạt TTS native.
- Định vị tự động bằng Bluetooth Beacon / Wi-Fi RTT / UWB chỉ mới sẵn sàng ở mức kiến trúc adapter, chưa có thiết bị phần cứng để kiểm chứng thực địa.

---

## 13. Hạ tầng hoặc API Key cần cấu hình khi triển khai thực tế

- Chạy migration `supabase/migrations/20261226_003_indoor_navigation.sql` trên dự án Supabase production.
- In và dán bảng mã QR vật lý (`CC-INDOOR:...`) xuất từ màn hình Admin tại các sảnh, hành lang và trước cửa thang máy của từng chi nhánh.
- (Tùy chọn) Cài đặt `npx @expo/agent-cli install expo-camera expo-speech` nếu muốn quét QR qua camera native và đọc giọng nói trên iOS/Android.

---

## 14. Hướng dẫn Admin tạo sơ đồ và xuất bản bản đồ

1. Đăng nhập tài khoản Admin (`admin@cliniccare.vn`), mở menu **Bản đồ nội viện 2D/3D** (`/admin/indoor-maps`).
2. Chọn **Chi nhánh** cần quản trị.
3. Vào tab **Tòa nhà & Tầng** để tạo Tòa nhà, Tầng (nhập chiều rộng/sâu theo mét) và tùy chọn nhập URL ảnh bản vẽ tham chiếu.
4. Bấm **Tạo bản nháp mới** để tạo phiên bản chỉnh sửa an toàn mà không ảnh hưởng bản đồ bệnh nhân đang xem.
5. Ở tab **Trình sửa 2D/3D**, chọn công cụ vẽ (`+ Phòng khám`, `+ Tường`, `+ Hành lang`, `+ Thang máy`, `+ Cầu thang`, `+ Điểm nối`, `Nối 2 điểm`), chạm lên bản đồ để đặt đối tượng, tinh chỉnh mã phòng/tên/tọa độ, và liên kết thang máy/cầu thang giữa các tầng.
6. Vào tab **Lối đi & QR** để tạo mã QR cho các điểm định vị công cộng hoặc đóng/mở lối đi khi bảo trì.
7. Bấm **Lưu bản nháp** → **Kiểm tra hợp lệ** → sửa toàn bộ lỗi (nếu có) → bấm **Xuất bản sơ đồ**. Nếu phát hiện sự cố sau xuất bản, vào tab **Phiên bản** bấm **Khôi phục**.

---

## 15. Hướng dẫn Bệnh nhân tìm phòng và sử dụng chỉ đường

1. Đăng nhập tài khoản Bệnh nhân (`benhnhan@cliniccare.vn`), mở **Tìm phòng nội viện** (`/client/indoor-nav`) từ Trang chủ, thanh bên, thẻ Lịch hẹn của tôi (**Tìm phòng bên trong bệnh viện (2D/3D)**), hoặc sau khi đến cổng bệnh viện ở màn hình Dẫn đường ngoài trời.
2. Nếu đã có lịch hẹn sắp tới, bấm ngay nút **Tìm đường đến phòng khám** trên thẻ lịch hẹn.
3. Xác định vị trí hiện tại bằng cách bấm **Quét mã QR** tại sảnh/hành lang hoặc chọn vị trí bạn đang đứng trong danh sách điểm công cộng.
4. Hoặc tìm bất kỳ phòng khám/tiện ích nào bằng thanh tìm kiếm (theo tên bác sĩ, khoa, mã phòng, nhà thuốc, nhà vệ sinh…) và chọn tiêu chí phù hợp (VD: **Xe lăn / Tiếp cận** nếu cần tránh cầu thang).
5. Theo dõi hướng dẫn từng bước trên **Bản đồ 2D**, **Mô hình 3D**, hoặc chuyển sang **Chỉ dẫn chữ** kết hợp nút **Chữ: Rất lớn** và **Đọc chỉ dẫn** (giọng nói tiếng Việt). Bấm **Bước tiếp theo** để tự động chuyển tầng trên bản đồ; nếu đi nhầm đường, bấm **Đi nhầm đường?** để quét lại mã QR gần nhất.
