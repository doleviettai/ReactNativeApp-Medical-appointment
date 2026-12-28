# Sửa lỗi bác sĩ, bản đồ nội viện và QR

Ngày kiểm tra: 28/12/2026. Expo SDK 58 + TypeScript + React Native + Expo Router.

Đã sửa mã và kiểm chứng trên web demo, bộ kiểm thử tự động và PostgreSQL 18 tạm riêng. Supabase đang cấu hình chỉ được đọc mô tả schema API; chưa áp dụng migration lên database đó. Người dùng đã chọn tự chạy migration 011 trong Supabase SQL Editor.

## Nguyên nhân và bản sửa

| Luồng lỗi | Nguyên nhân đã tìm thấy | Bản sửa |
| --- | --- | --- |
| Đổi phòng bác sĩ | Lưu hồ sơ chỉ gửi mã phòng dạng chữ; hồ sơ và phân công là hai lệnh riêng | Một giao dịch lưu hồ sơ và phòng. Phân công thất bại thì toàn bộ rollback. Áp dụng cả quản trị và bác sĩ tự sửa hồ sơ |
| Tạo/lưu/xóa/thu hồi phiên bản | Sai kiểu UUID/text, ID lịch sử identity bigint, specialty bigint, doctor_ids UUID[]; migration đổi kiểu trả về hàm không đúng cách | Sửa đúng kiểu cột đang dùng, ID lịch sử lấy default, sửa chuyển đổi chữ ký hàm cũ |
| Thêm phòng mới/lưu bản vẽ | Chèn node tham chiếu phòng trước khi phòng tồn tại; xóa rồi chèn lại toàn bộ đối tượng | Upsert đối tượng/node, gắn liên kết sau khi tạo đủ đối tượng, đọc lại xác minh kết quả lưu |
| Sửa bản chính thức | Giao diện/repository chỉ sửa draft/saved | Cho thêm, sửa, thay loại, xóa, kéo thả và Lưu bản chính thức; giữ published, chặn nội dung không hợp lệ |
| Lưu nháp đang vẽ dở | Áp điều kiện xuất bản cho cả lưu nháp | Cho lưu graph chưa hoàn thiện nhưng vẫn kiểm tra ID/tọa độ/kích thước/liên kết; xuất bản vẫn yêu cầu hợp lệ |
| Đặt đối tượng sau cuộn | Canvas dùng tọa độ gốc đo trước khi cuộn | Đo lại canvas tại thời điểm bấm/thả; kiểm chứng bằng chuột thật trên web |
| Xóa đối tượng | Còn node cửa và tuyến liên quan, tạo node mồ côi | Dọn node thuộc đối tượng và tuyến liên quan, giữ node dùng chung, giữ graph để khôi phục |
| Kéo phòng | Phòng di chuyển nhưng cửa và khoảng cách tuyến không đổi | Di chuyển cửa cùng phòng, tính lại đoạn nối cùng tầng |
| QR A ảnh hưởng QR B | Cấp lại vô hiệu hóa cả các bản ghi khác cùng phòng/node/bác sĩ | Chỉ thay đúng bản ghi được chọn, khóa hàng chống cấp lặp, giao diện cập nhật sau commit |
| QR sau khi xuất bản bản sao | Node/phòng có ID mới, QR/phân công còn trỏ bản cũ | Giữ điểm neo vật lý khi nhân bản, chuyển liên kết sang bản mới, giữ tem QR còn đúng vị trí |
| Bệnh nhân quét QR | QR thiếu điểm hợp lệ, chọn nhầm phòng trùng code; web tự quét video bằng DOM và thiếu fallback | Kiểm tra đúng tòa/tầng/node bản hiện hành; dùng CameraView và scanFromURLAsync SDK 58; đã giải mã ảnh PNG QR thật |
| Chọn vị trí QR | Giới hạn 10 node/12 phòng, đổi cấp cha còn giữ lựa chọn con | SelectField tìm kiếm đầy đủ, đặt lại lựa chọn phụ thuộc, chặn QR nội viện thiếu vị trí |
| Tạm ngưng/kích hoạt phân công | Giữ phòng đã ngưng hoặc không khôi phục phòng chính | Chuyển phòng dự phòng/để trống; phân công đầu tiên kích hoạt lại thành phòng chính; thu hồi QR phòng cũ |
| Chuyển bản vẽ chưa lưu | Có thể bỏ mất nội dung hoặc bị dữ liệu tải cũ ghi đè | ConfirmDialog và giữ nội dung chỉnh sửa khi nhận kết quả cũ |

