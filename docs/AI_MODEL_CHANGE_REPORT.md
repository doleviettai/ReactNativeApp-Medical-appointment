# Chuyển model nhẹ cho trợ lý — 28/12/2026

## Migrated / changed files

- supabase/functions/.env — đổi GEMINI_MODEL thành gemini-3.1-flash-lite, giữ nguyên API key. File local đã được git bỏ qua (R7).
- supabase/functions/.env.example — cập nhật model trong bản mẫu server.
- supabase/functions/ai-assistant/index.ts — model mặc định mới gemini-3.1-flash-lite, thinkingLevel=minimal cho model này; tiếp tục hỗ trợ override Gemini Helium cũ. Chỉ thay cấu hình backend, không có UI/native dependency mới (R5, R10, R13).
- tests/ai-assistant.test.ts — xác nhận request mặc định gọi Flash-Lite và dùng thinking minimal; kiểm thử override cũ vẫn còn.
- supabase/setup/AI_ASSISTANT.md — hướng dẫn model hiện tại và kết quả probe.
- docs/AI_MODEL_CHANGE_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Người dùng yêu cầu chỉ chọn model nhẹ hơn. Chọn bản stable gemini-3.1-flash-lite, không dùng alias latest hoặc tự luân chuyển model khi hết quota.
- API models.list của chính project xác nhận model tồn tại và hỗ trợ generateContent; tài liệu Google xác nhận structured output và thinking minimal. Backend vẫn dùng schema JSON, kiểm tra ID và câu trả lời từ dữ liệu ứng dụng.
- Không đổi nội dung thuốc/giá demo, chính sách phạm vi, lưu lịch sử, ngữ cảnh, hạn mức lượt hỏi trong app, API key hoặc cấu hình billing.
- Kích thước token đầu vào vẫn phụ thuộc prompt, danh mục và hội thoại. Model nhẹ hơn tối ưu chi phí/độ trễ; không cam kết giảm số token cho mọi câu hỏi và không bảo đảm quota lớn hơn.
- Probe thực dùng cấu hình backend và model mới; dữ liệu auth/database được giả lập, Google chỉ nhận câu hỏi tra cứu Paracetamol và danh mục demo, không nhận dữ liệu bệnh nhân. Kết quả: HTTP 200, intent medicine_info, ID demo-paracetamol, khoảng 1447 ms, input 566/output 40/tổng 606 token. Không suy rộng số đo này cho danh mục production đầy đủ.

## Verification (R14)

- TypeScript strict riêng Edge Function: đạt.
- npm run typecheck, npm run lint: đạt; npm test: 84/84 đạt.
- Đã cập nhật duy nhất Supabase secret GEMINI_MODEL=gemini-3.1-flash-lite và deploy ai-assistant thành công sau kiểm thử. Giữ API key hiện có, JWT verification và quota trong ứng dụng.
- Chưa thử trực tiếp trên iPhone/Expo Go; người dùng cần gửi lại câu hỏi để xác nhận sau đổi cấu hình backend.

## Remaining TODOs

- [ ] Gửi lại câu hỏi trong app iPhone để kiểm tra đường truyền đầy đủ và lưu lịch sử.
- [ ] Theo dõi quota của model mới trong Google AI Studio Usage / Rate limits.

Nguồn: [model Gemini 3.1 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite), [structured output](https://aistudio.google.com/docs/structured-output?generate-content=true), [thinking settings](https://aistudio.google.com/docs/thinking?generate-content=true).
