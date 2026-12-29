# ClinicCare (Medical Appointment): Tài Liệu Ứng Dụng Đặt Lịch Khám Bệnh Đa Nền Tảng

**ClinicCare** là ứng dụng đặt lịch khám bệnh đa nền tảng (**iOS · Android · Web**) từ một codebase duy nhất, được xây dựng với **React Native (Expo SDK 58)**, **TypeScript** và **expo-router** cho phần Frontend, kết hợp **Supabase** (PostgreSQL, Authentication, Storage, Edge Functions) cho phần Backend. Ứng dụng cung cấp đầy đủ tính năng cho **Bệnh nhân**, **Bác sĩ** và **Quản trị viên** để quản lý lịch hẹn, hồ sơ, thanh toán VietQR/SePay, dẫn đường GPS/nội viện và trợ lý AI.

---

## Tính năng chính

1. **Xác thực & Quản lý tài khoản**
   - Đăng ký, đăng nhập và phân quyền theo vai trò (`patient`, `doctor`, `admin`) bằng `Stack.Protected`.
   - Quên mật khẩu và đặt lại mật khẩu qua email (hỗ trợ mã OTP/token hoặc liên kết xác nhận).
   - Cập nhật thông tin cá nhân, ảnh đại diện và đổi mật khẩu.

2. **Cổng Bệnh nhân (`/client`)**
   - Xem danh sách chuyên khoa, bác sĩ, dịch vụ và chi nhánh phòng khám.
   - Đặt lịch khám theo quy trình 3 bước, đổi lịch và xem lịch sử lịch hẹn.
   - Theo dõi đơn thuốc, lịch uống thuốc và nhận thông báo nhắc thuốc cục bộ.
   - Thanh toán trực tuyến qua mã **VietQR** (tự động xác nhận giao dịch qua webhook/đồng bộ **SePay** khi cấu hình) hoặc thanh toán tại quầy.
   - Dẫn đường ngoài trời bằng GPS đến phòng khám gần nhất và **bản đồ nội viện 2D/3D** kèm hướng dẫn giọng nói và quét mã QR định vị.
   - **Trợ lý AI (Gemini)**: Tra cứu chuyên khoa, bác sĩ, giá khám và danh mục thuốc minh họa, kèm lưu/mở lại lịch sử hội thoại theo tài khoản.

3. **Cổng Bác sĩ (`/doctor`)**
   - Xem bảng điều khiển tổng quan, lịch hẹn trong ngày và lịch làm việc cá nhân.
   - Tạo khung giờ khám (slot generator), đổi lịch hẹn và xem hồ sơ bệnh nhân.
   - Quét mã QR check-in tiếp nhận bệnh nhân và theo dõi hàng chờ.
   - Chỉ định dịch vụ kỹ thuật (xét nghiệm, siêu âm, …) và xem báo cáo hoạt động.
   - Tra cứu bản đồ nội viện.

4. **Cổng Quản trị viên (`/admin`)**
   - Quản lý lịch hẹn, bác sĩ, bệnh nhân, tài khoản, chuyên khoa, dịch vụ và chi nhánh.
   - Quản lý khung giờ khám, ghi nhận lịch nghỉ của bác sĩ và đổi giờ khám.
   - Quản lý thu ngân, đối chiếu chuyển khoản, ghi nhận hoàn tiền và cấu hình tài khoản ngân hàng nhận tiền.
   - Check-in QR, xem báo cáo doanh thu/hoạt động và phân tích tỷ lệ vắng mặt (`no-show analytics`).
   - Trình biên tập **bản đồ nội viện 2D/3D**: tạo tòa nhà/tầng, vẽ phòng, nối lối đi, kiểm tra hợp lệ, xuất bản sơ đồ và tạo/tải ảnh mã QR định vị.

---

## Công nghệ sử dụng

### Thư viện Frontend (Mobile & Web)

