# Tự động xác nhận chuyển khoản với SePay

Sau khi cài xong, bệnh nhân chỉ cần quét mã QR và chuyển tiền. App tự ghi nhận khoản tiền và xác nhận lịch hẹn, không cần
quản trị viên đối chiếu sao kê.

Làm phần [thử bằng tiền giả](#thử-bằng-tiền-giả) trước, không cần tài khoản ngân hàng thật. Khi mọi thứ chạy đúng, làm tiếp phần
[chuyển sang tiền thật](#chuyển-sang-tiền-thật).

## Cần có trước

- Project Supabase đã cài theo [README.md](README.md), và quyền Owner hoặc Administrator của project đó.
- Node.js trên máy, và thư mục mã nguồn này.
- App đang chạy với Supabase (đã điền `.env.local`), một tài khoản quản trị viên và một tài khoản bệnh nhân.
- Tài khoản SePay, đăng ký tại [my.sepay.vn](https://my.sepay.vn).

> Khóa của SePay cho phép xác nhận thanh toán. Chỉ lưu khóa trong Supabase, không đưa vào `.env.local`, git hoặc tin nhắn.

## Thử bằng tiền giả

### 1. Cập nhật cơ sở dữ liệu

Trong Supabase, mở **SQL Editor**, dán toàn bộ `02_app_features.sql` rồi bấm **Run**. Dữ liệu đang có không bị mất.

### 2. Đưa hàm nhận thông báo lên Supabase

Mở terminal ở thư mục gốc của dự án. `<mã-project>` là phần đứng trước `.supabase.co` trong Project URL.

```bash
npx supabase login
npx supabase functions deploy sepay-webhook --use-api --remote=<mã-project>
```

Kiểm tra: mở `https://<mã-project>.supabase.co/functions/v1/sepay-webhook` trong trình duyệt. Kết quả đúng là:

```json
{"success":false,"error":"method_not_allowed"}
```

Nếu thấy nội dung khác, xem [Khi gặp lỗi](#khi-gặp-lỗi) trước khi làm tiếp.

### 3. Tạo tài khoản ngân hàng thử trên SePay

1. Trong my.sepay.vn, mở **Test mode** ở thanh bên. Dải màu vàng ở đầu trang cho biết bạn đang ở chế độ thử.
2. Mở **Tài khoản ngân hàng > Thêm tài khoản > Tạo thủ công**. Chọn ngân hàng **MB Bank**, nhập tên chủ tài khoản rồi lưu.
3. Ghi lại số tài khoản SePay cấp. Bạn cần số này ở bước 6.

### 4. Tạo webhook

Vẫn ở Test mode, mở **Tích hợp Webhook > Thêm webhook** và điền các mục sau. Tên mục trên SePay có thể khác đôi chút giữa chế độ thử và
chế độ thật.

| Mục | Chọn |
|-----|------|
| URL | `https://<mã-project>.supabase.co/functions/v1/sepay-webhook` |
| Loại giao dịch | Tiền vào |
| Tài khoản ngân hàng | Tài khoản vừa tạo ở bước 3 |
| Tự động gửi lại khi server trả lỗi | **Bật** |
| Bỏ qua giao dịch không có mã | **Tắt**. Khi bật, tiền chuyển sai nội dung sẽ không hiện trong app |
| Phương thức xác thực | HMAC-SHA256 |

Sao chép **Secret Key** ngay, vì SePay chỉ hiện đầy đủ một lần. Nếu SePay để bạn tự nhập khóa, hãy tạo một khóa ngẫu nhiên bằng
lệnh sau rồi dán vào:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Lưu khóa vào Supabase

Mở **Edge Functions > Secrets**, thêm một dòng rồi bấm **Save**:

- Key: `SEPAY_TEST_SECRET`
- Value: Secret Key ở bước 4

Kiểm tra: ở danh sách webhook của SePay, bấm **⋮ > Gửi thử**. Kết quả đúng là mã HTTP `200`.

### 6. Bật trong app

1. Đăng nhập bằng quản trị viên, mở **Quản lý > Tài khoản nhận tiền**. Nhập đúng ngân hàng và số tài khoản ở bước 3 rồi bấm
   **Lưu tài khoản**.
2. Trong SePay, mở **Test mode > Mô phỏng giao dịch**, chọn tài khoản thử, nhập một số tiền bất kỳ rồi bấm **Gửi giao dịch thử**.
3. Trong app, bấm **Kiểm tra lại** cho đến khi thấy "Nhận tín hiệu gần nhất lúc…", rồi bật công tắc **Tự động xác nhận (SePay)**.

Giao dịch vừa gửi hiện ở **Thu ngân > Chuyển khoản** với nhãn "Không có mã thanh toán". Bấm **Đã xử lý** để đóng.

### 7. Thử các trường hợp

Đăng nhập bằng bệnh nhân, đặt một lịch và chọn **Trả trước**. Giữ màn hình mã QR mở, rồi gửi giao dịch thử với nội dung và số tiền
ghi trên màn hình đó, ví dụ `CC000125` và `250.000 ₫`.

| Gửi giao dịch thử | Kết quả đúng |
|-------------------|--------------|
| Đúng nội dung, đúng số tiền | Trong khoảng 10 giây, bệnh nhân thấy "Phòng khám đã nhận tiền" và lịch được xác nhận |
| Đúng nội dung, sai số tiền (lịch khác) | Bệnh nhân thấy "Đang kiểm tra chuyển khoản". **Thu ngân** có thẻ "Sai số tiền" |
| Nội dung không có mã | **Thu ngân** có thẻ "Không có mã thanh toán" |
| Bấm **Phát lại** ở giao dịch đã gửi (tab **Lịch sử gửi**) | Không có gì thay đổi, tiền không bị tính hai lần |

## Chuyển sang tiền thật

> Khi `SEPAY_TEST_SECRET` còn trong Supabase, tiền giả vẫn xác nhận được lịch thật. Xóa khóa này trước khi nhận bệnh nhân.

1. Chọn ngân hàng. MB Bank, ACB, TPBank, VietinBank và Sacombank nhận thẳng vào tài khoản cá nhân. BIDV, OCB, MSB và KienlongBank cần tài khoản
   ảo do SePay tạo. Nên dùng tài khoản riêng cho phòng khám, vì mọi khoản tiền vào tài khoản này đều hiện ở **Thu ngân**.
2. Thoát Test mode, liên kết tài khoản ngân hàng thật với SePay.
3. Tạo webhook mới tại **Tích hợp > Webhooks > Thêm webhook**, điền như [bước 4](#4-tạo-webhook). Webhook của Test mode không dùng được cho tiền thật.
4. Trong Supabase, mở **Edge Functions > Secrets**: xóa `SEPAY_TEST_SECRET`, rồi thêm `SEPAY_WEBHOOK_SECRET` với Secret Key của webhook mới.
5. Trong app, đổi **Tài khoản nhận tiền** sang tài khoản thật. Nếu dùng tài khoản ảo, nhập số tài khoản ảo. App tự tắt **Tự động xác nhận** khi
   đổi tài khoản.
6. Đặt một lịch, quét mã QR và chuyển một khoản tiền thật. Khi app báo đã nhận tín hiệu, bật lại **Tự động xác nhận**.

Gói miễn phí của SePay giới hạn 50 giao dịch mỗi tháng. Xem các gói khác tại [sepay.vn/bang-gia.html](https://sepay.vn/bang-gia.html).

## Xử lý khoản tiền không khớp

Mở **Thu ngân > Chuyển khoản**. Mỗi thẻ ghi lý do, số tiền và nội dung chuyển khoản.

- **Ghi nhận cho khoản thu**: chọn bệnh nhân và khoản cần thu. App ghi đúng số tiền thực nhận. Phần thừa vào **Cần hoàn**, phần thiếu của
  phí khám thu tại quầy. Dịch vụ kỹ thuật phải trả đủ nên không ghi nhận được khoản thiếu.
- **Đã xử lý**: dùng khi tiền không phải của bệnh nhân, hoặc bạn đã chuyển trả. Cần ghi chú cách xử lý.

App không tự hoàn tiền. Bạn chuyển trả bằng ứng dụng ngân hàng, rồi ghi nhận ở **Thu ngân > Cần hoàn**.

## Khi gặp lỗi

Xem trạng thái từng lần gửi ở tab **Lịch sử gửi** của webhook trên SePay, và nhật ký ở **Edge Functions > sepay-webhook > Logs** trên Supabase.

| Biểu hiện | Cách xử lý |
|-----------|------------|
| Mã 401, có chữ `Missing authorization header` hoặc `Invalid JWT` | Supabase đang chặn lời gọi từ SePay. Chạy lại lệnh ở bước 2 và thêm `--no-verify-jwt` |
| Mã 401, có chữ `invalid_signature` | Khóa trong Supabase khác khóa của webhook, hoặc webhook chưa chọn HMAC-SHA256. Nhập lại khóa: chế độ thử dùng `SEPAY_TEST_SECRET`, tiền thật dùng `SEPAY_WEBHOOK_SECRET` |
| Mã 401 khi bấm **Phát lại** một giao dịch đã quá 24 giờ | App từ chối tin quá cũ. Đối chiếu sao kê rồi ghi nhận ở **Thu ngân** |
| Mã 404 | Hàm chưa được đưa lên, hoặc URL sai mã project. Làm lại bước 2 |
| Mã 500, có chữ `database_error` | Chưa chạy lại `02_app_features.sql`. Làm bước 1 rồi bấm **Phát lại** trên SePay |
| Mã 200 nhưng app không có giao dịch | Số tài khoản trong app khác tài khoản nhận tiền trên SePay. Sửa ở **Tài khoản nhận tiền** |
| Không có lần gửi nào trong **Lịch sử gửi** | Webhook chỉ nhận tiền ra, đang chọn tài khoản khác, hoặc đang bật "Bỏ qua giao dịch không có mã" |
| Tiền đến sau khi hết giờ giữ chỗ | App ghi đã nhận tiền và đưa khoản này vào **Cần hoàn** |
| SePay ngừng hoạt động | Tắt công tắc **Tự động xác nhận**. Bệnh nhân bấm "Tôi đã chuyển khoản" và bạn đối chiếu sao kê ở **Thu ngân** như trước |
