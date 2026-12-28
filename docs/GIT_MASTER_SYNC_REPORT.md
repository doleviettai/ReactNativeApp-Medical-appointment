# Đồng bộ master sau lỗi push fetch first

## Migrated / changed files

- Tích hợp origin/master tại b0a8577 (11 commit chỉ có trên remote) với master tại 771ff75 (1 commit sửa quyền AI chỉ có trên máy).
- supabase/setup/02_app_features.sql — xử lý xung đột khi merge và dấu conflict đã được commit sẵn trên remote. Gộp danh sách quyền AI, SePay và GPS/bản đồ; giữ nguyên đầy đủ các hàm của cả hai phía.
- supabase/setup/README.md — bỏ dấu conflict có sẵn trên remote; giữ hướng dẫn test thanh toán, migration bản đồ và hướng dẫn sửa quyền AI từ commit local.
- Các thay đổi GPS/bản đồ/thanh toán và kiểm thử từ remote được giữ nguyên khi merge tự động; commit sửa AI tại 771ff75 vẫn nằm trong lịch sử.
- docs/GIT_MASTER_SYNC_REPORT.md — báo cáo theo R15.

## Behavioral differences / assumptions

- Working tree sạch trước khi merge. Đã tạo nhánh local backup/master-before-sync-771ff75 trỏ tới commit gốc để có mốc đối chiếu.
- Gộp lịch sử bằng merge, không rebase hoặc force push, không bỏ commit remote/local.
- Danh sách RPC sau gộp có 72 tên, chứa toàn bộ 48 tên của local và 70 tên trong phần quyền trên remote. Giữ app_consume_ai_quota và app_save_ai_exchange để chạy lại SQL mới không làm mất quyền AI/lịch sử.
- Không chạy SQL trên Supabase, không deploy app/Edge Function và không thay secrets trong lần đồng bộ Git này. File .env.local và supabase/functions/.env vẫn được git bỏ qua (R7).
- Không thêm dependency/native API hoặc thay workflow iOS/Android/Web (R5, R10, R11, R13).

## Verification (R14)

- npm run typecheck: đạt.
- npm run lint: đạt.
- npm test: 155/155 đạt trên code đã gộp.
- Không còn file unmerged hoặc dấu conflict trong src, supabase, docs và các file cấu hình được kiểm tra.
- So sánh tập quyền RPC giữa hai nhánh và kết quả merge: không thiếu tên nào.

## Remaining TODOs

- Không còn việc xử lý xung đột source. Chưa kiểm tra UI trên thiết bị hoặc trạng thái triển khai Vercel; phạm vi lần này là đồng bộ Git.
