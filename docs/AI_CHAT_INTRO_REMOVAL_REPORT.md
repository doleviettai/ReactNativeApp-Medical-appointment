# Bỏ hai khối giới thiệu trên màn chat AI

## Migrated / changed files

- src/features/ai-assistant/ui/assistant-screen.tsx — xóa banner giá demo và toàn bộ thẻ Trước khi bắt đầu, gồm nút xác nhận; ô nhập và Gửi hoạt động ngay khi vào chat. Giữ thành phần React Native và theme hiện có (R8, R9, R12, R13).
- src/features/ai-assistant/hooks/use-assistant.ts — bỏ trạng thái/bộ chặn xác nhận không còn được UI sử dụng; giữ kiểm tra câu trống, mạng, phiên và lượt đang xử lý (R5).
- supabase/setup/AI_ASSISTANT.md — cập nhật bước mở chat/gửi câu hỏi.
- docs/AI_CHAT_INTRO_REMOVAL_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Theo yêu cầu, người dùng mở màn chat là có thể nhập và gửi; không cần bấm Tôi hiểu, bắt đầu tra cứu.
- Hai khối được xóa chỉ nằm ở phần đầu màn chat. Nhãn giá minh họa trên từng thẻ thuốc, nội dung nguồn catalog, trạng thái lưu lịch sử và các lỗi vẫn được giữ.
- Không thay API, database, khóa Gemini, quyền truy cập hoặc luồng lưu hội thoại; không thêm dependency hay cấu hình nền tảng (R7, R10, R11, R13).

## Verification (R14)

- npm run typecheck và npm run lint: đạt.
- npx @expo/agent-cli typecheck và lint: đạt (R14).
- Kiểm tra source không còn tham chiếu trạng thái xác nhận đã bỏ.

## Remaining TODOs

- [ ] Reload Expo Go/Web để nhận UI mới; frontend đang host cần deploy bản source mới.
- [ ] Kiểm tra trực tiếp nhập/gửi và mở lịch sử trên thiết bị; chưa kiểm tra UI trong lần chỉnh này.