### Migrated / changed files

- src/app/admin/doctor-form.tsx, src/app/doctor/professional-form.tsx: giao dịch lưu bác sĩ/phòng, kiểm tra phòng và chặn gửi lặp.
- src/app/admin/indoor-maps.tsx: chỉnh cả bản chính thức/bản nháp; công cụ 3D; lưu nháp dở; xóa/khôi phục graph; bảo vệ nội dung chưa lưu.
- src/app/client/indoor-nav.tsx: lỗi xác thực rõ ràng, vị trí xuất phát hợp lệ, chặn xác thực đồng thời.
- src/app/admin/branches.tsx: bỏ ba khai báo không dùng để lint sạch.
- src/core/data/admin-repository.ts, clinic-repository.ts, remote-actions.ts: gọi RPC lưu nguyên tử và kiểm tra dữ liệu trước sửa.
- src/core/data/indoor-repository.ts: cấu trúc nháp, lưu published, resize, đồng bộ phòng/QR, xóa phiên bản, đọc lại xác minh lưu.
- src/core/data/location-qr-repository.ts: cấp lại riêng từng QR, chống cấp lặp, định vị phòng/node đúng phiên bản.
- src/core/domain/indoor-editor-rules.ts: logic thuần TypeScript kiểm tra cấu trúc, di chuyển phòng/cửa/tuyến, xóa đối tượng cùng graph (R5).
- src/core/domain/types.ts, indoor-types.ts: dữ liệu lưu vị trí bác sĩ và điểm neo node.
- src/features/admin/model/forms.ts: giới hạn tên và phí khám khớp database.
- src/features/indoor/ui/admin-location-qr-panel.tsx: SelectField đầy đủ, FlatList cho QR (R8), trạng thái sau commit, cấp QR trên bản chính thức.
- src/features/indoor/ui/floor-plan-2d.tsx, floor-plan-3d.tsx: zoom rộng hơn, đặt/kéo đúng tọa độ, tương tác 3D, định danh kiểm thử.
- src/shared/ui/qr-scanner.web.tsx: bộ quét Expo SDK 58, bỏ DOM tự viết (R1–R4, R13).
- src/shared/hooks/use-mutation.ts, use-query.ts: chặn mutation lặp, giữ dữ liệu khi refresh thất bại.
- src/shared/i18n/vi.ts: hướng dẫn migration chính xác, không hứa đã xếp mọi thao tác mất mạng vào hàng đợi.
- supabase/migrations/20261231_011_indoor_editor_doctor_atomic_and_qr_fix.sql: bản sửa server chính, thêm anchor_key và các RPC/guard.
- supabase/migrations/20261225_002_clinic_location_sync.sql, 20261226_003_indoor_navigation.sql: sửa so sánh UUID/text khiến cài mới thất bại.
- supabase/migrations/20261231_008_full_admin_permissions_and_integrity_fix.sql: sửa bước thay kiểu trả về hàm.
- supabase/tests/indoor_doctor_editor_regression.sql: kiểm thử SQL thật; fixture và trigger thử lỗi được rollback.
- tests/indoor-editor-regression.test.ts, indoor-editor.browser.cjs, doctor-qr.browser.cjs: hồi quy repository và trình duyệt thật.
- tests/dynamic-gps-qr.test.ts: fixture QR quầy tiếp nhận có node/phòng thật.
- package.json: thêm npm run test, giữ phần xử lý xung đột package.json đã có trước phiên này.
- supabase/setup/README.md: hướng dẫn áp dụng migration 011.
- AGENTS.md: phần quản lý bởi Expo CLI cập nhật khi agents:setup, theo lựa chọn cài kỹ năng của người dùng.
- docs/DOCTOR_INDOOR_REAL_WORLD_FIX_REPORT.md: báo cáo theo R15.

