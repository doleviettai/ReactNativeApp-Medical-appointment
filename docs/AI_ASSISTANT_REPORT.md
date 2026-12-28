# Báo cáo tích hợp Gemini — 28/12/2026

Phần lưu lịch sử đã được nâng cấp sau báo cáo này. Hành vi và kết quả kiểm tra mới nhất xem [AI_CONVERSATION_HISTORY_REPORT.md](AI_CONVERSATION_HISTORY_REPORT.md).

## Migrated / changed files

- src/features/ai-assistant/model/types.ts, reply-parser.ts, assistant-service.ts — kiểu thẻ chuyên khoa/bác sĩ, kiểm tra dữ liệu trả về và gọi Edge Function bằng phiên Supabase. Model giữ thuần TypeScript (R5).
- src/features/ai-assistant/hooks/use-assistant.ts — hội thoại có ngữ cảnh gồm tên/hàm lượng/giá minh họa của thuốc ở lượt trước, đồng ý gửi dữ liệu, trạng thái chờ/lỗi/ngoại tuyến, gửi lại và hủy yêu cầu cũ.
- src/features/ai-assistant/ui/assistant-screen.tsx — mở đúng chuyên khoa và chọn sẵn bác sĩ khi đặt lịch (R6); dùng Screen, FlatList, StyleSheet và theme đang có (R8, R9, R12). Khởi tạo lại chat theo tài khoản để bỏ nội dung/yêu cầu của phiên cũ.
- src/app/client/(tabs)/index.tsx — cập nhật mô tả lối vào trợ lý. Kế thừa route src/app/client/ai-assistant.tsx và khai báo điều hướng trong src/app/client/_layout.tsx vốn đã có trong working tree trước khi bắt đầu.
- supabase/functions/ai-assistant/index.ts — Auth, role bệnh nhân, RLS, quota, danh mục 4 thuốc demo, bộ lọc code/HTML và câu hỏi thuốc cá nhân, gọi Gemini, kiểm tra JSON/ID và dựng câu trả lời từ dữ liệu phòng khám/danh mục đã biên tập. Không đọc hồ sơ bệnh nhân hay thực hiện đặt lịch.
- supabase/functions/.env.example, supabase/config.toml — mẫu secrets chỉ ở backend và cấu hình xác thực function (R7).
- supabase/setup/04_ai_assistant.sql — quota nguyên tử 6 yêu cầu/phút, 100/ngày UTC/tài khoản; bảng đếm được RLS bảo vệ, chỉ hàm có kiểm tra role mới sử dụng được.
- supabase/setup/AI_ASSISTANT.md, supabase/setup/README.md — hướng dẫn SQL, secrets, triển khai và kiểm tra thủ công.
- tests/ai-assistant.test.ts, package.json — 20 kiểm thử backend/validation trợ lý trong bộ kiểm thử hiện có.
- supabase/functions/.env — tạo file local từ mẫu khi chưa có, để người dùng điền GEMINI_API_KEY. File đã được git bỏ qua; không có khóa thật được ghi vào source hoặc app (R7).
- .gitignore — mục bỏ qua liên kết expo-sqlite skill do agents:setup tạo theo lựa chọn của người dùng. Expo skills được cài ở tài khoản máy; không thêm dependency cho ứng dụng.
- docs/AI_ASSISTANT_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Theo lựa chọn mới của người dùng, bổ sung Paracetamol 500 mg, Ibuprofen 200 mg, Cetirizine 10 mg và Omeprazole 20 mg. Mỗi thẻ có hoạt chất, thông tin khái quát, nguồn NHS và giá minh họa theo đơn vị vỉ 10 viên. Giá tương ứng 10.000/20.000/15.000/30.000 ₫ là số giả định cho demo, không khẳng định giá bán hoặc tồn kho. Hàm lượng sản phẩm không phải liều dùng.
- Nội dung thuốc được biên tập cố định từ các trang NHS tương ứng, kiểm tra ngày 28/12/2026, có liên kết trên thẻ. NHS chỉ là nguồn thông tin thuốc, không phải nguồn giá demo. Thuốc ngoài danh mục được báo thiếu dữ liệu, không thay thế thuốc hoặc tự bịa giá.
- Gemini phân loại ý định và chọn ID từ danh mục. Backend quyết định nội dung phản hồi, lấy tên/giá phòng khám từ database và thuốc từ danh mục demo; không hiển thị lời tư vấn hoặc URL tự do do model sinh. Giá do model tự thêm bị bỏ qua; ID thuốc không hợp lệ bị từ chối. Model mặc định gemini-helium, có thể đổi bằng GEMINI_MODEL ở server. Model mặc định dùng thinking minimal để phù hợp bài toán phân loại ngắn.
- Tra cứu thuốc là thông tin tham khảo. Câu hỏi chọn thuốc/liều dùng cho cá nhân được hướng tới bác sĩ/dược sĩ. Yêu cầu code/HTML và một số trường hợp ngoài phạm vi rõ ràng bị chặn bằng quy tắc trước khi gọi Gemini; các trường hợp ngoài phạm vi khác được model phân loại refusal và trả câu cố định. Không có đầu ra HTML/code tự do.
- Người dùng tự chọn giờ và xác nhận tại /client/booking. Không tạo, đổi, hủy lịch hẹn từ chat; giá và giờ trống được kiểm tra lại trong quy trình đặt lịch.
- Mỗi câu hỏi tối đa 1.200 ký tự; chỉ giữ tối đa 8 tin nhắn/2.000 ký tự mỗi tin làm ngữ cảnh gửi lượt tiếp. Không lưu nội dung chat vào database. Ngữ cảnh có tên chuyên khoa/bác sĩ và thẻ thuốc được hiển thị, giúp xử lý câu hỏi nối tiếp.
- Cần đồng ý gửi nội dung trước khi chat. Token chỉ đi tới Supabase; Gemini nhận nội dung chat, danh mục chuyên khoa/bác sĩ và tên/hoạt chất/hàm lượng thuốc demo, không nhận dữ liệu hồ sơ hoặc lịch hẹn được ứng dụng tự đọc. Dùng dữ liệu giả khi demo.
- Tra cứu giới hạn 100 chuyên khoa/200 bác sĩ để giới hạn đầu vào model, trả tối đa 4 thẻ mỗi loại; thông báo mở danh sách đầy đủ khi vượt giới hạn. Chi nhánh/dịch vụ hiển thị tối đa 10 dòng.
- Yêu cầu đang chờ bị hủy khi hỏi mới hoặc unmount; phản hồi cũ không được ghi vào chat mới. Đổi tài khoản remount toàn bộ chat, bao gồm lựa chọn đồng ý gửi dữ liệu. Đi tới danh sách bác sĩ rồi quay lại có thể giữ chat trong navigation stack.
- Giả định database đã dùng cấu trúc UUID/bigint của supabase/setup/01_original_schema.sql và các bảng bổ sung từ 02_app_features.sql. SQL mới cần chạy riêng; không tự thay đổi database đang dùng.
- Không có dependency/native module mới; Expo Go vẫn tương thích. Cùng mã nguồn được bundle cho iOS, Android, Web (R10, R11, R13).

