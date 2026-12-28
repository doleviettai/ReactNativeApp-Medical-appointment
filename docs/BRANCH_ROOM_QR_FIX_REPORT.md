# Đồng bộ phòng, quản lý QR/lối đi và khôi phục tòa A

## Migrated / changed files (R15)

- src/core/domain/indoor-room-catalog.ts, src/core/data/indoor-repository.ts: danh mục phòng chung theo chi nhánh, định danh phòng qua các phiên bản, đồng bộ tên/mã/khoa/trạng thái và bảo vệ phân công bác sĩ; tải mới sơ đồ khi yêu cầu (R5).
- src/core/domain/indoor-scope.ts: lọc khu vực/tòa/tầng; giữ cầu nối/liên tầng nếu một đầu thuộc phạm vi; chọn tầng đúng tòa; đề xuất vùng trống đặt phòng (R5).
- src/features/indoor/hooks/use-branch-rooms.ts, use-indoor-selection.ts, src/core/storage/indoor-selection.ts: truy vấn danh mục và lưu cơ sở/phiên bản theo tài khoản; hai trang dùng chung lựa chọn cơ sở (R3, R5, R13).
- src/features/indoor/ui/branch-structure-screen.tsx, src/app/admin/indoor-structure.tsx, src/app/admin/_layout.tsx: tìm mã/tên/khoa, thống kê, trạng thái tòa/tầng, khu vực, thêm phòng với vị trí đề xuất hoặc nhập chi tiết, bấm phòng trên sơ đồ để sửa, mở đúng phòng trong trình vẽ (R6, R8, R9, R12, R13).
- src/app/admin/indoor-maps.tsx: nhận đúng tòa/tầng/phòng từ danh mục, tìm phòng tương ứng bằng định danh vật lý; giữ tab qua đổi bố cục điện thoại/máy tính; tiêu đề xuống dòng trên màn hình hẹp (R6, R12, R13).
- src/features/indoor/ui/admin-indoor-operations-panel.tsx, indoor-scope-fields.tsx: quản lý lối đi theo khu vực → tòa → tầng, tìm kiếm/trạng thái, FlatList đầy đủ thay giới hạn 14 lối đi. Đóng/mở lưu ngay vào phiên bản đang xem (R8, R12, R13).
- src/features/indoor/ui/admin-location-qr-panel.tsx: bộ lọc/tìm QR, tạo/sửa bằng hộp thoại hỗ trợ bàn phím, xóa có xác nhận, lịch sử cuộn. QR cấp lại có đủ nút xem/PNG/sửa/thay thế/thu hồi/xóa. Kết quả lưu tạm nhường cho dữ liệu tải mới từ máy chủ.
- src/core/data/location-qr-repository.ts, src/core/domain/types.ts: xóa khỏi quản lý nhưng giữ token vô hiệu và lịch sử; chặn khôi phục mã đã xóa; xác thực phòng theo định danh thay vì kết luận đóng khi thiếu điểm định tuyến (R5).
- src/features/indoor/hooks/use-indoor.ts: mutation xóa QR, tải mới khi quay lại ứng dụng và định kỳ 60 giây khi hoạt động để hỗ trợ mất realtime.
- src/app/client/indoor-nav.tsx: chọn tầng đúng tòa, thông báo khi không có tầng hoạt động, nút tải mới và số lượng tòa, xử lý QR chưa nối lối đi.
- src/core/data/remote.ts: realtime cho nút, cạnh và lịch sử QR; floor-plan-2d.tsx / floor-plan-3d.tsx: ẩn phòng đã xóa khỏi danh mục.
- supabase/migrations/20261231_012_branch_room_catalog_and_qr_resolution.sql: danh mục phòng, đồng bộ bản vẽ và xác thực QR.
- supabase/migrations/20261231_013_scoped_qr_management.sql: xóa QR, lịch sử, chống khôi phục mã đã xóa, quyền helper và realtime.
- supabase/migrations/20261231_014_indoor_structure_status_consistency.sql: khôi phục đúng A, chuẩn hóa trạng thái nhưng giữ tầng ngừng hoạt động; trigger và CHECK giữ status/is_active nhất quán.
- supabase/setup/02_app_features.sql: giữ sửa dấu xung đột merge và quyền RPC danh mục đã có trong workspace.
- tests/branch-room-catalog.test.ts, indoor-editor-regression.test.ts, indoor-scope-and-qr-management.test.ts, branch-room-catalog.browser.cjs, scoped-indoor-management.browser.cjs, scoped-indoor-migrations.py: kiểm thử nghiệp vụ, trình duyệt và SQL.

## Behavioral differences / assumptions