### Behavioral differences / assumptions

- R1–R5, R9–R10, R12–R13: giữ React Native/Expo Router, component/theme hiện có, logic mới trong core thuần TypeScript; không thêm dependency runtime, không tạo thư mục native.
- Bản chính thức chỉ đổi sau lưu có kiểm tra. Autosave chỉ dành cho nháp, không tự công bố.
- Tầng là cấu trúc dùng chung giữa phiên bản. Resize áp dụng cho mọi phiên bản dùng tầng; thu nhỏ bị chặn nếu cắt mất đối tượng/node.
- Phòng có bác sĩ đang phân công phải đổi/gỡ phân công trước khi xóa khỏi bản chính thức.
- Xóa phiên bản đang công bố cần thu hồi trước. Hộp xác nhận nêu QR liên quan sẽ bị thu hồi và phân công còn dùng phòng của phiên bản sẽ được gỡ.
- QR nội viện thiếu/mất điểm neo không được báo định vị thành công. QR cơ sở/tòa/tầng có thể xác nhận khu vực nhưng cần chọn điểm xuất phát cụ thể.
- Web dùng dữ liệu demo, SQL chạy trong PostgreSQL tạm với auth giả lập Supabase. Không sửa dữ liệu bệnh viện thật trong quá trình kiểm thử.

## Verification (R14)

| Kiểm tra | Kết quả |
| --- | --- |
| npm run typecheck | PASS |
| npm run lint | PASS, không lỗi/cảnh báo ESLint |
| npm run test | 134/134 test, 38 suite, không fail/skip |
| Expo agent-cli typecheck/lint | PASS |
| Export iOS + Android + Web | PASS cả ba |
| Editor Chromium | PASS 10 nhóm: nhập/lưu, zoom, resize, đặt mới, kéo 2D/3D, xóa kèm node, thêm trực tiếp từ 3D, xóa phiên bản |
| Bác sĩ/QR Chromium | PASS 5 nhóm: mở lại giữ phòng, chặn điện thoại sai, QR A/B độc lập, bệnh nhân xác thực token, giải mã PNG QR thật |
| PostgreSQL 18 thật | PASS giao dịch/rollback, thêm/xóa phòng, QR riêng, chống cấp lặp, resize, xung đột, nhân bản/xuất bản, chuyển liên kết, thu hồi/xóa, phân quyền bệnh nhân |
| git diff --check | PASS |
| Smoke Android runtime | Chưa kết luận: bundle Android PASS, không có thiết bị Android gắn với worktree |

Artifact tại .expo/agent-cli/indoor-audit/: browser-results.json, doctor-qr-results.json, test-output.txt, export-output.txt và ảnh màn hình. Không đưa artifact vào git.

### Remaining TODOs

- [ ] Chạy [migration 011](../supabase/migrations/20261231_011_indoor_editor_doctor_atomic_and_qr_fix.sql) trong Supabase SQL Editor như người dùng đã chọn. Không chạy lại bootstrap 01/02 trên database hiện tại chỉ để áp dụng bản sửa. Sau khi Run thành công, tải lại ứng dụng.
- [ ] Xác nhận lại trên Supabase thật sau migration và quét tem QR bằng camera điện thoại iOS/Android. Camera native và vị trí tại bệnh viện chưa được chứng minh chỉ bằng web/database tạm.

Kết quả chỉ bao gồm luồng và kiểm thử đã nêu; không khẳng định mọi màn hình khác của dự án đều đã được bấm thử hoặc không thể còn lỗi.
