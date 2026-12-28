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

> Khóa của SePay cho phép xác nhận thanh toán và xem giao dịch ngân hàng. Chỉ lưu khóa trong Supabase, không đưa vào `.env.local`,
> git hoặc tin nhắn. Riêng khi thử bằng ngrok, khóa thử nằm trong `supabase/functions/.env` trên máy bạn, file này không lên git.

## Thử bằng tiền giả

### 1. Cập nhật cơ sở dữ liệu

Trong Supabase, mở **SQL Editor**, dán toàn bộ `02_app_features.sql` rồi bấm **Run**. Dữ liệu đang có không bị mất.

Kiểm tra: mở một tab mới, dán toàn bộ `supabase/dev/test_payments.sql` rồi bấm **Run**. File này thử các trường hợp thu tiền rồi tự hoàn
tác, nên luôn kết thúc bằng một thông báo lỗi màu đỏ. Kết quả đúng là dòng `KẾT QUẢ: ĐẠT 30/30`.

### 2. Đưa hai hàm lên Supabase

Muốn thử trước khi đưa hàm lên, làm theo [Thử bằng ngrok](#thử-bằng-ngrok) thay cho bước này.

Mở terminal ở thư mục gốc của dự án. `<mã-project>` là phần đứng trước `.supabase.co` trong Project URL.

```bash
npx supabase login
npx supabase functions deploy sepay-webhook sepay-sync --use-api --remote=<mã-project>
```

`sepay-webhook` nhận thông báo tiền về. `sepay-sync` tìm các giao dịch bị lỡ.

Kiểm tra: mở từng địa chỉ sau trong trình duyệt. Kết quả đúng là có chữ `method_not_allowed`.

- `https://<mã-project>.supabase.co/functions/v1/sepay-webhook`
- `https://<mã-project>.supabase.co/functions/v1/sepay-sync`

Nếu thấy nội dung khác, xem [Khi gặp lỗi](#khi-gặp-lỗi) trước khi làm tiếp.

### 3. Tạo tài khoản ngân hàng thử trên SePay

1. Trong my.sepay.vn, mở **Test mode** ở thanh bên. Dải màu vàng ở đầu trang cho biết bạn đang ở chế độ thử.
2. Mở **Tài khoản ngân hàng > Thêm tài khoản > Tạo thủ công**. Chọn ngân hàng **MB Bank**, nhập tên chủ tài khoản rồi lưu.
3. Ghi lại số tài khoản SePay cấp. Bạn cần số này ở bước 7.

### 4. Tạo webhook

Vẫn ở Test mode, mở **Tích hợp Webhook > Thêm webhook** và điền các mục sau. Tên mục trên SePay có thể khác đôi chút giữa chế độ thử và
chế độ thật.

| Mục | Chọn |
|-----|------|
| URL nhận webhook | `https://<mã-project>.supabase.co/functions/v1/sepay-webhook` |
| Loại giao dịch | Tiền vào |
| Định dạng dữ liệu | JSON |
| Tự động gửi lại khi server trả lỗi | **Bật** |
| Tài khoản ngân hàng | Tài khoản vừa tạo ở bước 3 |
| Chỉ gửi khi có mã thanh toán | **Tắt**. Khi bật, tiền chuyển sai nội dung sẽ không hiện trong app |
| Bảo mật | HMAC-SHA256 |

Sao chép **Secret Key** ngay, vì SePay chỉ hiện đầy đủ một lần. Nếu SePay để bạn tự nhập khóa, hãy tạo một khóa ngẫu nhiên bằng
lệnh sau rồi dán vào:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Tạo khóa API

App dùng khóa này để hỏi SePay các giao dịch bị lỡ. Vẫn ở Test mode, mở **Cấu hình Công ty > API Access**, bấm **Thêm API**, đặt tên, chọn
trạng thái **Hoạt động** rồi bấm **Thêm**. Sao chép khóa ngay, vì SePay chỉ hiện đầy đủ một lần.

### 6. Lưu hai khóa vào Supabase

Mở **Edge Functions > Secrets**, thêm hai dòng rồi bấm **Save**:

| Key | Value |
|-----|-------|
| `SEPAY_TEST_SECRET` | Secret Key ở bước 4 |
| `SEPAY_TEST_API_TOKEN` | Khóa API ở bước 5 |

Kiểm tra: ở danh sách webhook của SePay, bấm **⋮ > Gửi thử**. Kết quả đúng là mã HTTP `200`.

### 7. Bật trong app

1. Đăng nhập bằng quản trị viên, mở **Quản lý > Tài khoản nhận tiền**. Nhập đúng ngân hàng và số tài khoản ở bước 3 rồi bấm
   **Lưu tài khoản**.
2. Trong SePay, mở **Test mode > Mô phỏng giao dịch**, chọn tài khoản thử, nhập một số tiền bất kỳ rồi bấm **Gửi giao dịch thử**.
3. Trong app, bấm **Kiểm tra lại** cho đến khi thấy "Nhận tín hiệu gần nhất lúc…", rồi bật công tắc **Tự động xác nhận (SePay)**. App hiện thêm
   cảnh báo "Đang dùng tiền giả của SePay" trong suốt thời gian thử.

Giao dịch vừa gửi hiện ở **Thu ngân > Chuyển khoản** với nhãn "Không có mã thanh toán". Bấm **Đã xử lý** để đóng.

### 8. Thử các trường hợp

Đăng nhập bằng bệnh nhân, đặt một lịch và chọn **Trả trước**. Giữ màn hình mã QR mở, rồi gửi giao dịch thử với nội dung và số tiền
ghi trên màn hình đó, ví dụ `CC000125` và `250.000 ₫`.

| Gửi giao dịch thử | Kết quả đúng |
|-------------------|--------------|
| Đúng nội dung, đúng số tiền | Trong khoảng 10 giây, bệnh nhân thấy "Phòng khám đã nhận tiền" và lịch được xác nhận |
| Đúng nội dung, sai số tiền (lịch khác) | Bệnh nhân thấy "Đang kiểm tra chuyển khoản". **Thu ngân** có thẻ "Sai số tiền" |
| Nội dung không có mã | **Thu ngân** có thẻ "Không có mã thanh toán" |
| Bấm **Phát lại** ở giao dịch đã gửi (tab **Lịch sử gửi**) | Không có gì thay đổi, tiền không bị tính hai lần |

### 9. Thử tìm giao dịch bị lỡ

1. Trong Supabase, sửa giá trị `SEPAY_TEST_SECRET` thành `sai` rồi lưu.
2. Đặt một lịch, chọn **Trả trước**, rồi gửi giao dịch thử đúng nội dung và số tiền. SePay báo gửi lỗi `401`, lịch vẫn chờ thanh toán.
3. Trong vòng 15 phút, đăng nhập bằng quản trị viên, mở **Thu ngân > Chuyển khoản** và bấm **Tìm giao dịch bị lỡ**. Kết quả đúng là "Đã thêm 1
   giao dịch", và lịch được xác nhận.
4. Sửa `SEPAY_TEST_SECRET` về Secret Key ở bước 4.
5. Trên SePay, bấm **Phát lại** ở giao dịch vừa rồi. Kết quả đúng là mã `200`, và **Thu ngân > Chuyển khoản** không có thẻ mới.

> Nếu ở mục 5 xuất hiện thẻ "Khoản này đã trả trước đó", đừng chuyển sang tiền thật. App chưa nhận ra hai lần báo là cùng một giao dịch: hãy
> gửi mã tham chiếu và thời gian của giao dịch đó cho người phát triển.

## Thử bằng ngrok

ngrok cho máy bạn một URL tạm để SePay gọi tới, khi hàm chưa có trên Supabase. Tiền thử vẫn ghi vào project Supabase mà app đang dùng.

- Chỉ dùng với tiền giả. Máy tắt hoặc mất mạng thì không nhận được thông báo.
- Chưa thử được nút **Tìm giao dịch bị lỡ** (bước 9). Nút này cần hàm trên Supabase.
- Cần Node.js 22.18 trở lên và tài khoản ngrok miễn phí.

### Lấy URL tạm

1. Cài ngrok. Trên Windows, chạy lệnh sau rồi mở lại terminal. Máy khác tải tại [ngrok.com/download](https://ngrok.com/download).

   ```bash
   winget install ngrok -s msstore
   ```

2. Đăng ký tại [dashboard.ngrok.com](https://dashboard.ngrok.com/signup), sao chép authtoken ở mục **Your Authtoken** rồi chạy:

   ```bash
   ngrok config add-authtoken <authtoken>
   ```

3. Tạo file `supabase/functions/.env` (nếu chưa có) với hai dòng sau. Lấy khóa ở **Project Settings > API Keys > Secret keys** của Supabase. Khóa này
   đọc và sửa được toàn bộ dữ liệu, không gửi cho ai. Dòng thứ hai để trống, bạn điền ở phần dưới.

   ```bash
   SUPABASE_SECRET_KEY=sb_secret_...
   SEPAY_TEST_SECRET=
   ```

4. Ở thư mục gốc của dự án, chạy lệnh sau và giữ cửa sổ mở:

   ```bash
   npm run sepay:ngrok
   ```

Kết quả đúng là một URL có dạng `https://<tên>.ngrok-free.app/functions/v1/sepay-webhook`.

> Mỗi lần chạy lại lệnh, `<tên>` có thể đổi. Khi đó, sửa **URL nhận webhook** của webhook trên SePay theo URL vừa in ra.

### Thử với SePay

1. Làm [bước 1](#1-cập-nhật-cơ-sở-dữ-liệu) và [bước 3](#3-tạo-tài-khoản-ngân-hàng-thử-trên-sepay).
2. Làm [bước 4](#4-tạo-webhook), dán URL vừa nhận vào mục **URL nhận webhook**.
3. Dán Secret Key vào dòng `SEPAY_TEST_SECRET` trong `supabase/functions/.env` rồi lưu. Không cần chạy lại lệnh.
4. Ở danh sách webhook của SePay, bấm **⋮ > Gửi thử**. Kết quả đúng là mã HTTP `200`, và cửa sổ lệnh hiện `→ 200`.
5. Làm [bước 7](#7-bật-trong-app) và [bước 8](#8-thử-các-trường-hợp).

### Đổi sang URL thật

1. Làm [bước 2](#2-đưa-hai-hàm-lên-supabase), [bước 5](#5-tạo-khóa-api) và [bước 6](#6-lưu-hai-khóa-vào-supabase). Dùng lại Secret Key đang có.
2. Trên SePay, sửa **URL nhận webhook** của webhook thử thành `https://<mã-project>.supabase.co/functions/v1/sepay-webhook`.
3. Bấm **⋮ > Gửi thử**. Kết quả đúng là mã HTTP `200`.
4. Đóng cửa sổ `npm run sepay:ngrok` và xóa file `supabase/functions/.env`.
5. Làm [bước 9](#9-thử-tìm-giao-dịch-bị-lỡ), rồi mới chuyển sang tiền thật.

## Chuyển sang tiền thật

> Khi `SEPAY_TEST_SECRET` hoặc `SEPAY_TEST_API_TOKEN` còn trong Supabase, tiền giả vẫn xác nhận được lịch thật. Xóa cả hai trước khi nhận
> bệnh nhân.

1. Chọn ngân hàng. MB Bank, ACB, TPBank, VietinBank và Sacombank nhận thẳng vào tài khoản cá nhân. BIDV, OCB, MSB và KienlongBank cần tài khoản
   ảo do SePay tạo. Nên dùng tài khoản riêng cho phòng khám, vì mọi khoản tiền vào tài khoản này đều hiện ở **Thu ngân**.
2. Thoát Test mode, liên kết tài khoản ngân hàng thật với SePay.
3. Tạo webhook mới tại **Tích hợp > Webhooks > Thêm webhook**, điền như [bước 4](#4-tạo-webhook), rồi tạo khóa API mới như
   [bước 5](#5-tạo-khóa-api). Webhook và khóa của Test mode không dùng được cho tiền thật.
4. Trong Supabase, mở **Edge Functions > Secrets**: xóa `SEPAY_TEST_SECRET` và `SEPAY_TEST_API_TOKEN`, rồi thêm `SEPAY_WEBHOOK_SECRET` với Secret
   Key của webhook mới và `SEPAY_API_TOKEN` với khóa API mới.
5. Trong app, đổi **Tài khoản nhận tiền** sang tài khoản thật. Nếu dùng tài khoản ảo, nhập số tài khoản ảo. App tự tắt **Tự động xác nhận** khi
   đổi tài khoản.
6. Đặt một lịch, quét mã QR và chuyển một khoản tiền thật. Khi app báo đã nhận tín hiệu và không còn cảnh báo tiền giả, bật lại **Tự động
   xác nhận**.

Gói miễn phí của SePay gồm 50 giao dịch mỗi tháng. Vượt số này, app vẫn chạy và SePay tính thêm phí. Xem các gói tại [sepay.vn/bang-gia.html](https://sepay.vn/bang-gia.html).

## Xử lý khoản tiền không khớp

Mở **Thu ngân > Chuyển khoản**. Mỗi thẻ ghi lý do, số tiền và nội dung chuyển khoản.

- **Ghi nhận cho khoản thu**: chọn bệnh nhân và khoản cần thu. App ghi đúng số tiền thực nhận. Phần thừa vào **Cần hoàn**, phần thiếu của
  phí khám thu tại quầy. Dịch vụ kỹ thuật phải trả đủ nên không ghi nhận được khoản thiếu.
- **Đã xử lý**: dùng khi tiền không phải của bệnh nhân, hoặc bạn đã chuyển trả. Cần ghi chú cách xử lý.

App không tự hoàn tiền. Bạn chuyển trả bằng ứng dụng ngân hàng, rồi ghi nhận ở **Thu ngân > Cần hoàn**.

## Tìm giao dịch SePay không báo được

Khi Supabase ngừng hoạt động, SePay gửi lại trong khoảng 33 phút rồi bỏ. Tiền đã vào ngân hàng nhưng app không biết. Để ghi bù, mở
**Thu ngân > Chuyển khoản** và bấm **Tìm giao dịch bị lỡ**. Nên bấm sau mỗi lần Supabase gặp sự cố, hoặc khi bệnh nhân nói đã chuyển mà app
không thấy.

- App tìm trong 7 ngày gần nhất, nhưng không tìm trước lúc nối SePay với tài khoản này. Khoản cũ hơn cần đối chiếu sao kê.
- Khoản đúng mã và đúng số tiền được tự ghi nhận. Các khoản khác hiện thành thẻ để bạn xử lý.
- Lịch đã bị hủy vì hết giờ giữ chỗ không được mở lại. Khoản tiền đó chuyển sang **Cần hoàn**.
- Mỗi phút chỉ tìm được một lần. App không tự tìm định kỳ.

## Khi gặp lỗi

Xem trạng thái từng lần gửi ở tab **Lịch sử gửi** của webhook trên SePay, và nhật ký ở **Edge Functions > sepay-webhook > Logs** trên Supabase.

| Biểu hiện | Cách xử lý |
|-----------|------------|
| Mã 401, có chữ `Missing authorization header` hoặc `Invalid JWT` | Supabase đang chặn lời gọi từ SePay. Chạy lại lệnh ở bước 2 và thêm `--no-verify-jwt` |
| Mã 401, có chữ `invalid_signature` | Khóa trong Supabase khác khóa của webhook, hoặc webhook chưa chọn HMAC-SHA256. Nhập lại khóa: chế độ thử dùng `SEPAY_TEST_SECRET`, tiền thật dùng `SEPAY_WEBHOOK_SECRET` |
| Mã 401 khi bấm **Phát lại** một giao dịch đã quá 24 giờ | App từ chối tin quá cũ. Đối chiếu sao kê rồi ghi nhận ở **Thu ngân** |
| Mã 404 | Hàm chưa được đưa lên, hoặc URL sai mã project. Làm lại bước 2 |
| Mã 404, có chữ `ERR_NGROK_3200` | Cửa sổ `npm run sepay:ngrok` đã đóng, hoặc URL đã đổi sau khi chạy lại. Chạy lệnh, sửa URL trong webhook cho khớp rồi bấm **Phát lại** trên SePay |
| Mã 500, có chữ `database_error` | Chưa chạy lại `02_app_features.sql`. Làm bước 1 rồi bấm **Phát lại** trên SePay |
| Mã 200 nhưng app không có giao dịch, hoặc app vẫn báo "Chưa nhận được tín hiệu từ SePay" | Số tài khoản trong app khác tài khoản nhận tiền trên SePay. Sửa ở **Tài khoản nhận tiền** |
| Không có lần gửi nào trong **Lịch sử gửi** | Webhook chỉ nhận tiền ra, đang chọn tài khoản khác, hoặc đang bật "Chỉ gửi khi có mã thanh toán" |
| App báo "Chưa tra cứu được SePay" | Kiểm tra lần lượt: đã thêm khóa API (`SEPAY_TEST_API_TOKEN` hoặc `SEPAY_API_TOKEN`), khóa chép đủ và đang bật trên SePay, đã đưa hàm `sepay-sync` lên, đã chạy lại `02_app_features.sql`. Nếu vừa đổi tài khoản nhận tiền, app cần nhận một tín hiệu từ SePay trước |
| App báo "Không lấy được giao dịch từ SePay" | Mất mạng, hoặc SePay hay Supabase đang gián đoạn. Thử lại sau vài phút. Nếu vẫn lỗi trên bản web, kiểm tra hàm `sepay-sync` như ở bước 2 |
| App báo "Có … giao dịch không đọc được" hoặc "Chưa xem hết giao dịch" | Đối chiếu sao kê 7 ngày gần nhất, rồi ghi nhận khoản còn thiếu ở **Thu ngân** |
| Tiền đến sau khi hết giờ giữ chỗ | App ghi đã nhận tiền và đưa khoản này vào **Cần hoàn** |
| SePay ngừng hoạt động | Tắt công tắc **Tự động xác nhận**. Bệnh nhân bấm "Tôi đã chuyển khoản" và bạn đối chiếu sao kê ở **Thu ngân** như trước |
