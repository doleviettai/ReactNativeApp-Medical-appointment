# ReactNativeApp-Medical-appointment

Ứng dụng đặt lịch khám bệnh **đa nền tảng** (iOS · Android · Web) với một codebase duy nhất,
xây trên **Expo SDK 58 + TypeScript + expo-router**.

- [Cài đặt lần đầu](#cài-đặt-lần-đầu)
- [Mở app trên web, điện thoại hoặc máy ảo](#mở-app-trên-web-điện-thoại-hoặc-máy-ảo)
- [Nối Supabase để dùng dữ liệu thật](#nối-supabase-để-dùng-dữ-liệu-thật)
- [Sau khi kéo code mới](#sau-khi-kéo-code-mới)
- [Lỗi thường gặp](#lỗi-thường-gặp)
- [Các lệnh khác](#các-lệnh-khác)

## Cài đặt lần đầu

### Cần cài trước

| Phần mềm | Khi nào cần | Ghi chú |
|----------|-------------|---------|
| [Node.js](https://nodejs.org) | Luôn cần | Chọn bản LTS. Phiên bản dùng được: 22 (từ 22.13), 24 (từ 24.3) hoặc 26 trở lên. npm có sẵn trong Node.js |
| [Git](https://git-scm.com/downloads) | Luôn cần | Để tải và cập nhật code |
| [Expo Go](https://expo.dev/go) | Chạy trên điện thoại thật | Cài từ App Store hoặc Google Play. Phải là bản hỗ trợ **SDK 58** |
| [Android Studio](https://developer.android.com/studio) | Chạy trên máy ảo Android | Khi cài, chọn kiểu **Standard** để có đủ Android SDK và máy ảo |
| Xcode (App Store) | Chạy trên máy ảo iPhone | Chỉ cài được trên macOS |

Nếu chỉ chạy trên web, bạn chỉ cần Node.js, Git và một trình duyệt.

Kiểm tra trong terminal:

```bash
node -v
git --version
```

### Tải code và chạy

1. Tải code và cài thư viện. `npm install` cài đủ mọi thư viện của dự án, không cần cài riêng thư viện nào.

   ```bash
   git clone https://github.com/doleviettai/ReactNativeApp-Medical-appointment.git
   cd ReactNativeApp-Medical-appointment
   npm install
   ```

2. Tạo file cấu hình `.env.local` từ file mẫu.

   Windows (PowerShell):

   ```powershell
   Copy-Item .env.example .env.local
   ```

   macOS, Linux hoặc Git Bash:

   ```bash
   cp .env.example .env.local
   ```

3. Chạy app, rồi bấm `w` trong terminal để mở bản web tại <http://localhost:8081>.

   ```bash
   npm start
   ```

Khi chưa điền thông tin Supabase, app chạy bằng dữ liệu demo. Đăng nhập bằng [tài khoản demo](#tài-khoản-demo) để xem thử.

## Mở app trên web, điện thoại hoặc máy ảo

Chạy `npm start`, rồi chọn một cách:

| Nơi chạy | Cách mở |
|----------|---------|
| Web | Bấm `w` trong terminal |
| Điện thoại Android | Mở Expo Go và quét mã QR trong terminal |
| iPhone | Quét mã QR bằng ứng dụng Camera |
| Máy ảo Android | Bật máy ảo trong Android Studio (**More Actions > Virtual Device Manager**), rồi bấm `a` |
| Máy ảo iPhone (macOS) | Bấm `i` |

Điện thoại và máy tính phải dùng chung một mạng Wi-Fi. Trên máy ảo, Expo tự cài Expo Go ở lần chạy đầu tiên.

Để dừng app, bấm `Ctrl + C` trong terminal.

## Nối Supabase để dùng dữ liệu thật

App có hai chế độ, tùy theo `.env.local`:

- **Demo:** để trống hai biến Supabase. Dữ liệu trở về ban đầu mỗi khi tải lại app.
- **Supabase:** điền cả hai biến. Dữ liệu được lưu thật và dùng chung cho mọi thiết bị.

### Dùng project Supabase có sẵn của nhóm

1. Xin người quản lý project hai giá trị **Project URL** và **Publishable key** (trong **Project Settings > API Keys**).
2. Điền vào `.env.local`:

   ```
   EXPO_PUBLIC_SUPABASE_URL=https://<mã-project>.supabase.co
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

3. Dừng app rồi chạy lại bằng lệnh sau để app nhận giá trị mới:

   ```bash
   npx expo start --clear
   ```

> **Không** điền Secret key, `service_role` key hoặc mật khẩu database vào `.env.local`: mọi biến `EXPO_PUBLIC_` đều nằm
> trong app và người dùng đọc được. Cũng không đưa `.env.local` lên GitHub.

### Tạo project Supabase mới

Làm theo [supabase/setup/README.md](supabase/setup/README.md). Tóm tắt thứ tự:

1. Trong **SQL Editor**, chạy `01_original_schema.sql` (chỉ với project còn trống), rồi `02_app_features.sql`.
   Không chạy các file trong `supabase/migrations`.
2. Điền `.env.local` như trên và chạy lại app.
3. Đăng ký một tài khoản trong app, sửa email trong `03_first_admin.sql` rồi chạy file đó để có quản trị viên đầu tiên.
4. Cài **Site URL**, **Redirect URLs** và **SMTP** để email xác nhận đăng ký và quên mật khẩu hoạt động.
5. Nếu muốn app tự xác nhận khi bệnh nhân chuyển khoản, nối SePay theo [supabase/setup/SEPAY.md](supabase/setup/SEPAY.md). Không bắt buộc.

### Các biến trong `.env.local`

| Biến | Bắt buộc | Ý nghĩa |
|------|----------|---------|
| `EXPO_PUBLIC_SUPABASE_URL` | Khi dùng Supabase | Địa chỉ project Supabase |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Khi dùng Supabase | Publishable key, bắt đầu bằng `sb_publishable_` |
| `EXPO_PUBLIC_CLINIC_PHONE` | Không | Số điện thoại của nút “Gọi phòng khám”. Để trống thì nút bị ẩn |
| `EXPO_PUBLIC_ROUTING_API_URL` | Không | Máy chủ tìm đường riêng. Để trống thì dùng OSRM công cộng |
| `EXPO_PUBLIC_GEOCODING_API_URL` | Không | Máy chủ tìm địa chỉ riêng. Để trống thì dùng OpenStreetMap công cộng |
| `EXPO_PUBLIC_API_URL` | Không | Giữ nguyên giá trị mẫu |

## Sau khi kéo code mới

```bash
git pull
npm install
npx expo start --clear
```

Nếu `supabase/setup/02_app_features.sql` có thay đổi, chạy lại file đó trong SQL Editor. File này chạy lại nhiều lần được,
dữ liệu đang có không bị mất.

## Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|------------|------------|
| PowerShell báo `running scripts is disabled on this system` khi chạy `npm` | Chạy `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, rồi mở lại terminal |
| `npm install` cảnh báo `EBADENGINE` | Node.js không đúng phiên bản. Cài bản LTS rồi chạy lại `npm install` |
| `Project is incompatible with this version of Expo Go` | Cập nhật Expo Go. Trên Android, có thể tải đúng bản SDK 58 tại [expo.dev/go](https://expo.dev/go) |
| Đã điền Supabase nhưng app vẫn hiện dữ liệu demo | Kiểm tra file tên đúng là `.env.local`, nằm ở thư mục gốc và có đủ hai biến. Sau đó chạy lại bằng `npx expo start --clear` |
| Điện thoại quét mã QR nhưng không tải được app | Kiểm tra điện thoại và máy tính chung Wi-Fi, cho phép Node.js qua tường lửa Windows. Nếu vẫn không được, chạy `npx expo start --tunnel` |
| Bấm `a` báo không tìm thấy Android SDK (`Failed to resolve the Android SDK path`) | Đặt biến môi trường `ANDROID_HOME` tới thư mục Android SDK. Trên Windows thường là `%LOCALAPPDATA%\Android\Sdk`. Mở lại terminal |
| `npm run typecheck` báo `Property 'hovered' does not exist` | Chạy `npm start` một lần để tạo `expo-env.d.ts`, rồi chạy lại |
| Báo cổng 8081 đang được dùng | Một cửa sổ khác đang chạy app. Đóng cửa sổ đó rồi chạy lại. Dùng cổng khác thì liên kết trong email không mở được app |
| Liên kết xác nhận trong email mở ra trang lỗi | Kiểm tra **Site URL** và **Redirect URLs** theo [phần Email và quên mật khẩu](supabase/setup/README.md#email-và-quên-mật-khẩu) |
| Đăng ký xong không nhận được email | Bật SMTP riêng trong Supabase. Email có sẵn chỉ gửi cho thành viên của project, tối đa 2 email mỗi giờ |
| Bấm liên kết trong email mà Expo Go không mở app | Expo Go không nhận liên kết này. Sau khi xác nhận, quay lại app và đăng nhập, hoặc thử bằng bản web |

## Tài khoản demo

Chỉ dùng được khi chưa nối Supabase. Màn đăng nhập có nút điền nhanh cho từng vai trò.

| Vai trò | Email | Mật khẩu | Cổng |
|---------|-------|----------|------|
| Bệnh nhân | `benhnhan@cliniccare.vn` | `cliniccare123` | `/client` — giao diện chữ lớn, 4 tab, đặt lịch 3 bước |
| Bác sĩ | `bacsi@cliniccare.vn` | `cliniccare123` | `/doctor` — tổng quan, lịch hẹn, lịch làm việc, bệnh nhân, báo cáo |
| Quản trị | `admin@cliniccare.vn` | `cliniccare123` | `/admin` — tổng quan, lịch hẹn, bác sĩ, bệnh nhân, khung giờ, chuyên khoa, tài khoản, báo cáo |

## Các lệnh khác

| Lệnh | Mục đích |
|------|----------|
| `npm run typecheck` | Kiểm tra kiểu TypeScript |
| `npm run lint` | ESLint, chặn code kiểu web (HTML tag, `window`, `react-dom`, CSS, …) |
| `npm test` | Test nghiệp vụ (vắng mặt, vị trí, bản đồ nội viện, GPS, mã VietQR, tiền về từ SePay) |
| `npm run sepay:ngrok` | Mở URL tạm để thử SePay trước khi đưa hàm lên Supabase. Xem [SEPAY.md](supabase/setup/SEPAY.md#thử-bằng-ngrok) |
| `npx expo export --platform ios --platform android --platform web` | Đóng gói (bundle) thử cho cả 3 nền tảng |
| `npx expo install <tên-thư-viện>` | Thêm thư viện với phiên bản khớp SDK. Không dùng `npm install <tên-thư-viện>` cho thư viện native |

Chạy `npm run typecheck`, `npm run lint` và `npm test` trước khi đẩy code. Lưu ý:

- Chạy `npm start` ít nhất một lần trước `npm run typecheck`, vì lệnh này tạo file `expo-env.d.ts` mà TypeScript cần.
- Chạy `npm test` trước 17:00. Sau giờ đó, một test (`excludes future appointments…`) báo `ACTION_NOT_ALLOWED` vì lịch hẹn mẫu trong
  ngày đã qua giờ khám.

## Cấu trúc

```
src/app/                 Màn hình / route (expo-router)
src/features/<tên>/      model (logic thuần TS) · hooks · ui
src/core/                Logic dùng chung, không phụ thuộc nền tảng (env, dữ liệu, quy tắc nghiệp vụ, …)
src/shared/              Theme (kể cả cỡ chữ), session đăng nhập, UI primitives (Screen, ThemedText, …)
supabase/setup/          SQL và hướng dẫn cài cơ sở dữ liệu
supabase/functions/      Hàm chạy trên Supabase (nhận tiền về và tìm giao dịch bị lỡ từ SePay)
supabase/dev/            Dữ liệu mẫu cho project thử nghiệm, và kiểm thử luồng tiền
tests/                   Test nghiệp vụ
```

Feature mẫu để tham khảo khi viết chức năng mới: `src/features/billing` (đủ `model`, `hooks` và `ui`).

## Quy tắc & hướng dẫn cho AI / lập trình viên

| File | Dùng cho |
|------|----------|
| [AGENTS.md](AGENTS.md) | Hướng dẫn chính cho mọi AI agent (Codex, Cursor, Claude, …) |
| [CLAUDE.md](CLAUDE.md) | Claude Code: import AGENTS.md + MIGRATION_RULES.md |
| [.cursorrules](.cursorrules) | Cursor |
| [docs/MIGRATION_RULES.md](docs/MIGRATION_RULES.md) | Bộ ràng buộc chi tiết (R1–R15), bảng chuyển đổi Web → React Native, mẫu báo cáo |
| [docs/SYSTEM_PROMPT.md](docs/SYSTEM_PROMPT.md) | System prompt để dán vào ChatGPT, Gemini, … |
| [eslint.config.js](eslint.config.js) | Các ràng buộc được kiểm tra tự động bằng ESLint |