## Verification (R14)

- npm run typecheck và npm run lint: đạt.
- npx @expo/agent-cli typecheck và npx @expo/agent-cli lint: đạt.
- npm test: 67/67 đạt, bao gồm 20 kiểm thử trợ lý. Kiểm tra thêm danh mục thuốc/đơn vị/giá demo, không nhận giá từ model, hội thoại nối tiếp, thuốc không có trong danh mục, nguồn không hợp lệ, code/HTML và liều dùng cá nhân.
- Kiểm tra TypeScript strict riêng cho Supabase Edge Function (vì tsconfig ứng dụng loại trừ supabase/functions): đạt.
- npx @expo/agent-cli export --platform ios --platform android --platform web --output-dir dist: đạt cả ba nền tảng ở lần tích hợp trước. Phần mở rộng thuốc chỉ cập nhật backend, validation, ngữ cảnh và nội dung trong các thành phần UI hiện có; chưa chạy lại export sau phần mở rộng này.
- Android smoke lần đầu hết thời gian bundle; chạy lại đã qua bundle, dừng tại bước app vì không có Android device bound/kết nối. Chưa xác minh runtime/native UI.
- Công cụ truy cập trình duyệt báo host unavailable. Thử Chrome qua native UI bị chặn vì cửa sổ minimized; chưa kiểm tra trực quan màn chat trên Web.
- Kiểm thử API dùng fetch/database/provider giả lập: kiểm tra xác thực, role, CORS, input/context giới hạn, quota, secrets thiếu, ID không hợp lệ, provider bị cắt JSON, lỗi mạng/HTTP, ngữ cảnh nối tiếp, dữ liệu database và validation phía ứng dụng. Chưa gọi Gemini thật hoặc chạy SQL quota trên PostgreSQL/Supabase thật.

## Remaining TODOs

- [ ] Chạy supabase/setup/04_ai_assistant.sql trong project Supabase.
- [ ] Thêm GEMINI_API_KEY và GEMINI_MODEL vào Edge Function Secrets, deploy function ai-assistant. Xem [hướng dẫn kích hoạt](../supabase/setup/AI_ASSISTANT.md).
- [ ] Kiểm chứng SQL quota trên database và kiểm thử Gemini bằng tài khoản bệnh nhân sau triển khai.
- [ ] Kiểm tra trực quan Web và thiết bị iOS/Android: nhiều lượt chat, chuyên khoa đúng, bác sĩ chọn sẵn, bàn phím, offline/gửi lại, hỏi mới khi đang chờ và đổi tài khoản.
- [ ] Nhờ người có chuyên môn y tế duyệt nội dung ranh giới y khoa trước khi phục vụ bệnh nhân thật.
