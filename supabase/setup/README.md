# Cài đặt cơ sở dữ liệu Supabase

App dùng nguyên cấu trúc của dự án gốc và chỉ bổ sung bảng, cột cho các chức năng mới.

| File | Nội dung | Khi nào chạy |
|------|----------|--------------|
| `01_original_schema.sql` | Cấu trúc dự án gốc, giữ nguyên | Chỉ với project Supabase **mới, còn trống** |
| `02_app_features.sql` | Chi nhánh, bác sĩ nghỉ, đơn thuốc, nhắc thuốc, tái khám, thông báo, chính sách vắng mặt, đổi giờ khám, tiếp nhận và hàng chờ, thanh toán và dịch vụ kỹ thuật, kho ảnh đại diện, bản đồ trong bệnh viện | Luôn chạy, sau `01`. Chạy lại mỗi khi file này thay đổi hoặc sau khi chạy lại `01` |
| `03_first_admin.sql` | Cấp quyền quản trị viên đầu tiên | Một lần, sau khi đăng ký tài khoản |

File `02` chạy lại nhiều lần được, dữ liệu đang có không bị mất.

Không chạy ba file trong `supabase/migrations` (`20261225_001`, `20261225_002`, `20261226_003`). Chúng dùng mã
kiểu `text`, không khớp với khóa `uuid`/`bigint` của cấu trúc gốc. File `02` đã có đủ các chức năng đó. Nếu project đã chạy file `20261225_001`, file `02` sẽ báo lỗi và
dừng, không thay đổi gì.

## Các bước

Trợ lý AI là phần tùy chọn: chạy thêm [04_ai_assistant.sql](04_ai_assistant.sql), cấu hình Gemini Secrets và deploy theo [AI_ASSISTANT.md](AI_ASSISTANT.md).

Để lưu/mở lại hội thoại AI, chạy thêm [05_ai_conversation_history.sql](05_ai_conversation_history.sql). Project hiện tại đã được áp dụng file này; không cần chạy lại hoặc deploy lại Gemini cho phần lịch sử.

Nếu AI/lưu lịch sử báo hết phiên dù vẫn đăng nhập, kiểm tra quyền EXECUTE của hai hàm app_consume_ai_quota và app_save_ai_exchange. File 02 phiên bản cũ thu hồi quyền mọi hàm app_* rồi chỉ cấp lại danh sách cũ, có thể làm hai hàm AI mất quyền. Chạy riêng [06_restore_ai_rpc_permissions.sql](06_restore_ai_rpc_permissions.sql) để sửa; không cần chạy lại bootstrap 01/02. Project hiện tại đã được sửa. File 02 trong source cũng đã thêm hai hàm AI vào danh sách cho phép để tránh lặp lại lỗi khi áp dụng lại thiết lập mới.

1. Trong Supabase, mở **SQL Editor**, dán nội dung từng file theo thứ tự trên rồi bấm **Run**.
   Nếu project đang có dữ liệu, hãy sao lưu trước (**Database > Backups**).
2. Mở **Project Settings > API Keys**, sao chép Project URL và **Publishable key** vào `.env.local`:

   ```
   EXPO_PUBLIC_SUPABASE_URL=https://<mã-project>.supabase.co
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

   Không đưa Secret key, `service_role` key hoặc mật khẩu database vào file này hay vào app.
3. Chạy lại `npx expo start --clear`. Khi hai biến trên để trống, app dùng dữ liệu mẫu trong bộ nhớ.
4. Đăng ký một tài khoản trong app, sửa email trong `03_first_admin.sql` rồi chạy file đó. Đăng xuất
   và đăng nhập lại để vào trang quản trị.
5. Trong trang quản trị: thêm chuyên khoa, cấp vai trò bác sĩ cho tài khoản đã đăng ký, rồi tạo khung giờ.
6. Để nhận thanh toán, vào **Quản lý** trong trang quản trị:
   - **Tài khoản nhận tiền**: chọn ngân hàng, nhập số tài khoản và tên chủ tài khoản. Khi để trống, bệnh nhân
     chỉ trả tiền tại quầy. Sau khi lưu, hãy quét thử mã QR bằng ứng dụng ngân hàng và kiểm tra tên người nhận.
   - **Bảng giá dịch vụ**: thêm siêu âm, xét nghiệm… Bác sĩ chỉ chỉ định được dịch vụ có trong bảng này.
   - **Thu ngân**: quản trị viên đối chiếu sao kê ngân hàng rồi xác nhận từng khoản chuyển khoản. Tiền hoàn được
     chuyển bên ngoài ứng dụng rồi ghi nhận tại đây.
   - Muốn app tự xác nhận khi tiền về, làm theo [SEPAY.md](SEPAY.md).

7. Để bệnh nhân tìm được phòng trong bệnh viện, mở **Quản lý > Bản đồ nội viện (2D/3D)**. Chi nhánh mới chưa có bản đồ:
   - Tạo tòa nhà và tầng (nhập đúng chiều dài, chiều rộng theo mét), rồi tạo bản nháp.
   - Vẽ phòng, đặt điểm và nối lối đi. Mỗi phòng cần một điểm ở cửa; phải có ít nhất một điểm loại "Lối vào chính".
   - Bấm **Kiểm tra hợp lệ**, sửa các lỗi được báo rồi bấm **Xuất bản sơ đồ**. Bệnh nhân chỉ thấy bản đã xuất bản.
   - Tạo mã QR cho sảnh, thang máy…, bấm **Lưu ảnh QR**, in và dán đúng chỗ. Mã vẫn dùng được khi xuất bản bản mới.

Nếu Supabase bật xác nhận email (**Authentication > Sign In / Providers > Email**), người dùng phải bấm
liên kết trong email trước khi đăng nhập. Liên kết mở màn đăng nhập của ứng dụng (cần **Redirect URLs** ở phần dưới); ai chưa
nhận được email có thể gửi lại ngay trong ứng dụng.

## Email và quên mật khẩu

1. Mở **Authentication > URL Configuration**:
   - **Site URL**: địa chỉ trang web thật của phòng khám. Mặc định là `http://localhost:3000`, nên liên kết xác nhận
     đăng ký sẽ mở ra trang lỗi nếu chưa đổi.
   - **Redirect URLs**: thêm `medicalappointment://**` (app đã cài trên điện thoại), `http://localhost:8081/**` (chạy
     thử trên web) và `https://<tên-miền-của-bạn>/**` khi có trang web. Thiếu bước này, liên kết trong email không mở
     được màn hình đăng nhập hoặc đặt mật khẩu mới.