- Thông tin phòng đồng bộ hai chiều **sau khi lưu** giữa danh mục và trình vẽ. Tòa nhà/tầng là dữ liệu chung; tọa độ, kích thước, cửa và lối đi vẫn thuộc từng phiên bản. Đổi tên không di chuyển phòng ở bản vẽ khác.
- Phòng mới được thêm vào danh mục và các phiên bản còn thiếu. Vị trí đề xuất chỉ hỗ trợ bố trí; phải kiểm tra thực tế, đặt cửa và nối hành lang trước khi dẫn đường. Không tự tạo tuyến đi giả.
- Bản nháp: đóng/mở lối đi lưu vào bản nháp đó. Bản chính thức: lưu ngay và ảnh hưởng bệnh nhân. Cần lưu các thay đổi đang sửa trước khi dùng thao tác vận hành này.
- Xóa QR bỏ khỏi danh sách và vô hiệu hóa tem, giữ token/lịch sử để không sống lại. Mã kế nhiệm không bị xóa theo. Form giữ dữ liệu khi lưu lỗi.
- Dùng thành phần React Native hiện có, không thêm dependency hoặc sửa cấu hình native (R1–R4, R10–R13).

### Nguyên nhân và sửa tòa A trên Supabase

- Dữ liệu thật của Clinic Đà Nẵng: tòa A / Khoa ngoại có status=active nhưng is_active=false. RLS bệnh nhân lọc is_active; quản trị đọc tất cả nên hai tài khoản thấy khác nhau.
- Đã sửa **đúng bản ghi A** bld-c379db55-cab1-4c78-af82-216dabc2da6d tại cơ sở b-981e1245-0406-486c-b81f-1d74eb07d1e7: đặt is_active=true khi status vẫn active. Đọc lại xác nhận cả hai nhất quán. Không mở lại tòa B cũ đã xóa hoặc tầng ngừng hoạt động.
- API schema Supabase xác nhận có app_admin_save_branch_room, app_admin_delete_location_qr, app_admin_replace_location_qr, app_admin_reactivate_location_qr với đúng tham số; cột location_qr_codes.deleted_at cũng tồn tại. Đây là kiểm tra schema, chưa phải chạy toàn bộ luồng bằng hai tài khoản thật.
- Lượt này **không chạy DDL migration lên Supabase**. Có khóa service để sửa bản ghi, nhưng chưa có kết nối PostgreSQL hoặc token quản trị để áp dụng SQL. Cần migration 014 để ngăn trạng thái lệch tái diễn.

## Verification (R14)

- npm test: **165/165 PASS**, 45 suites, gồm đồng bộ từ bản vẽ về danh mục, tọa độ riêng, cô lập chi nhánh, chọn tầng đúng tòa, cạnh cầu nối, đóng lối đi và vòng đời QR.
- npm run typecheck và npm run lint: **PASS**. Đã chạy thêm npx @expo/agent-cli typecheck / lint.
- Bundle iOS, Android, Web: **PASS**. Artifacts: .expo/agent-cli/scoped-management-audit/export.
- Trình duyệt demo, phòng: giữ v3 qua tải lại; thêm hiện trên danh sách/sơ đồ; đổi tên cập nhật v3; xóa biến mất; mở phòng tòa B đúng tòa/tầng/phiên bản. **PASS**, không có pageerror. Ảnh 390/768/1440: .expo/agent-cli/branch-room-audit/.
- Trình duyệt demo, QR/lối đi: đóng/mở chính thức lưu ngay; danh sách vượt 14; thiếu tên giữ form rồi nhập lại thành công; thu hồi → cấp lại đủ nút; sửa mới; xóa cũ giữ kế nhiệm; lọc A/B/tất cả; trạng thái rỗng và form tại 390/768/1440. **PASS**, không có pageerror. Đã mở kiểm tra ảnh điện thoại. Artifacts: .expo/agent-cli/scoped-management-audit/.
- PostgreSQL 18 riêng, schema tối thiểu lấy cấu trúc QR/hàm vòng đời từ repository, auth/admin/audit giả lập: 013/014 chạy hai lần; cấp lại/xóa/lịch sử; chống khôi phục mã đã xóa; quyền helper/từ chối bệnh nhân; khôi phục A nhưng giữ inactive/deleted; trigger cả hai hướng và insert. **PASS**. Không thay thế kiểm thử RLS/Supabase thật.
- Smoke Android: **bundle đạt**, runtime **chưa kết luận** vì không có thiết bị/emulator gắn với worktree. Chưa kiểm tra camera hoặc runtime iOS thật.
- git diff --check: **PASS**.

## Remaining TODOs

- [ ] Áp dụng supabase/migrations/20261231_014_indoor_structure_status_consistency.sql lên Supabase. Đối chiếu lịch sử 012/013 trước khi triển khai: RPC/cột đã có nhưng chưa xác minh nội dung hàm trên máy chủ trùng file nguồn.
- [ ] Chạy bản ứng dụng cập nhật trên hai tài khoản/thiết bị thật để xác nhận tòa A, realtime và QR đã in.
- [ ] Kiểm tra runtime iOS/Android, camera thật; hoàn thiện cửa/lối đi thực tế cho phòng mới.
