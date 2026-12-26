# Báo cáo Audit, Sửa lỗi & Tương thích Đa Thiết bị — Hệ thống GPS & Dẫn đường (ClinicCare)

Ngày hoàn tất: `2026-12-26`  
Nền tảng mục tiêu: Một codebase **Expo SDK 58 + TypeScript + Expo Router** cho **iOS, Android và Web**, tuân thủ các quy tắc `R1–R15` trong `docs/MIGRATION_RULES.md`.

---

## 1. Lỗi đã phát hiện & Nguyên nhân gốc (phân loại P0 / P1 / P2)

| ID | Mức độ | Mô tả lỗi | Nguyên nhân gốc |
|---|---|---|---|
| **GPS-01** | **P0** | Gộp mọi lỗi định vị thành 3 trạng thái (`granted / denied / unavailable`), không phân biệt `timeout`, `blocked`, `insecure_context` (HTTP trên mobile), `unsupported`, và vị trí gần đúng (`Approximate Location`). | `src/shared/platform/location.web.ts` map `err.code === 3` (timeout) thành `unavailable`, không kiểm tra `globalThis.isSecureContext`, không dùng `navigator.permissions.query({ name: 'geolocation' })`, không phân loại độ chính xác (`accuracyMeters > 100m`). |
| **GPS-02** | **P0** | Không có quy trình giải thích trước khi xin quyền (pre-permission UX), không có trạng thái đang tải (`locating`), và không phát hiện thu hồi quyền giữa phiên / khi người dùng quay lại từ Cài đặt. | `navigate.tsx` và `branches.tsx` gọi trực tiếp `requestCurrentLocation()` mà không kiểm tra `Permissions API`, không lắng nghe `permissionStatus.onchange` / `focus` / `AppState`. |
| **GPS-03** | **P0** | GPS hay bị timeout trên Chrome Android / Safari iPhone khi ở trong nhà; không lọc tọa độ cũ (stale), sai thứ tự (out-of-order), nhảy tọa độ (teleport jump khi chuyển Wi-Fi ↔ 4G/5G), hoặc spam cập nhật khi đứng yên. | `location.web.ts` chỉ gọi `enableHighAccuracy: true` duy nhất một lần (không có fallback 1 lần sang chế độ balanced accuracy khi timeout) và chuyển thẳng mọi `GeolocationPosition` thô vào UI mà không qua bộ lọc. |
| **GPS-04** | **P0** | Thiếu khai báo quyền hệ điều hành Native trong `app.json` cho iOS và Android. | `app.json` chưa có `ios.infoPlist.NSLocationWhenInUseUsageDescription`, `ios.infoPlist.NSCameraUsageDescription`, và `android.permissions` (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`). |
| **GPS-05** | **P1** | Yêu cầu tìm đường (`fetchNavigationRoute`) và geocoding (`searchAddresses`, `reverseGeocode`) không hủy request cũ bằng `AbortController`, và geocoding không có timeout nên có thể treo trên mạng 4G/5G chập chờn. | `branch-repository.ts` không hỗ trợ `AbortSignal` cho các hàm mạng; `navigate.tsx` chỉ bỏ qua response cũ bằng `reqId` mà không abort kết nối mạng. |
| **GPS-06** | **P1** | Không thể đổi chi nhánh đích ngay trên màn hình dẫn đường và không thể chạm trực tiếp lên bản đồ để chọn điểm xuất phát khi không có GPS. | `navigate.tsx` thiếu bộ chọn chi nhánh đích; `InAppRouteMap` chỉ hỗ trợ chạm/kéo ghim cho Admin (`onEditablePinChange`), chưa có chế độ chọn điểm xuất phát (`pickOriginMode` / `onPickOrigin`). |
| **GPS-07** | **P1** | Nếu máy chủ tile OpenStreetMap bị lỗi/rate-limit trên Safari/mobile, bản đồ hiển thị nền trắng mà không tự chuyển nguồn dự phòng hay thông báo cho bệnh nhân. | `InAppRouteMap` render `<Image>` tile mà không theo dõi `onLoad` / `onError`. |
| **GPS-08** | **P1** | Quét mã QR nội viện thuộc phiên bản bản đồ cũ bị báo chung là `QR_NOT_FOUND`; chọn vị trí thủ công nội viện gộp tất cả tầng thành một danh sách phẳng. | `resolveIndoorQrCode` chỉ tra trong bản `published` hiện hành mà không đối chiếu `db.indoor.qrLocations` của phiên bản lưu trữ để trả `QR_OUTDATED_VERSION`. |
| **GPS-09** | **P1** | Lỗi React DOM runtime `<button> cannot contain a nested <button>` trên `/client/indoor-nav` (phát hiện trực tiếp khi kiểm thử localhost trên trình duyệt). | Thẻ phòng `<Pressable accessibilityRole="button">` bọc trực tiếp `<Button title="Chỉ đường">` bên trong. |

---

## 2. File đã thêm / sửa

- **`src/core/domain/location-rules.ts`** *(mới, thuần TS — R5)*:
  - Định nghĩa đầy đủ **15 trạng thái định vị & quyền** (`not_requested`, `requesting_permission`, `granted_precise`, `granted_approximate`, `denied`, `blocked`, `gps_unavailable`, `unsupported`, `locating`, `located`, `low_accuracy`, `signal_lost`, `timeout`, `network_error`, `map_service_error`).
  - Bộ lọc GPS `GpsFixFilter`: loại tọa độ không hợp lệ (`NaN`, `(0,0)`), loại dữ liệu cũ (`stale`), loại timestamp ngược (`out_of_order`), lọc nhảy tọa độ khi chuyển mạng (`teleport_jump`), giảm spam khi đứng yên (`throttled`), và phân loại `precise` vs `approximate` (`> 100m`).
  - Bộ điều khiển `createGeolocationService`: kiểm tra `isSupported`, `isSecureContext`, `Permissions API`, tự động fallback **tối đa 1 lần** từ `enableHighAccuracy: true` sang `false` khi timeout/unavailable, chống đăng ký trùng watcher, tự dừng watcher ngay khi bị thu hồi quyền hoặc quá số lần timeout giới hạn.
  - Hàm `detectWebPlatformEnvironment` nhận diện `ios_safari`, `android_chrome`, `android_firefox`, `android_samsung`, `desktop_web`.
- **`src/shared/i18n/location-vi.ts`** *(mới)*: Toàn bộ thông báo tiếng Việt thân thiện cho bệnh nhân cho 15 trạng thái, hướng dẫn bật lại quyền theo từng trình duyệt/HĐH, và thông báo trung thực khi ở trong tòa nhà (`INDOOR_GPS_DISCLAIMER`).
- **`src/shared/ui/location-permission-card.tsx`** *(mới)*: Component hướng dẫn xin quyền thông minh (giải thích trước khi gọi prompt, hiển thị trạng thái `locating`, cảnh báo vị trí gần đúng / dữ liệu cũ, hướng dẫn mở cài đặt và nút `Linking.openSettings()` trên Native khi người dùng bấm, nút fallback chọn vị trí thủ công/bản đồ).
- **`src/shared/platform/location.web.ts`** & **`src/shared/platform/location.ts`**: Adapter Web & Native dùng chung `createGeolocationService`, lắng nghe `navigator.permissions` + `focus` (Web) và `AppState` + `Linking.openSettings()` (Native).
- **`app.json`**: Khai báo chuẩn CNG (R11) cho `ios.infoPlist` (`NSLocationWhenInUseUsageDescription`, `NSCameraUsageDescription`) và `android.permissions` (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`).
- **`src/core/data/branch-repository.ts`**: Bổ sung `createLinkedAbortController` (hỗ trợ cả `AbortSignal` ngoài và `timeoutMs` mặc định 10s–12s) cho `searchAddresses`, `reverseGeocode`, `fetchNavigationRoute`, phân biệt rõ `ABORTED` và `TIMEOUT`.
- **`src/shared/ui/in-app-route-map.tsx`**: Thêm cơ chế tự động fallback tile `osm → carto_light` khi tile OSM lỗi, hiển thị banner báo lỗi + nút **Thử lại** khi cả 2 nguồn tile đều lỗi (không để bản đồ trắng vô hạn), và bổ sung chế độ `pickOriginMode` / `onPickOrigin` cho phép bệnh nhân chạm bản đồ chọn điểm xuất phát.
- **`src/app/client/navigate.tsx`** & **`src/app/client/branches.tsx`**: Tích hợp `LocationPermissionCard`, luồng xin quyền thông minh (chỉ xin khi người dùng bấm), bộ chọn đổi chi nhánh đích ngay trên màn hình dẫn đường, chọn điểm xuất phát bằng chạm bản đồ, `AbortController` hủy request OSRM cũ, truyền tọa độ xuất phát từ `branches` sang `navigate`.
- **`src/core/data/indoor-repository.ts`** & **`src/app/client/indoor-nav.tsx`**: Bổ sung mã lỗi `QR_OUTDATED_VERSION` cho QR thuộc phiên bản bản đồ cũ, hiển thị `INDOOR_GPS_DISCLAIMER`, nâng cấp chọn vị trí thủ công theo cấu trúc **Tòa nhà → Tầng → Điểm công cộng**, hiển thị trung thực trạng thái hạ tầng cảm biến (`Bluetooth BLE Beacon / Wi-Fi RTT / UWB`), sửa triệt để lỗi `<button>` lồng nhau.
- **`tests/gps-geolocation.test.ts`** *(mới)* & **`package.json`**: Bổ sung 8 test cases mới (3 suites) cho Geolocation Service, Permission State, GPS Filter, Watcher Cleanup, Routing Cancellation/Timeout, và Indoor QR Version Expiry.