2. Dịch vụ email có sẵn của Supabase chỉ gửi cho thành viên của project, tối đa 2 email mỗi giờ. Trước khi có người dùng
   thật, hãy bật **SMTP riêng** trong phần **Authentication > Emails**.
3. Sau khi có SMTP riêng, sửa mẫu email **Reset password** để có mã số. Người dùng nhập mã trong app, không cần mở liên kết
   trên đúng thiết bị đã yêu cầu:

   ```html
   <h2>Đặt lại mật khẩu ClinicCare</h2>
   <p>Mã của bạn: <strong>{{ .Token }}</strong></p>
   <p>Hoặc <a href="{{ .ConfirmationURL }}">bấm vào đây</a> trên chính thiết bị vừa yêu cầu.</p>
   <p>Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>
   ```

   Project gói Free tạo từ ngày 03/06/2026 không sửa được mẫu email khi còn dùng dịch vụ email có sẵn.

Expo Go không nhận liên kết `medicalappointment://`. Muốn thử liên kết trong email, hãy dùng bản web hoặc bản app đã build.

## Dữ liệu thử nghiệm

Các file SQL trong `supabase/dev` không phải bước cài đặt. Ba file đầu chỉ dùng cho project thử nghiệm:

- `reset_data.sql` xóa **toàn bộ** dữ liệu và tài khoản, chỉ giữ quản trị viên. Không hoàn tác được.
- `sample_data.sql` thêm bác sĩ, bệnh nhân, khung giờ và lịch hẹn mẫu. Đặt mật khẩu ở đầu file trước khi chạy và không
  lưu mật khẩu đó vào git.
- `sample_indoor_map.sql` thêm bản đồ bệnh viện mẫu cho chi nhánh `b1`, khớp với phòng của các bác sĩ mẫu. Chạy sau
  `sample_data.sql`.
- `test_payments.sql` kiểm tra luồng thu tiền rồi tự hoàn tác, chạy được trên mọi project. File luôn kết thúc bằng một thông báo lỗi màu đỏ;
  kết quả đúng là dòng `KẾT QUẢ: ĐẠT 30/30`.

## Bản sửa bác sĩ, bản đồ và QR (migration 011)

Database đã có migration 004–010: chạy [20261231_011_indoor_editor_doctor_atomic_and_qr_fix.sql](../migrations/20261231_011_indoor_editor_doctor_atomic_and_qr_fix.sql) trong SQL Editor bằng quyền quản trị. Không chạy lại bootstrap 01/02 trên database đang có dữ liệu chỉ để áp dụng bản sửa này.

Migration 011 giữ dữ liệu hiện có, thêm điểm neo vật lý cho node, thay các hàm lưu hồ sơ/phòng bác sĩ bằng giao dịch nguyên tử, lưu đối tượng bằng upsert, sửa cấp lại QR theo từng bản ghi và sửa xóa/thu hồi phiên bản. Nếu chưa áp dụng, ứng dụng hiển thị lỗi CSDL chưa cập nhật thay vì báo lưu thành công.

Sau khi Run thành công, tải lại ứng dụng và kiểm tra: đổi phòng rồi mở lại bác sĩ; thêm một đối tượng trên bản chính thức rồi lưu; cấp lại QR A và kiểm tra QR B giữ nguyên; quét ảnh QR mới từ tài khoản bệnh nhân. Kiểm thử SQL có thể chạy lại trên database kiểm thử riêng tại [indoor_doctor_editor_regression.sql](../tests/indoor_doctor_editor_regression.sql); fixture và trigger kiểm thử được rollback.
