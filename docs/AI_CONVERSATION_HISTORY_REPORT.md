# Báo cáo lưu hội thoại AI — 28/12/2026

## Migrated / changed files

- src/features/ai-assistant/model/types.ts — kiểu hội thoại, phân trang, lượt đang chờ lưu và lỗi thiếu schema lịch sử.
- src/features/ai-assistant/model/conversation-history.ts — kiểm tra dữ liệu lịch sử, khôi phục thẻ thuốc/bác sĩ, dựng ngữ cảnh giới hạn và khóa chống lưu trùng. Thuần TypeScript (R5).
- src/features/ai-assistant/model/history-repository.ts, assistant-service.ts — đọc/lưu/xóa qua Supabase phiên bệnh nhân, phân trang theo cursor, nhận dạng lỗi và hủy yêu cầu. Không có secret mới (R7).
- src/features/ai-assistant/hooks/use-assistant.ts — lưu cặp câu hỏi/trả lời sau khi có phản hồi, thử lưu lại bằng cùng khóa, tải/mở/tiếp tục/xóa hội thoại, chặn chuyển cuộc khi chưa lưu, hủy phản hồi cũ khi đổi phiên.
- src/features/ai-assistant/ui/assistant-screen.tsx — Lịch sử, Hỏi mới giữ cuộc cũ, trạng thái đã/chưa lưu, tải thêm, xác nhận xóa, thông báo lưu dữ liệu và nhãn giá lịch sử. Dùng Screen/FlatList/StyleSheet/theme có sẵn (R8, R9, R12); không thêm package hoặc platform split (R10, R13).
- supabase/setup/05_ai_conversation_history.sql — hai bảng, RLS chính chủ và RPC lưu cặp tin nhắn nguyên tử/chống trùng. Đã áp dụng vào project qjxdvjtozwmhwcbxagib; không sửa/xóa dữ liệu hiện có. Edge Function hiện tại giữ nguyên, không cần deploy lại.
- supabase/tests/ai_conversation_history.sql — kiểm thử PostgreSQL bằng dữ liệu giả, tất cả trong transaction rollback.
- tests/ai-history.test.ts, package.json — thêm kiểm thử model, context, phân trang, RPC, lỗi, xóa đúng tài khoản và cancellation vào bộ kiểm thử.
- supabase/setup/AI_ASSISTANT.md, README.md — cập nhật cách kích hoạt/lưu lịch sử và kịch bản test tay.
- docs/AI_CONVERSATION_HISTORY_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Mỗi cặp câu hỏi/trả lời hoàn chỉnh được lưu vào Supabase. Bản nháp, câu hỏi chưa có trả lời hoặc lỗi API chưa được lưu. Tiêu đề tự lấy 80 ký tự đầu của câu hỏi đầu tiên. Hỏi mới tạo một cuộc riêng từ lượt trả lời tiếp theo, không xóa cuộc đã lưu.
- Người dùng được thông báo việc lưu trong thẻ Trước khi bắt đầu. Không thêm dữ liệu vào cache bền vững trên thiết bị. Tải lịch sử cần Internet; cùng tài khoản có thể mở lại trên thiết bị khác.
- Lưu bằng cùng request key là idempotent; nếu mất phản hồi mạng sau lúc commit, nút Thử lưu lại không tạo trùng và không gọi Gemini. Nếu lưu thất bại, UI hiển thị chưa lưu và khóa Hỏi mới/chuyển hội thoại cho tới khi lưu thành công. Nếu người dùng đóng/tải lại app trong trạng thái chưa lưu, phần chưa lưu trong bộ nhớ vẫn có thể mất.
- Lịch sử là bản chụp nội dung/giá tại thời điểm trả lời, bao gồm thẻ thuốc/bác sĩ. UI nhắc hỏi lại hoặc kiểm tra tại màn đặt lịch để lấy thông tin hiện tại. Không tự giữ chỗ, đặt lịch hoặc sửa đơn thuốc.
- Khi mở lại, chỉ gửi tối đa 8 tin ngữ cảnh/2.000 ký tự mỗi tin từ các cặp đã tải và được trả lời trong phạm vi. Các cặp từ chối/y khoa vẫn xem được trong lịch sử nhưng không đưa vào ngữ cảnh lượt tiếp.
- Danh sách tải 30 cuộc/lần; nội dung tải 30 cặp/lần từ mới nhất, có nút tải tin cũ. Mỗi tài khoản chỉ đọc/xóa được cuộc của mình. Role bác sĩ/admin trong ứng dụng và người chưa đăng nhập bị chặn. Quản trị Supabase/database vẫn có quyền quản trị dữ liệu.
- Xóa cuộc cần xác nhận và xóa toàn bộ cặp tin nhắn liên quan; không có khôi phục trong UI. Không tự xóa lịch sử đang có hoặc thay đổi schema đặt lịch/thanh toán.
- Các hội thoại trước khi nâng cấp chưa từng được lưu nên không thể khôi phục. Không thêm native module, không đổi điều hướng hiện có hoặc thư mục native (R6, R10, R11, R13).

## Verification (R14)

- npm run typecheck và npm run lint: đạt.
- npx @expo/agent-cli typecheck và lint: đạt.
- npm test: 76/76 đạt, gồm 9 kiểm thử lịch sử. Sau bổ sung kiểm tra tiêu đề Unicode phù hợp độ dài PostgreSQL, chạy lại 9/9 kiểm thử lịch sử đạt.
- SQL preflight trên PostgreSQL 17/Supabase project hiện tại: áp dụng schema và kiểm tra lưu, append, retry không trùng, validation, patient A/B, doctor, anon, quyền ghi trực tiếp và xóa; tất cả chạy trong transaction rollback, đạt.
- Áp dụng schema thật bằng Supabase CLI: thành công; kiểm tra metadata xác nhận hai bảng và RPC đã tồn tại. Không đọc nội dung hội thoại bệnh nhân thật.
- Kiểm tra trực quan Web chưa thực hiện: công cụ Computer Use dừng vì không xác minh được URL hiện tại. Không tiếp tục thao tác browser sau khi công cụ dừng.
- npx @expo/agent-cli export --platform ios --platform android --platform web --output-dir dist: đạt cả ba nền tảng.
- Android smoke --no-start: không chạy được vì không có dev server trả lời ở cổng mặc định 8081; không xác minh runtime/native UI trong lượt này.

## Remaining TODOs

- [ ] Test tay bằng tài khoản bệnh nhân: gửi/chờ đã lưu → Hỏi mới → Lịch sử → tải lại app → mở/tiếp tục cuộc cũ; đổi tài khoản; xóa cuộc thử nghiệm; lỗi lưu/thử lại.
- [ ] Kiểm tra UI bàn phím và lịch sử dài trên thiết bị iOS/Android. Chưa có thiết bị native kết nối trong phiên kiểm tra trước.