---

## 3. Quyền hệ thống & Quyền trình duyệt cần thiết

| Nền tảng | Quyền cần thiết | Thời điểm yêu cầu |
|---|---|---|
| **Web (Chrome, Safari, Firefox, Samsung Internet)** | `Geolocation API` (bắt buộc chạy qua **HTTPS** hoặc `localhost`), tùy chọn `Permissions API`. | Chỉ yêu cầu sau khi người dùng bấm **"Xác định vị trí của tôi"** / **"Bắt đầu dẫn đường GPS"** và xác nhận bước giải thích. |
| **iOS (Native / Expo)** | `NSLocationWhenInUseUsageDescription` (vị trí khi dùng app, hỗ trợ cả Precise & Approximate), `NSCameraUsageDescription` (quét QR nội viện/check-in). | Chỉ yêu cầu đúng lúc mở tính năng; không xin quyền chạy nền (`Always`). |
| **Android (Native / Expo)** | `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`. | Xin quyền runtime đúng thời điểm sử dụng; hỗ trợ "Chỉ lần này" và "Chỉ khi dùng ứng dụng". |

---

## 4. Nền tảng đã kiểm thử & Kết quả kiểm thử

### 4.1. Kiểm thử tự động
- `npm run typecheck` (`tsc --noEmit`): **PASS (0 lỗi)**.
- `npx eslint src tests` (kiểm tra tự động `R1–R5` & React Compiler): **PASS (0 lỗi, 0 cảnh báo)**.
- `npm test` (12 suites, **38 / 38 test cases**): **PASS 100%** (bao gồm 8 test cases mới trong `tests/gps-geolocation.test.ts` kiểm thử đầy đủ Permission State, Timeout, Fallback High→Balanced, Denied/Blocked, Unavailable, Insecure Context, Invalid Coords, Stale Fix, Teleport Jump, Watcher Cleanup, AbortSignal/Timeout routing & geocoding, và `QR_OUTDATED_VERSION`; cùng 30 test hồi quy của các module cũ).
- `npx expo export --platform web --output-dir dist`: **PASS** (1018 modules, 0 lỗi).

