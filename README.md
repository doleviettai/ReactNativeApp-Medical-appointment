# ReactNativeApp-Medical-appointment

Ứng dụng đặt lịch khám bệnh **đa nền tảng** (iOS · Android · Web) với một codebase duy nhất,
xây trên **Expo SDK 58 + TypeScript + expo-router**.

## Chạy dự án

```bash
npm install
cp .env.example .env.local   # để trống = chạy dữ liệu demo; điền Supabase = dữ liệu thật
npm start                    # a = Android, i = iOS, w = Web
```

| Lệnh | Mục đích |
|------|----------|
| `npm run typecheck` | Kiểm tra kiểu TypeScript |
| `npm test` | Test nghiệp vụ (vắng mặt, vị trí, bản đồ nội viện, GPS) |
| `npm run lint` | ESLint, chặn code kiểu web (HTML tag, `window`, `react-dom`, CSS, …) |
| `npx expo export --platform ios --platform android --platform web` | Đóng gói (bundle) thử cho cả 3 nền tảng |
| `npx expo install <pkg>` | Cài thư viện với phiên bản khớp SDK |

## Dữ liệu: Supabase hoặc demo

- **Supabase:** điền `EXPO_PUBLIC_SUPABASE_URL` và `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` trong `.env.local`, rồi chạy lại
  bằng `npx expo start --clear`. Cách tạo bảng, tài khoản quản trị và cài email: [supabase/setup/README.md](supabase/setup/README.md).
- **Demo:** để trống hai biến trên. Dữ liệu nằm trong bộ nhớ và trở về ban đầu mỗi khi tải lại app.
- Không đưa `.env.local`, Secret key hoặc mật khẩu database lên GitHub.

## Tài khoản demo (chỉ khi chưa nối Supabase)

| Vai trò | Email | Mật khẩu | Cổng |
|---------|-------|----------|------|
| Bệnh nhân | `benhnhan@cliniccare.vn` | `cliniccare123` | `/client` — giao diện chữ lớn, 4 tab, đặt lịch 3 bước |
| Bác sĩ | `bacsi@cliniccare.vn` | `cliniccare123` | `/doctor` — tổng quan, lịch hẹn, lịch làm việc, bệnh nhân, báo cáo |
| Quản trị | `admin@cliniccare.vn` | `cliniccare123` | `/admin` — tổng quan, lịch hẹn, bác sĩ, bệnh nhân, khung giờ, chuyên khoa, tài khoản, báo cáo |

Màn đăng nhập có nút điền nhanh cho từng vai trò.
Đặt `EXPO_PUBLIC_CLINIC_PHONE` trong `.env.local` để hiện nút “Gọi phòng khám” cho bệnh nhân.

## Cấu trúc

```
src/app/                 Màn hình / route (expo-router)
src/features/<tên>/      model (logic thuần TS) · hooks · ui
src/core/                Logic dùng chung, không phụ thuộc nền tảng (env, utils, api…)
src/shared/              Theme (kể cả cỡ chữ), session đăng nhập, UI primitives (Screen, ThemedText, …)
```

Feature mẫu: `src/features/appointments` (danh sách lịch hẹn + màn chi tiết, đang dùng dữ liệu giả).

## Quy tắc & hướng dẫn cho AI / lập trình viên

| File | Dùng cho |
|------|----------|
| [AGENTS.md](AGENTS.md) | Hướng dẫn chính cho mọi AI agent (Codex, Cursor, Claude, …) |
| [CLAUDE.md](CLAUDE.md) | Claude Code: import AGENTS.md + MIGRATION_RULES.md |
| [.cursorrules](.cursorrules) | Cursor |
| [docs/MIGRATION_RULES.md](docs/MIGRATION_RULES.md) | Bộ ràng buộc chi tiết (R1–R15), bảng chuyển đổi Web → React Native, mẫu báo cáo |
| [docs/SYSTEM_PROMPT.md](docs/SYSTEM_PROMPT.md) | System prompt để dán vào ChatGPT, Gemini, … |
| [eslint.config.js](eslint.config.js) | Các ràng buộc được kiểm tra tự động bằng ESLint |
