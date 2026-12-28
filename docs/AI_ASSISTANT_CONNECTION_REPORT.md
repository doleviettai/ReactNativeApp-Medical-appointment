# Chẩn đoán kết nối và hạn mức Gemini — 28/12/2026

## Migrated / changed files

- src/features/ai-assistant/model/assistant-api.ts — thời hạn 35 giây cho toàn bộ yêu cầu, gồm session/fetch/parse; phân biệt HTTP/quota/timeout/mạng, nhận response bằng cấu trúc thay vì instanceof Response để tương thích các implementation fetch native (R5, R13).
- src/features/ai-assistant/model/assistant-service.ts, types.ts — nối lớp gọi API đã kiểm thử, thêm mã TIMEOUT/PROVIDER_QUOTA. Không thay đổi khóa, model hay biến public (R7).
- src/features/ai-assistant/hooks/use-assistant.ts — thông báo riêng cho quota Google, giới hạn lượt hỏi, quá thời gian chờ và lỗi mạng.
- supabase/functions/ai-assistant/index.ts — Gemini 429 trả provider_quota; deadline/upstream timeout trả 504 timeout; log chẩn đoán chỉ gồm bước xử lý, trạng thái, mã lỗi và thời gian. Không ghi nội dung chat, token, ID bệnh nhân, API key hoặc body lỗi Google. Đã triển khai bản cập nhật vào project qjxdvjtozwmhwcbxagib.
- tests/ai-assistant.test.ts — kiểm thử quota Google và quota nội bộ, native response khác constructor, response từ SDK, timeout/abort/relay, deadline khi fetch hoặc session treo và lỗi gateway không phải JSON.
- docs/AI_ASSISTANT_CONNECTION_REPORT.md, supabase/setup/AI_ASSISTANT.md — nguyên nhân quan sát được và cách kiểm tra hạn mức (R15).

## Behavioral differences / assumptions

- Người dùng báo iPhone/Expo Go chờ 30–40 giây rồi báo không kết nối. Code cũ dùng NETWORK_ERROR cho cả abort của SDK, và dùng instanceof Response có thể bỏ sót HTTP response từ implementation fetch khác.
- Log Edge Function cho thấy nhiều POST trả 503 sau khoảng 30.086–31.482 ms; có cả POST 200 khoảng 15 giây. Đây là bằng chứng timeout máy chủ ở một số yêu cầu, chưa chứng minh mạng iPhone có lỗi. OPTIONS và gateway kiểm tra không đăng nhập trên máy phát triển trả lời trong khoảng 0,4 giây.
- Probe trực tiếp bằng khóa/model đang cấu hình chỉ gửi câu Hello không chứa dữ liệu bệnh nhân. Google trả 429 RESOURCE_EXHAUSTED, quota metric generate_content_free_tier_requests, quota ID GenerateRequestsPerDayPerProjectPerModel-FreeTier, model gemini-helium, limit 20. RetryInfo tại thời điểm probe yêu cầu chờ 14947 giây, khoảng 4 giờ 9 phút. Một lần probe khác cũng quá thời gian chờ 15 giây; không quy tất cả lỗi về quota.
- Hạn mức 20/ngày là phản hồi thực tế của project tại thời điểm kiểm tra, không phải cam kết cố định cho mọi tài khoản/model. Cần kiểm tra Usage / Rate limits trong Google AI Studio. Không tự đổi model, thêm API key, bật billing hoặc tạo chi phí mới để xử lý quota.
- Tải lại Expo Go để nhận thông báo mới. Backend đã deploy; không cần chạy SQL, xóa lịch sử, thay khóa hoặc thay lệnh chạy Expo. Việc sửa thông báo không cấp thêm quota Google.

## Verification (R14)

- npm run typecheck, npm run lint: đạt.
- npx @expo/agent-cli typecheck và lint: đạt.
- npm test: 84/84 đạt; gồm 28 kiểm thử trợ lý/API và 9 kiểm thử lịch sử.
- TypeScript strict riêng Edge Function: đạt.
- Supabase functions deploy ai-assistant --use-api: thành công. Không tắt JWT verification hoặc RLS.
- Chưa thao tác trên iPhone/Expo Go hoặc xác nhận giao diện lỗi mới bằng thiết bị thật. Không build lại bundle ba nền tảng cho phần sửa TypeScript/ánh xạ lỗi này.

## Remaining TODOs

- [ ] Kiểm tra Usage / Rate limits của đúng project Google AI Studio, chờ reset quota ngày hoặc chủ động cấu hình hạn mức phù hợp tài khoản.
- [ ] Sau khi quota sẵn sàng, thử lại câu hỏi trên iPhone. Nếu timeout tiếp diễn, xem log ai-assistant request failed để biết bị chậm ở auth/quota/catalog/gemini.
- [ ] Xác nhận thông báo quota/timeout mới trên Expo Go sau reload, kiểm tra gửi lại và lưu lịch sử vẫn hoạt động.