### 4.2. Kiểm thử trực tiếp trên ứng dụng Localhost (`http://localhost:8086`, Chrome Desktop `862×770` & Mobile Viewport `390×844`)
- **Đăng nhập Bệnh nhân & `/client/branches`**: Bản đồ OSM và 3 chi nhánh hiển thị đầy đủ; bấm **"Xác định vị trí của tôi"** lấy được tọa độ thực (`15.97996, 108.25002`, `±153 m`), tự nhận diện **Vị trí gần đúng** (`> 100m`) và sắp xếp danh sách chi nhánh theo khoảng cách thực tế.
- **Dẫn đường ngoài trời `/client/navigate`**:
  - Nhập tọa độ xuất phát (`10.7725, 106.6980`) → tuyến OSRM thực tế tới Thủ Đức: **`13.52 km`, `~15 phút`, `20 bước`** tiếng Việt.
  - Đổi chi nhánh đích trực tiếp sang Quận 1 → tự động hủy request cũ và tính lại tuyến OSRM: **`0.61 km`, `~1 phút`, `6 bước`** tiếng Việt.
- **Chỉ đường nội viện `/client/indoor-nav`**:
  - Hiển thị rõ cảnh báo GPS trong nhà (`INDOOR_GPS_DISCLAIMER`).
  - Xác thực mã QR `Sảnh chính Tòa nhà A (Tầng 1)` thành công → tính đường đa tầng tới `P.201` (Tầng 2): **`41 m`, `~2 phút`, `Đổi 1 tầng`, `7 bước`**.
  - Chuyển đổi mượt giữa **2D** và **3D**; kiểm tra viewport mobile `390×844` không tràn ngang.
  - Xác nhận sau khi sửa lỗi lồng `<button>`: **0 lỗi console / 0 lỗi hydration**.

