# Sửa thông báo hết phiên và quyền gọi hàm AI — 28/12/2026

## Migrated / changed files

- supabase/setup/02_app_features.sql — thêm app_consume_ai_quota và app_save_ai_exchange vào danh sách RPC cấp quyền authenticated. Không chạy lại toàn bộ file này trên project đang dùng.
- supabase/setup/06_restore_ai_rpc_permissions.sql — bản sửa nhỏ, chạy lại được, khôi phục EXECUTE cho đúng hai hàm AI đã tồn tại. Không cấp cho PUBLIC/anon, không sửa nội dung hàm, session, hồ sơ, lịch hẹn hoặc lịch sử. Đã áp dụng trên qjxdvjtozwmhwcbxagib.
- supabase/functions/ai-assistant/index.ts — phân biệt Auth 401/403, vai trò không phải bệnh nhân và PostgREST 403 do thiếu quyền database. Không thay đổi Gemini model, key, quota, JWT verification hoặc RLS.
- src/features/ai-assistant/model/assistant-api.ts, types.ts — ánh xạ database_permission thành SERVER_PERMISSION_ERROR và patient_required thành PATIENT_REQUIRED (R5, R7, R13).
- src/features/ai-assistant/model/history-repository.ts — lỗi PostgREST 42501 permission denied được báo cấu hình quyền máy chủ, không yêu cầu người dùng đăng nhập lại.
- src/features/ai-assistant/hooks/use-assistant.ts — thông báo tiếng Việt tách phiên hết hạn, sai vai trò và lỗi quyền backend.
- tests/ai-assistant.test.ts, tests/ai-history.test.ts — kiểm tra phiên hợp lệ nhưng quota RPC mất quyền; sai vai trò; hết phiên thật; lỗi quyền RPC lưu lịch sử; ánh xạ phản hồi native/web.
- supabase/tests/ai_rpc_permissions.sql — PostgreSQL regression dùng dữ liệu giả trong transaction rollback: grants, patient, doctor/admin/anon, quota và quyền bảng.
- tests/advanced-features.test.ts — sửa fixture hồi quy chọn lịch pending trong tương lai thay vì lịch 16:00 hôm nay. Test cũ thất bại khi chạy buổi tối vì production rule đã cấm xác nhận lịch qua giờ; không thay đổi quy tắc đặt lịch.
- supabase/setup/README.md, AI_ASSISTANT.md — cách nhận diện và sửa quyền; tài liệu này là báo cáo R15.

## Behavioral differences / assumptions

- Log production cho các POST lỗi: phase=quota, status=403, code=sign_in_required. Auth và đọc profile đã thành công trước bước đó, nên đây không phải bằng chứng tài khoản hết phiên hoặc sai vai trò.
- Metadata database xác nhận cả app_consume_ai_quota() và app_save_ai_exchange(text,text,text,jsonb) đều thiếu EXECUTE của authenticated, dù table SELECT và RLS vẫn đúng. Hai hàm có chủ sở hữu postgres và chạy SECURITY DEFINER với kiểm tra auth.uid()/role bên trong.
- Nguyên nhân phù hợp với block quyền trong 02_app_features.sql: thu hồi tất cả app_* rồi chỉ cấp lại danh sách không có AI. Không xác định người/tiến trình nào đã chạy lại script; không khẳng định session hoặc mật khẩu bị thay đổi.
- Chỉ khôi phục hai RPC phục vụ AI và lịch sử. Các hàm app_book_appointment, app_my_deposit_requirement, app_my_queue và helper xác thực được kiểm tra và vẫn có quyền authenticated; các bảng profiles/doctors/specialties/time_slots/appointments vẫn có SELECT và RLS bật. Chưa xác minh thao tác đặt lịch đầy đủ trên thiết bị người dùng; nếu còn lỗi cần nội dung lỗi tại đúng bước.
- Client cũ nhận lợi ích từ việc khôi phục quyền ngay. Muốn nhận các thông báo lỗi mới, reload Expo Go/localhost; Web đã triển khai cần redeploy source mới theo quy trình hiện tại.
- Không đổi role tài khoản, không reset mật khẩu/token, không đọc hoặc sửa nội dung bệnh nhân/hội thoại thật, không tạo lịch hẹn thật. Các fixture SQL được hoàn tác.

## Verification (R14)

- npm run typecheck, npm run lint: đạt.
- npx @expo/agent-cli typecheck và lint: đạt.
- TypeScript strict riêng Edge Function: đạt.
- npm test: 87/87 đạt. Lần đầu 86/87 do fixture xác nhận lịch 16:00 đã qua giờ; sau sửa fixture theo ngày tương lai, bộ kiểm thử đạt.
- SQL preflight: áp dụng bản sửa và chạy lại riêng block cấp quyền đã sửa từ 02 trong transaction rollback, sau đó gọi quota/lưu lịch sử bằng fixture patient, thử doctor/admin/anon và quota 6/phút: đạt.
- Áp dụng 06 production: thành công. Metadata sau sửa xác nhận authenticated EXECUTE=true, anon=false cho hai RPC; quyền đặt lịch giữ nguyên.
- Chạy lại supabase/tests/ai_rpc_permissions.sql và ai_conversation_history.sql trên schema thật bằng transaction rollback: đạt quota/role, lưu/append/idempotency, A/B isolation, anonymous denial, delete.
- Edge Function deploy bản sửa sau typecheck/lint/test: thành công. Chưa xác nhận trực quan trên Web/iPhone và chưa bundle lại vì thay đổi này chỉ là SQL/quyền và ánh xạ lỗi TypeScript.

## Remaining TODOs

- [ ] Người dùng reload Web/Expo Go, gửi câu hỏi và mở Lịch sử; xác nhận không còn báo hết phiên sai.
- [ ] Nếu đặt lịch vẫn lỗi, ghi lại thông báo và bước xảy ra; quyền RPC/table đặt lịch đã kiểm tra nhưng chưa tái hiện lỗi trên thiết bị.
- [ ] Thay Gemini API key đã vô tình xuất hiện trong nội dung IDE gửi vào chat. Không tự thay khóa hoặc nhắc lại giá trị trong báo cáo.
