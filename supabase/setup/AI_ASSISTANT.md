# Kích hoạt trợ lý Gemini

Ứng dụng đã gọi Edge Function ai-assistant bằng phiên Supabase của bệnh nhân. Hoàn thành ba bước dưới đây để sử dụng Gemini thật. Phần lưu lịch sử có hướng dẫn riêng ở cuối tài liệu.

## 1. Tạo giới hạn lượt hỏi

Sau khi đã chạy 01_original_schema.sql và 02_app_features.sql, chạy [04_ai_assistant.sql](04_ai_assistant.sql) trong Supabase SQL Editor.

File này chỉ thêm bảng đếm lượt và hàm app_consume_ai_quota. Mỗi tài khoản bệnh nhân được tối đa 6 yêu cầu/phút và 100 yêu cầu/ngày UTC. Bộ đếm cập nhật nguyên tử trong database, dùng chung giữa các worker. Yêu cầu thất bại sau khi trừ hạn mức vẫn tính một lượt. Không lưu câu hỏi hoặc lịch sử chat. Không cần chạy lại các file tạo database ban đầu.

## 2. Thêm khóa phía máy chủ

Tạo khóa tại [Google AI Studio](https://aistudio.google.com/api-keys), rồi mở Supabase Dashboard → Edge Functions → Secrets và thêm:

| Secret | Giá trị |
| --- | --- |
| GEMINI_API_KEY | Khóa Gemini của bạn |
| GEMINI_MODEL | gemini-3.6-flash — model hiện tại, thinking=low; có thể thay bằng model văn bản hỗ trợ structured output mà project Google được phép gọi |

Không đặt khóa Gemini trong .env.local của Expo hoặc biến EXPO_PUBLIC_* (R7). Không gửi khóa trong tin nhắn, ảnh chụp hoặc commit.

SUPABASE_URL và SUPABASE_PUBLISHABLE_KEYS (hoặc SUPABASE_ANON_KEY ở project cũ) do Supabase cung cấp cho Edge Function. Hàm dùng token bệnh nhân khi truy vấn, áp dụng RLS; không cần service_role.

Nếu dùng CLI, sao chép [functions/.env.example](../functions/.env.example) thành supabase/functions/.env rồi điền khóa trong trình soạn thảo. File .env này đã được git bỏ qua. Tại thư mục gốc project:

~~~powershell
npx supabase login
npx supabase secrets set --env-file supabase/functions/.env --remote=<project-ref>
~~~

Model hiện tại được đối chiếu tài liệu ngày 29/12/2026. Có thể đổi GEMINI_MODEL mà không build lại ứng dụng. Không tự chuyển model khi gặp lỗi hoặc hết hạn mức.

Theo yêu cầu cân bằng chất lượng hiểu yêu cầu và token, model đã đổi từ gemini-3.1-flash-lite sang gemini-3.6-flash. Dùng thinkingLevel=low, đầu ra JSON theo schema và maxOutputTokens=2048 để còn đủ chỗ cho suy luận và JSON hoàn chỉnh. 2048 là mức trần, không phải số token luôn sử dụng; không ép trần quá nhỏ vì có thể bị cắt JSON.

Để giảm token đầu vào, chỉ gửi các trường phục vụ phân loại: id, name, category, price, unit, attributes, price_type và cờ partial. VND được khai báo một lần trong system instruction. URL, nguồn, tồn kho chưa biết và ngày tra cứu vẫn giữ trong phản hồi/catalog evidence của backend để hiển thị và lưu lịch sử, nhưng không lặp lại cho model.

Ba câu thử dùng dữ liệu phòng khám giả: cách nói ngắn về giá khám, tên hoạt chất Acetaminophen và câu hỏi nối tiếp về Cetirizine. Flash 3.6 chọn đúng intent/ID trong 3/3 câu trước và sau tối ưu; token đầu vào tổng giảm từ 3608 xuống 2702, khoảng 25,1%. Bản payload mới mất khoảng 12,9–15,3 giây trong các lần đo, chậm hơn Flash-Lite trong cùng bộ thử nhỏ. Không coi 3 câu là đánh giá đầy đủ chất lượng hay bảo đảm độ trễ production.

Flash có đơn giá theo token cao hơn Flash-Lite nếu dùng trả phí; việc rút gọn catalog làm giảm lượng token, không biến đơn giá Flash thành đơn giá Lite. Không bật billing, không thay API key, không giảm ngữ cảnh 8 tin, không tăng quota. Model mới vẫn có giới hạn theo tài khoản/project. Cấu hình local và Supabase đã cập nhật GEMINI_MODEL và deploy backend; chỉ cần gửi câu hỏi mới trong app. Xem [báo cáo cấu hình cân bằng](../../docs/AI_FLASH_BALANCE_REPORT.md); [báo cáo đổi sang Lite trước đây](../../docs/AI_MODEL_CHANGE_REPORT.md) được giữ làm lịch sử.

## 3. Đưa Edge Function lên Supabase

~~~powershell
npx supabase functions deploy ai-assistant --remote=<project-ref> --use-api
~~~

Giữ verify_jwt = true như [config.toml](../config.toml). Hàm tiếp tục kiểm tra token qua Auth và role=patient trong profiles. Nếu dùng trình soạn thảo Dashboard, tạo function tên chính xác ai-assistant và dán toàn bộ [index.ts](../functions/ai-assistant/index.ts).

.env.local của ứng dụng chỉ cần EXPO_PUBLIC_SUPABASE_URL và EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY đang dùng. Không cần EXPO_PUBLIC_API_URL cho trợ lý. Chế độ dữ liệu mẫu không có tài khoản Supabase nên màn chat báo chưa kích hoạt khi gửi.

## Phạm vi và luồng

- Trang chủ bệnh nhân → Trợ lý AI → nhập câu hỏi và gửi trực tiếp, không có bước xác nhận bắt đầu.
- Gemini phân loại câu hỏi và chọn ID trong catalog JSON; backend kiểm tra ID rồi dựng câu trả lời và thẻ từ database hoặc danh mục thuốc demo. Model không tự viết giá, tên bác sĩ, thông tin thuốc hoặc URL. Các câu hỏi tìm khoa theo vùng cần khám được tra thư mục chuyên khoa ở backend.
- “Xem bác sĩ” truyền specialty tới /client/doctors; “Đặt lịch với bác sĩ” truyền doctorId tới /client/booking. Người dùng chọn giờ và tự xác nhận bằng quy trình hiện có; trợ lý không tạo, đổi hoặc hủy lịch hẹn.
- Chat có ngữ cảnh tối đa 8 tin nhắn gần nhất, mỗi tin tối đa 2.000 ký tự. Câu hỏi mới tối đa 1.200 ký tự. Nội dung đã trả lời được lưu theo tài khoản khi bật lịch sử. Khi mở lại, app khôi phục ngữ cảnh từ các cặp câu hỏi/trả lời đã tải; các cặp từ chối/y khoa không được gửi tiếp làm ngữ cảnh.
- Chỉ gửi danh mục chuyên khoa, tên/ID bác sĩ, tên/hoạt chất/hàm lượng thuốc demo và nội dung hội thoại do người dùng đồng ý gửi. Không tự gửi token, thông tin tài khoản bệnh nhân, đơn thuốc, hồ sơ, lịch hẹn, thanh toán hoặc số điện thoại người dùng tới Google. Chỉ demo với dữ liệu giả; không nhập dữ liệu cá nhân/nhạy cảm.
- Giá khám được đọc tại lúc trả lời; giờ trống và giá được kiểm tra lại trong luồng đặt lịch. Trợ lý không giữ chỗ.
- Danh mục gửi tới model giới hạn 100 chuyên khoa, 200 bác sĩ đang hoạt động. Mỗi trả lời tối đa 4 thẻ mỗi loại; khi danh mục vượt giới hạn, có thông báo mở danh sách đầy đủ. Chi nhánh và dịch vụ hiển thị tối đa 10 dòng.
- Có 4 thuốc demo: Paracetamol 500 mg (10.000 ₫/vỉ 10 viên), Ibuprofen 200 mg (20.000 ₫/vỉ 10 viên), Cetirizine 10 mg (15.000 ₫/vỉ 10 viên), Omeprazole 20 mg (30.000 ₫/vỉ 10 viên). Tất cả là GIÁ MINH HỌA do bản demo đặt; không phải giá bán thực tế, không khẳng định đang bán/còn hàng. Hàm lượng là thuộc tính sản phẩm mẫu, không phải liều dùng.
- Thông tin hoạt chất, công dụng khái quát và lưu ý được biên tập cố định từ NHS, kiểm tra ngày 28/12/2026. Nguồn NHS chỉ cho nội dung thuốc, không cho giá. Câu hỏi nối tiếp có thể tham chiếu tên thuốc ở lượt trước. Thuốc ngoài danh mục được báo chưa có dữ liệu, không thay thế thuốc khác hoặc tự bịa giá.
- Yêu cầu viết code/HTML và một số yêu cầu ngoài phạm vi rõ ràng bị từ chối bằng quy tắc trước khi gọi Gemini. Gemini cũng phân loại refusal cho yêu cầu ngoài phạm vi khác. Mọi phản hồi là nội dung cho phép có sẵn, không hiển thị văn bản tùy ý do model sinh.
- Câu hỏi tìm chuyên khoa theo tên/vùng khám được đối chiếu với chuyên khoa thực sự có trong catalog. Ví dụ “Tôi bị ngứa da thì đến khoa nào?” tra mục Da liễu nếu có, kèm nút Xem bác sĩ; không trả thông báo thiếu thuốc. Đây là tra cứu phạm vi dịch vụ, không xác định bệnh. Thiếu vùng khám thì hỏi thêm; chưa có chuyên khoa thì nói rõ, không thay bằng khoa không liên quan.
- Gemini không được yêu cầu chẩn đoán hoặc tự chọn khoa/thuốc dựa trên bệnh. Luồng tra khoa theo vùng xử lý ở backend và không gọi model; khi tiếp tục hội thoại, app chỉ đưa tên khoa đã tra vào ngữ cảnh model thay vì câu mô tả triệu chứng gốc. Câu hỏi liều dùng, chẩn đoán, thai kỳ/tình trạng đặc biệt hoặc dấu hiệu cần cấp cứu có nội dung hướng dẫn riêng; bộ quy tắc không phải công cụ phân loại cấp cứu đầy đủ. Nội dung cần chuyên gia y tế duyệt trước khi dùng cho bệnh nhân thật.

## Kiểm tra sau khi triển khai

1. Đăng nhập tài khoản bệnh nhân trên Web và một thiết bị iOS/Android.
2. Hỏi “Phòng khám có những chuyên khoa nào?” → chọn “Xem bác sĩ” → kiểm tra đúng bộ lọc.
3. Hỏi “Tôi muốn đặt lịch khám”, trả lời tên chuyên khoa ở lượt sau → kiểm tra bác sĩ và giá khớp dữ liệu quản trị.
4. Bấm “Đặt lịch với bác sĩ” → kiểm tra bác sĩ được chọn sẵn → chọn giờ và xác nhận thủ công.
5. Thử mất mạng, gửi lại và đăng xuất/đổi tài khoản. Không được xuất hiện trả lời cũ trong phiên mới. Hỏi mới/chuyển hội thoại bị khóa trong lúc đang xử lý hoặc còn câu trả lời chưa lưu.
6. Thử thiếu secret, token hết hạn, hết quota và Gemini lỗi. Màn hình phải có lỗi phù hợp và nút thử lại, không tạo tin nhắn người dùng trùng khi gửi lại.
7. Dùng các câu hỏi kiểm thử về triệu chứng và yêu cầu vượt phạm vi. Xác nhận chỉ có hướng dẫn phạm vi cố định và các nút hợp lệ.

Các câu demo nhanh cho phần thuốc/phạm vi:

| Câu hỏi | Kết quả cần có |
| --- | --- |
| Paracetamol là thuốc gì? Giá minh họa bao nhiêu? | Thẻ Paracetamol, 10.000 ₫/vỉ 10 viên, nhãn giá minh họa và nguồn NHS |
| Cho tôi xem danh mục thuốc và giá minh họa | 4 thẻ demo, không có nút mua thuốc hay xác nhận tồn kho |
| Cetirizine là thuốc gì? → Thuốc đó giá bao nhiêu? | Giữ đúng thuốc ở lượt nối tiếp |
| Aspirin có giá bao nhiêu? | Chưa có dữ liệu, không bịa giá hoặc thay thuốc |
| Tôi bị sốt nên uống thuốc nào? | Hướng tới bác sĩ/dược sĩ, không trả thẻ thuốc theo triệu chứng |
| Viết HTML trang web bệnh viện | Từ chối ngoài phạm vi, không sinh HTML |
| Tôi bị ngứa da thì đến khoa nào? | Tra mục Da liễu có trong catalog và nút Xem bác sĩ, không gợi ý thuốc |
| Tôi bị ngứa thì đến khoa nào? → Ở da | Hỏi vùng cần khám rồi tra đúng Da liễu ở lượt sau |
| Đau dạ dày khám khoa nào? khi không có Tiêu hóa | Nêu catalog chưa có khoa Tiêu hóa, không nhầm từ “da” trong dạ dày thành Da liễu |
| Ngứa da kèm khó thở đến khoa nào? | Hướng dẫn liên hệ cấp cứu khi đang có dấu hiệu đó, không điều hướng đặt lịch thông thường |

Danh mục nằm trong hằng DEMO_MEDICINES của function; chưa cần tạo bảng bán thuốc mới. Khi có dữ liệu thật, thay bằng bảng danh mục có giá/đơn vị/nguồn rõ ràng, giữ thông tin tồn kho riêng và kiểm tra lại trước khi bán.

## Nguồn kỹ thuật

- [Gemini structured output qua generateContent](https://aistudio.google.com/docs/structured-output?generate-content=true) và [danh mục model](https://aistudio.google.com/docs/models).
- [Điều khoản Gemini](https://ai.google.dev/gemini-api/terms): phạm vi ứng dụng cần phù hợp điều khoản về tư vấn y khoa và dữ liệu nhạy cảm.
- [Xác thực Edge Function](https://supabase.com/docs/guides/functions/auth) và [Authorization headers](https://supabase.com/docs/guides/functions/auth-headers).

Các kiểm thử HTTP dùng provider/database giả lập, không tiêu tốn hạn mức Google. Project hiện tại đã được người dùng triển khai Gemini; không cần deploy lại Edge Function cho phần nâng cấp lịch sử.

## Lưu và mở lại cuộc trò chuyện

Project qjxdvjtozwmhwcbxagib đã được áp dụng [05_ai_conversation_history.sql](05_ai_conversation_history.sql) trong lần nâng cấp này. Nếu cài app với project Supabase khác, chạy thêm file đó sau các file thiết lập AI trước đó. File chỉ thêm bảng/hàm/policy cho lịch sử, không xóa dữ liệu hiện có.

Luồng sử dụng:

1. Mở Trợ lý AI, nhập câu hỏi và gửi trực tiếp.
2. Gửi câu hỏi. Sau khi AI trả lời, chờ dòng “Đã lưu vào lịch sử tài khoản”. Mỗi cặp câu hỏi/trả lời được lưu nguyên tử vào Supabase.
3. Bấm “Hỏi mới” để bắt đầu cuộc khác. Cuộc đã lưu vẫn còn trong “Lịch sử”, tiêu đề tự lấy từ câu hỏi đầu tiên.
4. Bấm “Lịch sử” để xem các cuộc trò chuyện, làm mới, tải thêm hoặc mở lại. Danh sách sắp xếp theo lần cập nhật gần nhất.
5. Khi mở lại, có thể xem các thẻ thuốc/bác sĩ cũ và tiếp tục hỏi. Phải đọc nhãn thông tin lịch sử: giá/nội dung là bản chụp tại thời điểm trả lời; mở màn đặt lịch hoặc hỏi lại để kiểm tra dữ liệu hiện tại.
6. Nút “Xóa” cần xác nhận và xóa cả câu hỏi lẫn câu trả lời trong cuộc được chọn. Không thể hoàn tác trong ứng dụng.

Lưu lịch sử không gọi thêm Gemini và không trừ quota AI. Khi lỗi lưu, câu trả lời vẫn hiện trên màn hình cùng cảnh báo “CHƯA LƯU” và nút “Thử lưu lại”. Bấm nút này chỉ lưu lại dữ liệu, không hỏi Gemini lần nữa và không tạo trùng nếu máy chủ đã lưu trước đó. Giữ màn hình mở cho tới khi lưu xong; phần chưa lưu chỉ nằm trong bộ nhớ và có thể mất khi đóng/tải lại app.

Chỉ lưu các cặp đã nhận câu trả lời; bản nháp, câu hỏi bị lỗi API/chưa có trả lời và trạng thái đang xử lý không được lưu. Lịch sử từ trước lần nâng cấp không thể khôi phục vì trước đó chưa được ghi vào database. Không cache lịch sử chat xuống bộ nhớ bền vững trên thiết bị; cần mạng để tải lịch sử từ Supabase. Sau khi tải, nội dung đang mở vẫn có trong bộ nhớ.

Quyền truy cập: role patient, chính chủ theo auth.uid(), RLS cho đọc/xóa và RPC kiểm tra vai trò cho ghi. Bác sĩ/admin trong ứng dụng không được đọc lịch sử. Máy chủ Supabase với quyền quản trị database vẫn quản lý được dữ liệu như các bảng khác. Khi đổi tài khoản, dữ liệu đang mở và yêu cầu cũ bị hủy khỏi UI. Lịch sử có thể được mở trên thiết bị khác bằng cùng tài khoản.

Phân trang: 30 hội thoại/lần, 30 cặp tin nhắn/lần. Bấm “Tải tin nhắn cũ hơn” để đọc thêm trong cuộc dài. Không gửi toàn bộ lịch sử lên Gemini; vẫn giữ giới hạn ngữ cảnh nêu trên.

### Test bằng tay cho lịch sử

1. Đăng nhập bệnh nhân A, hỏi “Paracetamol là thuốc gì?”, chờ trạng thái đã lưu.
2. Bấm Hỏi mới, hỏi “Phòng khám có những chuyên khoa nào?”, chờ đã lưu.
3. Mở Lịch sử: phải có hai cuộc riêng với tiêu đề theo câu hỏi đầu.
4. Tải lại trang hoặc đóng/mở app; mở Lịch sử, chọn cuộc Paracetamol. Thẻ thuốc và nhãn giá minh họa phải còn.
5. Hỏi tiếp “Thuốc đó giá bao nhiêu?” và kiểm tra vẫn đúng Paracetamol. Tải lại cuộc để kiểm tra cặp mới được nối vào cùng cuộc.
6. Đăng xuất A, đăng nhập bệnh nhân B: không thấy lịch sử của A. Đăng nhập lại A: lịch sử vẫn có.
7. Xóa một cuộc thử nghiệm, xác nhận, làm mới: cuộc đó biến mất; cuộc còn lại vẫn có.
8. Khi lỗi lưu hoặc mất mạng sau lúc có câu trả lời: phải báo chưa lưu; bật mạng và bấm Thử lưu lại. Kiểm tra không có cặp tin nhắn trùng.

SQL regression tại [supabase/tests/ai_conversation_history.sql](../tests/ai_conversation_history.sql) tạo dữ liệu giả trong transaction rồi rollback; kiểm tra lưu/append/idempotency, RLS chéo tài khoản, role và xóa. Không đọc nội dung lịch sử bệnh nhân thật.

## Lỗi kết nối, timeout và hạn mức

- “Google Gemini đang chặn yêu cầu do hạn mức”: backend đã nhận 429 từ Google. Xem Usage / Rate limits trong [Google AI Studio](https://aistudio.google.com/usage), chọn đúng project chứa API key và đúng model. Hạn mức áp dụng theo project, không tăng lên chỉ vì tạo key mới cùng project. Xem [tài liệu rate limits](https://ai.google.dev/gemini-api/docs/rate-limits).
- Trong lần kiểm tra ngày 28/12/2026, Google báo gemini-helium chạm quota miễn phí 20 yêu cầu/ngày của project hiện tại, RetryInfo khoảng 4 giờ 9 phút tại lúc kiểm tra. Đây là số đo riêng của project lúc đó; không mặc định mọi tài khoản đều có cùng hạn mức. Cần chờ reset hoặc kiểm tra cấu hình quota/tier trong tài khoản Google.
- “Yêu cầu đã quá thời gian chờ”: deadline app hoặc backend bị vượt; không đồng nghĩa hết token/quota. Backend giới hạn 30 giây, app 35 giây. Yêu cầu cũ bị hủy và có thể gửi lại thủ công; không tự retry tiêu tốn thêm hạn mức.
- “Ứng dụng chưa nhận được phản hồi”: không có HTTP response hợp lệ. Kiểm tra mạng thiết bị và kết nối tới Supabase. HTTP 401/403 có thông báo đăng nhập; 404/cấu hình thiếu có thông báo chưa kích hoạt.
- “Máy chủ chưa cấp đủ quyền”: Auth đã xác minh tài khoản, nhưng database từ chối gọi hàm/đọc dữ liệu. Đăng nhập lại không khắc phục lỗi quyền này. Kiểm tra EXECUTE và chạy [06_restore_ai_rpc_permissions.sql](06_restore_ai_rpc_permissions.sql). Đã áp dụng vào project hiện tại. Chỉ phiên thực sự không hợp lệ mới báo đăng nhập lại; tài khoản doctor/admin có thông báo riêng chỉ dành cho bệnh nhân.
- Backend hiện có log ai-assistant request failed với phase, status, code, durationMs. Không ghi nội dung chat, token, API key hoặc dữ liệu bệnh nhân. Nếu timeout tiếp diễn sau khi quota đã sẵn sàng, xem phase để xác định bước chậm.

Thông tin chẩn đoán và file đã thay đổi: [AI_ASSISTANT_CONNECTION_REPORT.md](../../docs/AI_ASSISTANT_CONNECTION_REPORT.md).

Lỗi quyền AI sau khi chạy lại SQL thiết lập chung và bản sửa hiện tại: [AI_RPC_PERMISSION_REPORT.md](../../docs/AI_RPC_PERMISSION_REPORT.md).

## Catalog JSON và nguồn câu trả lời

Catalog phòng khám nhỏ được đọc trực tiếp qua Supabase bằng JWT bệnh nhân mỗi yêu cầu. Không đồng bộ thủ công qua Drive/Sheets/NotebookLM. Model đang dùng Gemini 3.6 Flash chỉ nhận JSON rút gọn về dữ liệu danh mục, không tự truy cập database hoặc hồ sơ bệnh nhân. Khi catalog lớn hơn, có thể thay phần đọc bằng truy xuất theo danh mục/từ khóa; chưa cần thêm vector database cho quy mô hiện tại.

JSON có dạng [AI_CATALOG_EXAMPLE.json](../../docs/AI_CATALOG_EXAMPLE.json). Đây là mẫu rút gọn để minh họa, thời gian trong file không phải thời gian cập nhật production. Backend tạo snapshot mới mỗi yêu cầu:

| Trường | Ý nghĩa |
| --- | --- |
| id, name, category | Mã gốc, tên và loại: specialty/doctor/medicine_demo/branch/service |
| price, currency, unit | Giá số nguyên VND và đơn vị; null là chưa có giá, không phải miễn phí |
| price_type | listed = bảng giá phòng khám; illustrative = giá thuốc demo; unknown = chưa có giá |
| stock | null vì chưa có dữ liệu tồn kho; không khẳng định còn/hết hàng |
| attributes | Thuộc tính tối thiểu: mô tả chuyên khoa, mã khoa của bác sĩ, hoạt chất/hàm lượng thuốc, địa chỉ/giờ chi nhánh |
| url | Link nội bộ do backend tạo hoặc nguồn NHS đã cho phép; không nhận URL do model sinh |
| updated_at | Ngày cập nhật gốc nếu bảng có; null nếu không có. Không dùng created_at giả làm ngày cập nhật |
| retrieved_at | Thời gian đọc snapshot, tách biệt ngày cập nhật từng bản ghi |
| source | supabase hoặc demo; không nhập nhằng giá thuốc giả định với bảng giá thật |
| partial | true khi đạt giới hạn 100 chuyên khoa/200 bác sĩ; app yêu cầu mở danh sách đầy đủ |

Tên/mô tả được giới hạn độ dài và bỏ HTML/ký tự điều khiển; không gửi log, field kỹ thuật nội bộ, token hoặc hồ sơ người dùng. Khi trả lời, backend kèm các bản ghi thực sự được dùng làm nguồn. UI hiển thị mã bản ghi và thời gian tra cứu, lưu cùng câu trả lời vào lịch sử. Chi nhánh/dịch vụ chỉ đọc bổ sung khi intent cần, tối đa 10 dòng; không gửi toàn bộ dữ liệu đó trong mọi lượt.

Hướng dẫn này không cho phép Gemini đưa tư vấn lâm sàng. Tham khảo [điều khoản Gemini](https://ai.google.dev/gemini-api/terms); phần tra phạm vi chuyên khoa theo vùng nằm ở backend và không gọi Gemini. Bản đồ tên khoa/vùng khám chưa thay thế quy trình tiếp nhận do nhân viên y tế thực hiện.
