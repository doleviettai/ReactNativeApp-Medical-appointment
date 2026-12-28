# Sửa tra chuyên khoa và catalog JSON cho trợ lý — 28/12/2026

## Migrated / changed files

- supabase/functions/ai-assistant/index.ts — bỏ cách chặn chung mọi “tôi bị…” cho câu hỏi tìm khoa; thêm tra thư mục theo tên/vùng khám, hỏi thêm khi thiếu, không thay khoa không có. Giữ ranh giới thuốc/liều dùng/chẩn đoán và câu trả lời riêng cho tình huống khẩn cấp. Chuẩn hóa snapshot JSON, giữ ID/giá/nguồn/link của app và bằng chứng theo từng câu trả lời.
- src/features/ai-assistant/model/types.ts, reply-parser.ts — CatalogEvidence tùy chọn để tương thích lịch sử cũ; kiểm tra ID, đơn vị/giá VND, stock/date null, nguồn và URL cho phép. Thuần TS (R5).
- src/features/ai-assistant/model/conversation-history.ts — với câu trả lời tra khoa bằng rules, chỉ đưa tên khoa vào context Gemini thay vì gửi lại mô tả triệu chứng gốc.
- src/features/ai-assistant/ui/assistant-screen.tsx — ví dụ ngứa da, hiển thị nguồn catalog/mã bản ghi/thời gian tra cứu; vẫn dùng Screen/FlatList/theme/StyleSheet và navigation sẵn có (R6, R8, R9, R12, R13).
- tests/ai-assistant.test.ts, tests/ai-history.test.ts — regression câu ngứa da có/không dấu, hỏi thêm và nối tiếp, khoa vắng, nhiều vùng, dạ dày/da mặt/mắt/đã, thuốc cá nhân/cấp cứu, JSON vệ sinh dữ liệu, giá thiếu, nguồn và metadata validation, giữ lịch sử cũ.
- docs/AI_CATALOG_EXAMPLE.json — mẫu JSON rút gọn hai bản ghi, không phải dump production; không có khóa hoặc thông tin bệnh nhân.
- supabase/setup/AI_ASSISTANT.md và tài liệu này — kiến trúc, schema, các giới hạn và test tay theo R15.

## Behavioral differences / assumptions

- Trước đây fixedBoundary chặn cả “Tôi bị ngứa da thì đến khoa nào?” trước khi đọc catalog, trả câu về thuốc không đúng ý định. Nay backend tra Da liễu thực sự tồn tại và trả nút Xem bác sĩ kèm ID. Không chọn thuốc, không đưa chẩn đoán hay khẳng định nguyên nhân ngứa.
- Câu hỏi tìm khoa theo vùng là directory lookup theo phạm vi tên khoa, không yêu cầu Gemini cung cấp tư vấn y khoa. Dùng aliases cho một số vùng/nhãn khoa; không phải phân loại bệnh hay triage đầy đủ. Với vùng chưa rõ/nhiều vùng, hỏi thêm; với khoa chưa có, nêu thiếu catalog. Không đọc mô tả triệu chứng để suy diễn bệnh.
- Tra khoa bằng rules có engine=rules, không gọi Gemini, không dùng quota Google cho lượt này. Vẫn áp dụng đăng nhập, role bệnh nhân, quota ứng dụng và quyền dữ liệu.
- Câu hỏi thuốc theo triệu chứng/liều cá nhân, chẩn đoán, thai kỳ và một số từ khóa nguy cấp không đi vào nhánh tra khoa thông thường. Nội dung cố định cần nhân viên y tế duyệt; không coi regex là bộ nhận diện cấp cứu đầy đủ.
- Snapshot gồm id/name/category/price/currency/unit/stock/attributes/url/updated_at/source/price_type; retrieved_at là thời gian đọc. Không bịa stock, promotion, URL hoặc updated_at. Giá thuốc vẫn illustrative, stock=null. Giá bác sĩ null giữ nguyên chưa cập nhật, không chuyển thành 0.
- Catalog hiện tại kiểm tra bằng aggregate: 5 chuyên khoa, 1 bác sĩ hoạt động, 4 dịch vụ và 1 chi nhánh. Giữ API trực tiếp + JSON; không thêm Drive/NotebookLM/vector DB hoặc dependency (R7, R10, R11). Tên chuyên khoa/mô tả là dữ liệu app, không hardcode ID production trong logic.
- Model vẫn chỉ phân loại và trả ID theo schema; backend kiểm tra ID và dựng nội dung. Tên/mô tả bị giới hạn và bỏ HTML; không gửi log/field nội bộ hay tự đọc hồ sơ cá nhân. Các phản hồi kèm catalog dùng được trong lịch sử; phiên bản cũ không có catalog vẫn parse được.
- Branch/service được đọc khi cần; phản hồi có ID nguồn. updated_at chỉ có khi bản ghi gốc có trường đó, các bảng không có được để null.
- Không chạy migration hay sửa dữ liệu, quyền, lịch hẹn, khóa Gemini, model hoặc billing. Đã deploy ai-assistant lên qjxdvjtozwmhwcbxagib; phần hiển thị nguồn cần reload source mới trên Expo/Web hoặc redeploy frontend đang host.

## Verification (R14)

- npm run typecheck và npm run lint: đạt trên code cuối.
- npx @expo/agent-cli typecheck và lint: đạt.
- TypeScript strict riêng Edge Function: đạt trên code cuối.
- npm test: 168/168 đạt; trong đó 53 kiểm thử trợ lý/API/lịch sử. Kiểm thử phân biệt mặt/mắt đã phát hiện nhánh fallback sai và được sửa trước khi triển khai.
- Probe thực của handler với Auth/database giả lập và câu hỏi ngứa da: 200, chuyên khoa ID=7 của fixture, không thẻ thuốc và không gọi Google. Đây là kiểm tra luồng handler, không giả mạo đăng nhập production.
- Probe Gemini bằng khóa local hiện tại trả 403 PERMISSION_DENIED. Digest key local khác Supabase secret, vì vậy không kết luận cấu hình cloud lỗi. Giữ nguyên key cloud, không tải đè file .env local lên Supabase. Chưa kiểm chứng Gemini live với snapshot mới ở toàn luồng production.
- Export iOS/Android/Web: đạt cả ba nền tảng. Chưa kiểm tra trực quan trên thiết bị hoặc Gemini end-to-end bằng tài khoản bệnh nhân thật.
- Supabase functions deploy ai-assistant --use-api: thành công sau kiểm thử. Không thay secrets hoặc quyền truy cập.
- Android smoke --no-start không đi tiếp vì không có dev server trả lời ở cổng 8081; không xác minh runtime/native UI. Chưa xác minh trực quan UI Web trong lần này.

## Remaining TODOs

- [ ] Người dùng test “Tôi bị ngứa da thì đến khoa nào?” → Xem bác sĩ; câu thiếu vùng → trả lời “Ở da”; khoa không có → báo thiếu; giá thuốc vẫn là minh họa.
- [ ] Kiểm tra câu trả lời Gemini mới và các thẻ/nguồn sau triển khai bằng tài khoản bệnh nhân thực, đọc lại hội thoại lưu.
- [ ] Nhân viên y tế duyệt nhãn phạm vi khoa/aliases và nội dung tình huống khẩn cấp trước khi cung cấp cho bệnh nhân thật.