---

## 5. Hạn chế do phần cứng, nền tảng hoặc API bên ngoài

1. **Native GPS & Camera trên Expo Go / Development Build**: Hiện `package.json` chưa cài đặt `expo-location` và `expo-camera` (theo quy tắc R10 không tự ý cài thêm package khi chưa có xác nhận). Trên Native, adapter `location.ts` báo trung thực trạng thái khi chưa có module và cho phép chọn vị trí thủ công / chạm bản đồ; khi triển khai bản phát hành iOS/Android thực tế cần chạy `npx @expo/agent-cli install expo-location expo-camera`.
2. **Dịch vụ OSRM & Nominatim công cộng**: Không cung cấp dữ liệu kẹt xe thời gian thực (`isLiveTraffic: false`) và có giới hạn tốc độ (rate limit). Production cần cấu hình proxy backend qua `EXPO_PUBLIC_ROUTING_API_URL` và `EXPO_PUBLIC_GEOCODING_API_URL` (giữ API key hoàn toàn ở backend, không đưa secret vào `EXPO_PUBLIC_*`).
3. **Định vị tự động trong nhà (Bluetooth BLE Beacon / Wi-Fi RTT / UWB)**: Đã mở sẵn kiến trúc `INDOOR_HARDWARE_ADAPTERS`, hiện báo trung thực `isInfrastructureAvailable() === false` vì chưa có phần cứng lắp đặt tại bệnh viện.
4. **Cải tiến UX nhỏ đã ghi nhận**: Nút tab thứ 3 (`Chỉ dẫn`) trong thanh `Segmented` trên màn hình `/client/indoor-nav` có độ rộng chia đều hẹp trên viewport nhỏ (hiển thị rút gọn) — không ảnh hưởng chức năng chuyển chế độ.

---

## 6. Hướng dẫn cấp quyền định vị cho người dùng

- **Safari trên iPhone (iOS)**: *Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị (Bật) → Trang web Safari → chọn "Hỏi hoặc Khi dùng ứng dụng" → Bật "Vị trí chính xác"*.
- **Chrome trên Android**: Chạm biểu tượng ổ khóa/cài đặt cạnh thanh địa chỉ → *Quyền → Vị trí → Cho phép*, đồng thời bật *Vị trí (GPS)* trên thanh công cụ nhanh của điện thoại.
- **Firefox / Samsung Internet Android**: Chạm biểu tượng khóa trên thanh địa chỉ (hoặc *Menu → Cài đặt → Quyền trang web → Vị trí*) để gỡ chặn và chọn *Cho phép*.
- **Khi ở bên trong bệnh viện**: Không dựa vào GPS ngoài trời để xác định tầng/phòng — hãy mở **Tìm phòng & Chỉ đường nội viện**, quét mã QR gắn tại sảnh/hành lang/thang máy hoặc chọn *Tòa nhà → Tầng → Điểm công cộng*.

---

## 7. Các hạng mục còn cần xác minh trên thiết bị thật

*(Chưa được kiểm chứng trực tiếp do môi trường hiện tại không có điện thoại vật lý kết nối — không tuyên bố đã test trên thiết bị thật)*:

- [ ] **iPhone thật (Safari iOS & app native)**: Kiểm tra hộp thoại "Chỉ cho phép lần này", chuyển đổi công tắc "Vị trí chính xác / Gần đúng", khóa màn hình khi đang dẫn đường, và thu hồi quyền trong *Cài đặt iOS*.
- [ ] **Android thật (Chrome Android, Firefox Mobile, Samsung Internet & app native trên máy cấu hình thấp/trung bình/mới)**: Kiểm tra tắt GPS giữa chừng, chuyển đổi Wi-Fi ↔ 4G/5G thực tế, chế độ tiết kiệm pin (Battery Saver), và nút **Mở cài đặt thiết bị** (`Linking.openSettings()`).
- [ ] **Cài đặt `expo-location` & `expo-camera`** trong development build để kiểm thử GPS native nền tảng và quét mã QR trực tiếp bằng camera tại hiện trường.