- **Expo SDK 58** & **React Native 0.88.2** (React 19.3.0)
- **TypeScript** (~6.0.3)
- **Expo Router** (~58.1.2) — điều hướng dạng file-based routing cho iOS, Android và Web
- **@expo/ui** & **@expo/vector-icons**
- **React Native Reanimated** & **React Native Gesture Handler**
- **Expo Camera** — quét mã QR check-in và định vị nội viện
- **Expo Image**, **Expo Image Picker** & **Expo Image Manipulator** — hiển thị và xử lý ảnh đại diện
- **Expo Media Library** — lưu ảnh mã QR thanh toán/định vị
- **Expo Location** — định vị GPS và tìm phòng khám gần nhất
- **Expo Notifications** — thông báo nhắc lịch khám và nhắc uống thuốc
- **Expo Speech** — hướng dẫn chỉ đường bằng giọng nói
- **Expo SQLite** & **Expo Network** — lưu trữ ngoại tuyến và đồng bộ khi có mạng
- **Expo Clipboard**, **Expo File System**, **Expo Web Browser**, **Expo Linking**

### Dịch vụ & Backend

- **Supabase** (`@supabase/supabase-js`)
  - **PostgreSQL** & **Row Level Security (RLS)**
  - **Supabase Auth** (đăng ký, đăng nhập, xác nhận email, đặt lại mật khẩu)
  - **Supabase Storage** (lưu ảnh đại diện)
  - **Supabase Edge Functions** (chạy trên Deno):
    - `ai-assistant`: tích hợp **Google Gemini API** (structured output)
    - `sepay-webhook`: nhận thông báo biến động số dư từ **SePay**
    - `sepay-sync`: đồng bộ và tìm giao dịch bị lỡ từ **SePay**
- **OpenStreetMap (Nominatim)** & **OSRM** (tìm địa chỉ và chỉ đường ngoài trời)
- **VietQR** (tạo mã QR chuyển khoản ngân hàng)

---

## Hướng dẫn kiểm thử (Testing Instructions)

Để chạy thử ứng dụng trên thiết bị thật hoặc trình duyệt:

