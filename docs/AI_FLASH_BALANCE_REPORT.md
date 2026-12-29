# Cân bằng khả năng hiểu yêu cầu và token — 29/12/2026

## Migrated / changed files

- supabase/functions/ai-assistant/index.ts — model mặc định gemini-3.6-flash, thinkingLevel=low. Catalog gửi tới model chỉ giữ trường phục vụ phân loại; phản hồi nguồn/UI/history vẫn có metadata đầy đủ. Mã backend thuần TS, không đổi UI hoặc API contract (R5, R13).
- supabase/functions/.env.example — đổi model trong mẫu server.
- supabase/functions/.env — đổi riêng GEMINI_MODEL ở file local đang git-ignore; không in hoặc thay khóa (R7).
- tests/ai-assistant.test.ts — xác nhận model/budget mặc định mới, payload rút gọn vẫn có giá/đơn vị/mô tả/ID, phản hồi giữ metadata; override cũ tương thích.
- supabase/setup/AI_ASSISTANT.md — mô tả model hiện tại, token và đánh đổi về thời gian/đơn giá.
- docs/AI_FLASH_BALANCE_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Người dùng yêu cầu model cao hơn Flash-Lite nhưng vẫn kiểm soát token. Chọn Gemini 3.6 Flash stable, giữ đúng model ID thay vì alias latest; không tự thay provider hoặc model khi lỗi/hết quota.
- Đặt low thay cho suy luận mặc định medium của model. Trần đầu ra 2048 giữ đủ chỗ cho suy luận + JSON hoàn chỉnh, không có nghĩa mỗi lượt tiêu thụ đủ 2048 token. Chỉ xuất intent và ID; backend tiếp tục kiểm tra ID và dựng câu trả lời từ dữ liệu app. Các câu trả lời cố định/luồng tra khoa bằng rules vẫn giữ nguyên; đổi model không tự thay các câu đó.
- Payload cũ lặp URL, source, stock=null, updated_at, retrieved_at và currency=VND ở mọi bản ghi. Model mới nhận id/name/category/price/unit/attributes/price_type và partial; VND khai báo một lần trong system instruction. Giá, đơn vị, mô tả khoa, mã khoa bác sĩ và hoạt chất/hàm lượng thuốc vẫn được giữ để hiểu câu hỏi.
- Catalog evidence đầy đủ vẫn nằm trong phản hồi hiển thị/lưu lịch sử; nhãn thuốc demo, nguồn cho phép và unknown stock vẫn được backend quản lý. Không gửi câu trả lời tự do do model tạo hoặc để model tự viết giá/tồn kho/URL.
- Không giảm số tin nhắn ngữ cảnh, thay khóa, bật billing, thêm dependency, đổi RLS/JWT verification, sửa dữ liệu hoặc quyền database (R7, R10, R11, R13).
- Flash có đơn giá theo token cao hơn Lite nếu dùng trả phí. Giảm input token không đảm bảo rẻ hơn Lite; không cam kết hết lỗi hiểu yêu cầu hoặc sử dụng không giới hạn. Quota request/ngày không được tăng nhờ tối ưu token.
- Đã cập nhật riêng secret GEMINI_MODEL=gemini-3.6-flash trên qjxdvjtozwmhwcbxagib, sau đó deploy ai-assistant thành công. Không upload .env local hoặc đè API key máy chủ. Không cần build lại app vì cấu hình ở backend; gửi câu hỏi mới để dùng model mới.

## Verification (R14)

- Models API bằng khóa hiện tại trả model gemini-3.6-flash hỗ trợ generateContent. Tài liệu model/thinking/structured output được kiểm tra trực tuyến ngày 29/12/2026.
- Một probe ngắn đầu tiên hết thời gian 18 giây. Các probe so sánh sau dùng timeout 25 giây, dữ liệu Auth/database giả lập, không có tài khoản, token hoặc hồ sơ bệnh nhân thật gửi tới Gemini.
- So sánh 3 ca trực tiếp: hỏi giá bác sĩ bằng cách nói ngắn; Acetaminophen; câu “Loại đó giá nhiêu một vỉ?” sau thẻ Cetirizine. Flash-Lite minimal và Flash 3.6 low đều chọn đúng intent/ID 3/3. Bộ mẫu nhỏ chưa chứng minh model mới chính xác hơn trong mọi trường hợp.

| Cấu hình | Input token tổng | Output token tổng | Tổng token | Độ trễ từng ca |
| --- | --- | --- | --- | --- |
| Flash-Lite 3.1, payload cũ | 3608 | 107 | 3715 | 1,325 / 1,310 / 1,136 giây |
| Flash 3.6 low, payload cũ | 3608 | 69 | 3677 | 11,351 / 6,957 / 19,030 giây |
| Flash 3.6 low, payload rút gọn | 2702 | 69 | 2771 | 15,255 / 14,199 / 12,888 giây |

- Token đầu vào giảm 906/3608 = 25,1% trong fixture nhỏ. Đây là tác dụng rút gọn dữ liệu; không phải tuyên bố đổi model tự giảm token hoặc suy rộng mức giảm cho mọi catalog.
- npm run typecheck, npm run lint: đạt.
- npx @expo/agent-cli typecheck và lint: đạt.
- npm test: 189/189 đạt. TypeScript strict riêng Edge Function: đạt.
- Chưa thử trực tiếp trên iPhone/Expo Go hoặc bằng phiên bệnh nhân production. Không bundle lại UI vì source client không đổi; chưa có xác minh runtime thiết bị trong lượt này.

## Remaining TODOs

- [ ] Người dùng thử các câu hay hiểu sai trong app và câu nối tiếp sau khi nhận trả lời; báo nguyên câu hỏi/kết quả để đánh giá thêm.
- [ ] Theo dõi độ trễ/quota thực tế với catalog đầy đủ. Giữ giới hạn ứng dụng và không gửi dồn khi model chậm.

Nguồn: [Gemini 3.6 Flash](https://aistudio.google.com/docs/models/gemini-3.6-flash), [thinking settings](https://aistudio.google.com/docs/thinking?generate-content=true), [pricing](https://aistudio.google.com/docs/pricing), [structured outputs](https://aistudio.google.com/docs/structured-output?generate-content=true).