1. **Dành cho người dùng Android:**
   - Tải ứng dụng **Expo Go** (phiên bản hỗ trợ **SDK 58**) trên Google Play hoặc tại [expo.dev/go](https://expo.dev/go).
   - Chạy `npm start` trong terminal tại thư mục gốc dự án.
   - Mở **Expo Go** và quét mã QR hiển thị trên terminal để mở ứng dụng.

2. **Dành cho người dùng iOS:**
   - Tải ứng dụng **Expo Go** (phiên bản hỗ trợ **SDK 58**) trên App Store.
   - Chạy `npm start` trong terminal tại thư mục gốc dự án.
   - Dùng ứng dụng **Camera** của iPhone để quét mã QR hiển thị trên terminal và mở bằng Expo Go.

3. **Dành cho Web:**
   - Sau khi chạy `npm start`, nhấn phím `w` trong terminal để mở bản web tại `http://localhost:8081`.

4. **Tài khoản demo (chỉ dùng khi chưa nối Supabase):**
   Màn hình đăng nhập có nút điền nhanh cho từng vai trò:

   | Vai trò | Email | Mật khẩu | Cổng |
   |---------|-------|----------|------|
   | Bệnh nhân | `benhnhan@cliniccare.vn` | `cliniccare123` | `/client` |
   | Bác sĩ | `bacsi@cliniccare.vn` | `cliniccare123` | `/doctor` |
   | Quản trị | `admin@cliniccare.vn` | `cliniccare123` | `/admin` |

> **Lưu ý:** Khi chưa điền hai biến Supabase trong `.env.local`, ứng dụng tự động chạy bằng **dữ liệu mẫu trong bộ nhớ** (dữ liệu sẽ đặt lại mỗi khi tải lại app). Khi dùng Supabase hoặc gói miễn phí, lần gọi Edge Function đầu tiên có thể mất vài giây để khởi động.

---

## Cài đặt Backend (Supabase Setup)

### Biến môi trường

#### 1. Ứng dụng (`.env.local` ở thư mục gốc)
Sao chép từ `.env.example` sang `.env.local` và điền các biến cần thiết:

- `EXPO_PUBLIC_SUPABASE_URL` — Project URL của Supabase (để trống nếu chạy demo)
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Publishable key của Supabase (`sb_publishable_...`)
- `EXPO_PUBLIC_CLINIC_PHONE` — Số điện thoại cho nút “Gọi phòng khám” (mẫu: `1900 6868`)
- `EXPO_PUBLIC_ROUTING_API_URL` — Máy chủ OSRM riêng (để trống sẽ dùng OSRM công cộng)
- `EXPO_PUBLIC_GEOCODING_API_URL` — Máy chủ Nominatim riêng (để trống sẽ dùng OpenStreetMap công cộng)
- `EXPO_PUBLIC_API_URL` — Giữ nguyên giá trị mẫu (`http://localhost:3000`)

> **Quan trọng:** Tuyệt đối **không** đặt `service_role`, Secret key, mật khẩu database, khóa `GEMINI_API_KEY` hay khóa `SePay` vào `.env.local` hoặc bất kỳ biến `EXPO_PUBLIC_*` nào.

#### 2. Edge Functions (`supabase/functions/.env` hoặc Supabase Dashboard → Edge Functions → Secrets)
Dành cho tính năng **Trợ lý AI** (sao chép từ `supabase/functions/.env.example`):

- `GEMINI_API_KEY` — Khóa API lấy từ Google AI Studio
- `GEMINI_MODEL` — Tên model Gemini hỗ trợ structured output (mặc định: `gemini-3.6-flash`)

*(Các khóa của SePay được cấu hình riêng trong Supabase Secrets theo hướng dẫn tại [supabase/setup/SEPAY.md](supabase/setup/SEPAY.md).)*

### Lưu ý khi chạy cục bộ

- Điện thoại quét mã QR và máy tính chạy `npm start` phải dùng chung mạng Wi-Fi (và cho phép Node.js qua tường lửa Windows). Nếu không tải được ứng dụng, hãy chạy `npx expo start --tunnel`.
- Nếu sửa `.env.local`, cần dừng app và chạy lại bằng `npx expo start --clear` để nhận giá trị mới.
- Trên Supabase Dashboard → **Authentication → URL Configuration**, cấu hình **Site URL** và **Redirect URLs** gồm `medicalappointment://**`, `http://localhost:8081/**` (và domain web thực tế nếu có) để chức năng xác nhận email / quên mật khẩu hoạt động.
- Dịch vụ email mặc định của Supabase chỉ gửi được tối đa 2 email/giờ cho thành viên dự án. Cần cấu hình **SMTP riêng** khi sử dụng thực tế.

---

## Khởi chạy Frontend

1. Yêu cầu môi trường: **Node.js LTS** (22.13+, 24.3+ hoặc 26+) và **Git**.
2. Cài đặt thư viện:
   ```bash
   npm install
   ```
3. Tạo file biến môi trường:
   - Windows (PowerShell): `Copy-Item .env.example .env.local`
   - macOS / Linux: `cp .env.example .env.local`
4. Khởi chạy ứng dụng:
   ```bash
   npm start
   ```

---

## Khởi chạy / Triển khai Backend (Supabase)

1. Tạo một project mới trên [Supabase](https://supabase.com).
2. Mở **SQL Editor** và chạy lần lượt các file trong `supabase/setup/`:
   - `01_original_schema.sql` *(chỉ chạy với project mới, còn trống)*
   - `02_app_features.sql` *(bổ sung các bảng và hàm nghiệp vụ)*
   - `03_first_admin.sql` *(sửa email tài khoản đã đăng ký để cấp quyền admin đầu tiên)*
   - *(Tùy chọn - Trợ lý AI)* Chạy thêm `04_ai_assistant.sql`, `05_ai_conversation_history.sql` và `06_restore_ai_rpc_permissions.sql` (nếu cần khôi phục quyền RPC). Xem chi tiết tại [supabase/setup/AI_ASSISTANT.md](supabase/setup/AI_ASSISTANT.md).
3. *(Tùy chọn)* Triển khai Edge Functions bằng Supabase CLI:
   ```powershell
   npx supabase login
   npx supabase secrets set --env-file supabase/functions/.env --remote=<project-ref>
   npx supabase functions deploy ai-assistant --remote=<project-ref> --use-api
   ```
   *(Với SePay, xem thêm [supabase/setup/SEPAY.md](supabase/setup/SEPAY.md).)*

> **Quan trọng:** Không chạy các file cũ trong `supabase/migrations` (`20261225_001`, `20261225_002`, `20261226_003`) trên project mới vì file `02_app_features.sql` đã bao gồm đầy đủ.

---

## Tài liệu API, Edge Functions & Kiểm thử tự động

Dự án giao tiếp trực tiếp qua **Supabase Client / RPC** và các **Edge Functions** thay cho REST server Express truyền thống:

- `supabase/functions/ai-assistant/index.ts` — Xử lý hội thoại trợ lý AI Gemini, kiểm soát hạn mức (quota) và tra cứu catalog từ DB.
- `supabase/functions/sepay-webhook/index.ts` — Webhook nhận giao dịch chuyển khoản từ SePay.
- `supabase/functions/sepay-sync/index.ts` — Đồng bộ các giao dịch bị lỡ từ SePay.

### Các lệnh kiểm tra & tiện ích

| Lệnh | Mục đích |
|------|----------|
| `npm run typecheck` | Kiểm tra kiểu dữ liệu TypeScript (`tsc --noEmit`) |
| `npm run lint` | Kiểm tra ESLint và quy tắc chuyển đổi Web → React Native (`R1`–`R5`) |
| `npm test` | Chạy bộ kiểm thử nghiệp vụ trong thư mục `tests/` |
| `npm run sepay:ngrok` | Mở URL tạm để kiểm thử webhook SePay cục bộ |
| `npx expo export --platform ios --platform android --platform web` | Đóng gói thử cho cả 3 nền tảng |
| `npx expo install <tên-thư-viện>` | Cài thêm thư viện tương thích đúng SDK 58 |

---

## Hướng dẫn sử dụng (User Manual)

### 1. Backend
- Thiết lập database trên Supabase theo [supabase/setup/README.md](supabase/setup/README.md).
- Điền `EXPO_PUBLIC_SUPABASE_URL` và `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` vào `.env.local`.
- Đăng ký một tài khoản trong app, sau đó chạy `03_first_admin.sql` để cấp quyền **Quản trị viên**.
- Đăng nhập cổng `/admin` để tạo chuyên khoa, cấp quyền bác sĩ, tạo khung giờ, cấu hình tài khoản ngân hàng nhận tiền và xuất bản bản đồ nội viện.
- *(Tùy chọn)* Cấu hình SePay ([SEPAY.md](supabase/setup/SEPAY.md)) và Trợ lý AI Gemini ([AI_ASSISTANT.md](supabase/setup/AI_ASSISTANT.md)).

### 2. Frontend
- Chạy `npm start` và mở app trên Web (`w`), Android/iOS (Expo Go) hoặc máy ảo (`a` / `i`).
- Đăng nhập đúng vai trò để truy cập cổng tương ứng (`/client`, `/doctor`, `/admin`).
- Nếu chưa nối Supabase, dùng các **tài khoản demo** ở trên để trải nghiệm nhanh.

---

## Cấu trúc thư mục

```text
src/
  app/                 Màn hình / route (expo-router)
  features/<tên>/      Các module tính năng (model · hooks · ui)
  core/                Logic thuần TypeScript dùng chung (env, dữ liệu, domain rules, offline sync)
  shared/              Theme, session, đa nền tảng (*.web.ts / *.ts), UI primitives (Screen, ...)
supabase/
  setup/               File SQL khởi tạo và tài liệu hướng dẫn (DB, SePay, AI)
  functions/           Edge Functions (ai-assistant, sepay-webhook, sepay-sync)
  dev/                 Dữ liệu mẫu và script kiểm thử
tests/                 Các bài kiểm thử nghiệp vụ tự động
docs/                  Báo cáo kiểm tra và bộ quy tắc migration (MIGRATION_RULES.md)
```

---

## Xử lý lỗi thường gặp

| Hiện tượng | Cách xử lý |
|------------|------------|
| PowerShell báo `running scripts is disabled on this system` | Chạy `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, rồi mở lại terminal |
| `Project is incompatible with this version of Expo Go` | Cập nhật Expo Go đúng phiên bản **SDK 58** |
| Đã điền Supabase nhưng app vẫn hiện dữ liệu demo | Kiểm tra tên file `.env.local` ở thư mục gốc và chạy lại `npx expo start --clear` |
| `npm run typecheck` báo `Property 'hovered' does not exist` | Chạy `npm start` một lần để tạo `expo-env.d.ts`, rồi kiểm tra lại |
| Báo cổng `8081` đang được sử dụng | Đóng terminal đang chạy app khác trước khi chạy lại |
| Đăng ký xong không nhận được email | Cấu hình **SMTP riêng** trong Supabase Authentication |
