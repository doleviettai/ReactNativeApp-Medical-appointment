-- =====================================================================
-- BẢN ĐỒ BỆNH VIỆN MẪU cho chi nhánh b1: tòa A (3 tầng), tòa B (1 tầng), 7 phòng khám, thang máy, lối đi và 3 mã QR.
-- Chạy trong SQL Editor, sau 02_app_features.sql và sample_data.sql. Chỉ dùng cho project thử nghiệm.
--
-- Phòng P.105, P.108, P.201 và P.203 khớp với phòng của 4 bác sĩ trong sample_data.sql.
-- Nếu chi nhánh b1 đã có tòa nhà hoặc bản đồ, file này báo lỗi và không thay đổi gì.
-- Xóa bản đồ mẫu: dùng reset_data.sql (xóa cả dữ liệu khác), hoặc vẽ bản đồ thật rồi xuất bản để thay thế.
-- =====================================================================
begin;

do $$ begin
  if not exists (select 1 from public.branches where id = 'b1') then raise exception 'Project không có chi nhánh b1.'; end if;
  if exists (select 1 from public.indoor_buildings where branch_id = 'b1') or exists (select 1 from public.indoor_map_versions where branch_id = 'b1') then
    raise exception 'Chi nhánh b1 đã có bản đồ. Không thêm bản đồ mẫu.';
  end if;
end $$;

insert into public.indoor_buildings(id, branch_id, code, name, zone_name, description, sort_order)
select id, 'b1', code, name, zone_name, description, sort_order
from jsonb_populate_recordset(null::public.indoor_buildings, $j$[
  {"id":"bld-b1-a","code":"A","name":"Tòa nhà A (Khu Khám Bệnh Chính)","zone_name":"Khu Trung tâm","description":"Khu tiếp nhận, nhà thuốc, xét nghiệm và các phòng khám chuyên khoa tầng 1–3.","sort_order":1,"is_active":true},
  {"id":"bld-b1-b","code":"B","name":"Tòa nhà B (Khu Cận Lâm Sàng)","zone_name":"Khu Đông","description":"Khu chẩn đoán hình ảnh, siêu âm, xét nghiệm chuyên sâu.","sort_order":2,"is_active":true}
]$j$);

insert into public.indoor_floors(id, branch_id, building_id, floor_number, name, width_meters, height_meters, sort_order)
select id, 'b1', building_id, floor_number, name, width_meters, height_meters, sort_order
from jsonb_populate_recordset(null::public.indoor_floors, $j$[
  {"id":"fl-b1-a1","building_id":"bld-b1-a","floor_number":1,"name":"Tầng 1","width_meters":40,"height_meters":24,"reference_image_uri":"","reference_image_opacity":0.45,"reference_scale":1,"sort_order":1,"is_active":true},
  {"id":"fl-b1-a2","building_id":"bld-b1-a","floor_number":2,"name":"Tầng 2","width_meters":40,"height_meters":24,"reference_image_uri":"","reference_image_opacity":0.45,"reference_scale":1,"sort_order":2,"is_active":true},
  {"id":"fl-b1-a3","building_id":"bld-b1-a","floor_number":3,"name":"Tầng 3","width_meters":40,"height_meters":24,"reference_image_uri":"","reference_image_opacity":0.45,"reference_scale":1,"sort_order":3,"is_active":true},
  {"id":"fl-b1-b1","building_id":"bld-b1-b","floor_number":1,"name":"Tầng 1","width_meters":28,"height_meters":20,"reference_image_uri":"","reference_image_opacity":0.45,"reference_scale":1,"sort_order":1,"is_active":true}
]$j$);

insert into public.indoor_map_versions(id, branch_id, version_number, status, title, notes, published_at)
values ('mv-b1-v1', 'b1', 1, 'published', 'Sơ đồ mẫu v1', 'Bản đồ mẫu để thử nghiệm, không phải bản đồ thật.', now());

-- Điểm trên lối đi (cửa phòng, ngã rẽ, thang máy)
insert into public.indoor_nav_nodes(id, map_version_id, branch_id, building_id, floor_id, x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active)
select id, 'mv-b1-v1', 'b1', building_id, floor_id, x, y, node_type, label, room_id, connector_group_id, is_public_start, is_active
from jsonb_populate_recordset(null::public.indoor_nav_nodes, $j$[
  {"id":"n-b1-a1-ent","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":3,"y":12,"node_type":"entrance","label":"Sảnh chính - Cổng vào","room_id":null,"connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a1-rec","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":10,"y":12,"node_type":"landmark","label":"Quầy tiếp nhận & Đăng ký","room_id":"obj-b1-a1-rec","connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a1-j1","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":18,"y":12,"node_type":"corridor","label":"Ngã tư hành lang Tầng 1","room_id":null,"connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a1-p105","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":25,"y":12,"node_type":"room_door","label":"Cửa Phòng 105","room_id":"obj-b1-a1-p105","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a1-p108","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":33,"y":12,"node_type":"room_door","label":"Cửa Phòng 108","room_id":"obj-b1-a1-p108","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a1-bridge","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":38,"y":12,"node_type":"connector","label":"Lối nối sang Tòa nhà B","room_id":null,"connector_group_id":"bridge-ab","is_public_start":false,"is_active":true},
  {"id":"n-b1-a1-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":18,"y":6,"node_type":"elevator","label":"Thang máy A (Tầng 1)","room_id":"obj-b1-a1-elev","connector_group_id":"shaft-elev-a","is_public_start":true,"is_active":true},
  {"id":"n-b1-a1-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":18,"y":18,"node_type":"stairs","label":"Cầu thang bộ A (Tầng 1)","room_id":"obj-b1-a1-stair","connector_group_id":"shaft-stair-a","is_public_start":false,"is_active":true},
  {"id":"n-b1-a1-pharm","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":10,"y":18,"node_type":"room_door","label":"Cửa Nhà thuốc","room_id":"obj-b1-a1-pharm","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a1-wc","building_id":"bld-b1-a","floor_id":"fl-b1-a1","x":28,"y":18,"node_type":"room_door","label":"Nhà vệ sinh Tầng 1","room_id":"obj-b1-a1-wc","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a2-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":18,"y":6,"node_type":"elevator","label":"Thang máy A (Tầng 2)","room_id":"obj-b1-a2-elev","connector_group_id":"shaft-elev-a","is_public_start":true,"is_active":true},
  {"id":"n-b1-a2-j1","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":18,"y":12,"node_type":"corridor","label":"Sảnh thang máy Tầng 2","room_id":null,"connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a2-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":18,"y":18,"node_type":"stairs","label":"Cầu thang bộ A (Tầng 2)","room_id":"obj-b1-a2-stair","connector_group_id":"shaft-stair-a","is_public_start":false,"is_active":true},
  {"id":"n-b1-a2-p201","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":10,"y":12,"node_type":"room_door","label":"Cửa Phòng 201","room_id":"obj-b1-a2-p201","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a2-p203","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":26,"y":12,"node_type":"room_door","label":"Cửa Phòng 203","room_id":"obj-b1-a2-p203","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a2-p207","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":34,"y":12,"node_type":"room_door","label":"Cửa Phòng 207","room_id":"obj-b1-a2-p207","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a2-wait","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":10,"y":18,"node_type":"landmark","label":"Khu chờ Khoa Tim mạch","room_id":"obj-b1-a2-wait","connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a2-bypass","building_id":"bld-b1-a","floor_id":"fl-b1-a2","x":26,"y":18,"node_type":"corridor","label":"Hành lang phụ phía Nam Tầng 2","room_id":null,"connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a3-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a3","x":18,"y":6,"node_type":"elevator","label":"Thang máy A (Tầng 3)","room_id":"obj-b1-a3-elev","connector_group_id":"shaft-elev-a","is_public_start":true,"is_active":true},
  {"id":"n-b1-a3-j1","building_id":"bld-b1-a","floor_id":"fl-b1-a3","x":18,"y":12,"node_type":"corridor","label":"Sảnh Tầng 3","room_id":null,"connector_group_id":null,"is_public_start":true,"is_active":true},
  {"id":"n-b1-a3-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a3","x":18,"y":18,"node_type":"stairs","label":"Cầu thang bộ A (Tầng 3)","room_id":"obj-b1-a3-stair","connector_group_id":"shaft-stair-a","is_public_start":false,"is_active":true},
  {"id":"n-b1-a3-p302","building_id":"bld-b1-a","floor_id":"fl-b1-a3","x":10,"y":12,"node_type":"room_door","label":"Cửa Phòng 302","room_id":"obj-b1-a3-p302","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-a3-p308","building_id":"bld-b1-a","floor_id":"fl-b1-a3","x":28,"y":12,"node_type":"room_door","label":"Cửa Phòng 308","room_id":"obj-b1-a3-p308","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-b1-bridge","building_id":"bld-b1-b","floor_id":"fl-b1-b1","x":2,"y":10,"node_type":"connector","label":"Cửa nối từ Tòa nhà A","room_id":null,"connector_group_id":"bridge-ab","is_public_start":true,"is_active":true},
  {"id":"n-b1-b1-lab","building_id":"bld-b1-b","floor_id":"fl-b1-b1","x":12,"y":10,"node_type":"room_door","label":"Khu Xét nghiệm Trung tâm","room_id":"obj-b1-b1-lab","connector_group_id":null,"is_public_start":false,"is_active":true},
  {"id":"n-b1-b1-er","building_id":"bld-b1-b","floor_id":"fl-b1-b1","x":22,"y":10,"node_type":"room_door","label":"Khu Cấp cứu & Chẩn đoán","room_id":"obj-b1-b1-er","connector_group_id":null,"is_public_start":false,"is_active":true}
]$j$);

-- Phòng và khu vực. Chuyên khoa lấy theo tên khoa, bác sĩ lấy theo số phòng đã khai trong hồ sơ bác sĩ.
insert into public.indoor_map_objects(id, map_version_id, branch_id, building_id, floor_id, object_type, x, y, width, height, code, name, department,
  service_tags, description, is_walkable, is_restricted, is_active, is_visible, entry_node_id, sort_order, specialty_id, doctor_ids)
select r.id, 'mv-b1-v1', 'b1', r.building_id, r.floor_id, r.object_type, r.x, r.y, r.width, r.height, r.code, r.name, r.department,
  r.service_tags, r.description, r.is_walkable, r.is_restricted, r.is_active, r.is_visible, r.entry_node_id, r.sort_order,
  case when r.object_type = 'room' then (select s.id from public.specialties s where s.name = r.department limit 1) end,
  case when r.object_type = 'room' then array(select d.id from public.doctors d where d.branch_id = 'b1' and d.room = r.code) else '{}' end
from jsonb_populate_recordset(null::public.indoor_map_objects, $j$[
  {"id":"obj-b1-a1-corr","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"corridor","x":2,"y":10,"width":37,"height":4,"code":"","name":"Hành lang chính Tầng 1","department":"","service_tags":[],"description":"","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":1},
  {"id":"obj-b1-a1-wall1","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"wall","x":1,"y":9.2,"width":14,"height":0.6,"code":"","name":"Tường ngăn Bắc-Tây","department":"","service_tags":[],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":2},
  {"id":"obj-b1-a1-ent","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"entrance","x":1,"y":10,"width":3.5,"height":4,"code":"CONG-A","name":"Cổng chính Tòa A","department":"Tiếp đón","service_tags":["lối vào","sảnh chính"],"description":"Lối vào chính có đường dốc xe lăn.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-ent","sort_order":3},
  {"id":"obj-b1-a1-rec","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"reception","x":6,"y":2,"width":9,"height":7,"code":"LT-01","name":"Quầy tiếp nhận & Thanh toán","department":"Tiếp nhận","service_tags":["đăng ký khám","lễ tân","thanh toán","bảo hiểm"],"description":"Đăng ký khám bệnh, xác nhận mã QR và thanh toán viện phí.","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-rec","sort_order":4},
  {"id":"obj-b1-a1-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"elevator","x":16,"y":2,"width":4,"height":4,"code":"TM-A","name":"Thang máy A","department":"Di chuyển","service_tags":["thang máy","xe lăn"],"description":"Thang máy hỗ trợ xe lăn đi Tầng 1–3.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-elev","sort_order":5},
  {"id":"obj-b1-a1-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"stairs","x":16,"y":19,"width":4,"height":4,"code":"CT-A","name":"Cầu thang bộ A","department":"Di chuyển","service_tags":["cầu thang"],"description":"Cầu thang bộ kết nối Tầng 1–3.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-stair","sort_order":6},
  {"id":"obj-b1-a1-p105","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"room","x":21,"y":2,"width":8,"height":7,"code":"P.105","name":"Phòng khám Nội tổng quát 105","department":"Nội tổng quát","service_tags":["nội tổng quát","khám sức khỏe","tiểu đường"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-p105","sort_order":7},
  {"id":"obj-b1-a1-p108","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"room","x":30,"y":2,"width":8,"height":7,"code":"P.108","name":"Phòng khám Nhi khoa 108","department":"Nhi khoa","service_tags":["nhi khoa","trẻ em","dinh dưỡng"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-p108","sort_order":8},
  {"id":"obj-b1-a1-pharm","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"pharmacy","x":5,"y":19,"width":9,"height":4,"code":"NT-01","name":"Nhà thuốc Bệnh viện","department":"Dược","service_tags":["nhà thuốc","lĩnh thuốc","đơn thuốc"],"description":"Cấp phát thuốc theo đơn và tư vấn sử dụng thuốc.","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-pharm","sort_order":9},
  {"id":"obj-b1-a1-wc","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"restroom","x":25,"y":19,"width":6,"height":4,"code":"WC-1","name":"Nhà vệ sinh Tầng 1","department":"Tiện ích","service_tags":["nhà vệ sinh","wc","xe lăn"],"description":"Nhà vệ sinh Nam/Nữ và khu vực dành cho xe lăn.","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a1-wc","sort_order":10},
  {"id":"obj-b1-a1-tech","building_id":"bld-b1-a","floor_id":"fl-b1-a1","object_type":"restricted_area","x":33,"y":16,"width":6,"height":7,"code":"KT-01","name":"Phòng kỹ thuật (Khu vực hạn chế)","department":"Kỹ thuật","service_tags":[],"description":"Chỉ dành cho nhân viên kỹ thuật.","is_walkable":false,"is_restricted":true,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":11},
  {"id":"obj-b1-a2-corr","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"corridor","x":4,"y":10,"width":34,"height":4,"code":"","name":"Hành lang chính Tầng 2","department":"","service_tags":[],"description":"","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":1},
  {"id":"obj-b1-a2-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"elevator","x":16,"y":2,"width":4,"height":4,"code":"TM-A","name":"Thang máy A","department":"Di chuyển","service_tags":["thang máy","xe lăn"],"description":"Thang máy A Tầng 2.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-elev","sort_order":2},
  {"id":"obj-b1-a2-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"stairs","x":16,"y":19,"width":4,"height":4,"code":"CT-A","name":"Cầu thang bộ A","department":"Di chuyển","service_tags":["cầu thang"],"description":"Cầu thang bộ A Tầng 2.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-stair","sort_order":3},
  {"id":"obj-b1-a2-p201","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"room","x":5,"y":2,"width":9,"height":7,"code":"P.201","name":"Phòng khám Tim mạch 201","department":"Tim mạch","service_tags":["tim mạch","huyết áp","điện tim"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-p201","sort_order":4},
  {"id":"obj-b1-a2-p203","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"room","x":22,"y":2,"width":8,"height":7,"code":"P.203","name":"Phòng khám Da liễu 203","department":"Da liễu","service_tags":["da liễu","dị ứng","mụn"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-p203","sort_order":5},
  {"id":"obj-b1-a2-p207","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"room","x":31,"y":2,"width":8,"height":7,"code":"P.207","name":"Phòng khám Tai Mũi Họng 207","department":"Tai Mũi Họng","service_tags":["tai mũi họng","nội soi","viêm xoang"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-p207","sort_order":6},
  {"id":"obj-b1-a2-wait","building_id":"bld-b1-a","floor_id":"fl-b1-a2","object_type":"waiting_area","x":5,"y":19,"width":9,"height":4,"code":"KC-2","name":"Khu chờ Tầng 2","department":"Khoa Tim mạch","service_tags":["khu chờ","ghế ngồi"],"description":"Khu vực ghế ngồi chờ khám Tầng 2.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a2-wait","sort_order":7},
  {"id":"obj-b1-a3-corr","building_id":"bld-b1-a","floor_id":"fl-b1-a3","object_type":"corridor","x":4,"y":10,"width":32,"height":4,"code":"","name":"Hành lang Tầng 3","department":"","service_tags":[],"description":"","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":1},
  {"id":"obj-b1-a3-elev","building_id":"bld-b1-a","floor_id":"fl-b1-a3","object_type":"elevator","x":16,"y":2,"width":4,"height":4,"code":"TM-A","name":"Thang máy A","department":"Di chuyển","service_tags":["thang máy","xe lăn"],"description":"Thang máy A Tầng 3.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a3-elev","sort_order":2},
  {"id":"obj-b1-a3-stair","building_id":"bld-b1-a","floor_id":"fl-b1-a3","object_type":"stairs","x":16,"y":19,"width":4,"height":4,"code":"CT-A","name":"Cầu thang bộ A","department":"Di chuyển","service_tags":["cầu thang"],"description":"Cầu thang bộ A Tầng 3.","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a3-stair","sort_order":3},
  {"id":"obj-b1-a3-p302","building_id":"bld-b1-a","floor_id":"fl-b1-a3","object_type":"room","x":5,"y":2,"width":9,"height":7,"code":"P.302","name":"Phòng Siêu âm Tim 302","department":"Tim mạch","service_tags":["tim mạch","siêu âm tim"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a3-p302","sort_order":4},
  {"id":"obj-b1-a3-p308","building_id":"bld-b1-a","floor_id":"fl-b1-a3","object_type":"room","x":23,"y":2,"width":10,"height":7,"code":"P.308","name":"Phòng Răng Hàm Mặt 308","department":"Răng Hàm Mặt","service_tags":["răng hàm mặt","nha khoa"],"description":"","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-a3-p308","sort_order":5},
  {"id":"obj-b1-b1-corr","building_id":"bld-b1-b","floor_id":"fl-b1-b1","object_type":"corridor","x":1,"y":8,"width":25,"height":4,"code":"","name":"Hành lang Tòa B","department":"","service_tags":[],"description":"","is_walkable":true,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":null,"sort_order":1},
  {"id":"obj-b1-b1-lab","building_id":"bld-b1-b","floor_id":"fl-b1-b1","object_type":"lab","x":8,"y":2,"width":8,"height":5.5,"code":"XN-01","name":"Khu Xét nghiệm Trung tâm","department":"Xét nghiệm","service_tags":["xét nghiệm","xét nghiệm máu","nước tiểu"],"description":"Lấy mẫu xét nghiệm máu và sinh hóa.","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-b1-lab","sort_order":2},
  {"id":"obj-b1-b1-er","building_id":"bld-b1-b","floor_id":"fl-b1-b1","object_type":"emergency","x":18,"y":2,"width":8,"height":5.5,"code":"CC-01","name":"Khu Cấp cứu & Chẩn đoán hình ảnh","department":"Cấp cứu","service_tags":["cấp cứu","x-quang","siêu âm"],"description":"Tiếp nhận cấp cứu 24/7 và chụp X-quang.","is_walkable":false,"is_restricted":false,"is_active":true,"is_visible":true,"entry_node_id":"n-b1-b1-er","sort_order":3}
]$j$) r;

-- Lối đi nối hai điểm
insert into public.indoor_nav_edges(id, map_version_id, branch_id, from_node_id, to_node_id, distance_meters, edge_type, is_bidirectional, is_open,
  closed_reason, wheelchair_accessible, is_restricted, restriction_note)
select id, 'mv-b1-v1', 'b1', from_node_id, to_node_id, distance_meters, edge_type, is_bidirectional, is_open,
  closed_reason, wheelchair_accessible, is_restricted, restriction_note
from jsonb_populate_recordset(null::public.indoor_nav_edges, $j$[
  {"id":"e-b1-a1-1","from_node_id":"n-b1-a1-ent","to_node_id":"n-b1-a1-rec","distance_meters":7,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-2","from_node_id":"n-b1-a1-rec","to_node_id":"n-b1-a1-j1","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-3","from_node_id":"n-b1-a1-j1","to_node_id":"n-b1-a1-p105","distance_meters":7,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-4","from_node_id":"n-b1-a1-p105","to_node_id":"n-b1-a1-p108","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-5","from_node_id":"n-b1-a1-p108","to_node_id":"n-b1-a1-bridge","distance_meters":5,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-6","from_node_id":"n-b1-a1-j1","to_node_id":"n-b1-a1-elev","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-7","from_node_id":"n-b1-a1-j1","to_node_id":"n-b1-a1-stair","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-8","from_node_id":"n-b1-a1-rec","to_node_id":"n-b1-a1-pharm","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-9","from_node_id":"n-b1-a1-stair","to_node_id":"n-b1-a1-pharm","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a1-10","from_node_id":"n-b1-a1-stair","to_node_id":"n-b1-a1-wc","distance_meters":10,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-1","from_node_id":"n-b1-a2-elev","to_node_id":"n-b1-a2-j1","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-2","from_node_id":"n-b1-a2-j1","to_node_id":"n-b1-a2-stair","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-3","from_node_id":"n-b1-a2-j1","to_node_id":"n-b1-a2-p201","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-4","from_node_id":"n-b1-a2-j1","to_node_id":"n-b1-a2-p203","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-5","from_node_id":"n-b1-a2-p203","to_node_id":"n-b1-a2-p207","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-6","from_node_id":"n-b1-a2-p201","to_node_id":"n-b1-a2-wait","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-7","from_node_id":"n-b1-a2-wait","to_node_id":"n-b1-a2-stair","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-8","from_node_id":"n-b1-a2-stair","to_node_id":"n-b1-a2-bypass","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a2-9","from_node_id":"n-b1-a2-bypass","to_node_id":"n-b1-a2-p203","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a3-1","from_node_id":"n-b1-a3-elev","to_node_id":"n-b1-a3-j1","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a3-2","from_node_id":"n-b1-a3-j1","to_node_id":"n-b1-a3-stair","distance_meters":6,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a3-3","from_node_id":"n-b1-a3-j1","to_node_id":"n-b1-a3-p302","distance_meters":8,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-a3-4","from_node_id":"n-b1-a3-j1","to_node_id":"n-b1-a3-p308","distance_meters":10,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-elev-12","from_node_id":"n-b1-a1-elev","to_node_id":"n-b1-a2-elev","distance_meters":6,"edge_type":"elevator","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-elev-23","from_node_id":"n-b1-a2-elev","to_node_id":"n-b1-a3-elev","distance_meters":6,"edge_type":"elevator","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-stair-12","from_node_id":"n-b1-a1-stair","to_node_id":"n-b1-a2-stair","distance_meters":8,"edge_type":"stairs","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":false,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-stair-23","from_node_id":"n-b1-a2-stair","to_node_id":"n-b1-a3-stair","distance_meters":8,"edge_type":"stairs","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":false,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-bridge-ab","from_node_id":"n-b1-a1-bridge","to_node_id":"n-b1-b1-bridge","distance_meters":12,"edge_type":"bridge","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-b1-1","from_node_id":"n-b1-b1-bridge","to_node_id":"n-b1-b1-lab","distance_meters":10,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""},
  {"id":"e-b1-b1-2","from_node_id":"n-b1-b1-lab","to_node_id":"n-b1-b1-er","distance_meters":10,"edge_type":"corridor","is_bidirectional":true,"is_open":true,"closed_reason":"","wheelchair_accessible":true,"is_restricted":false,"restriction_note":""}
]$j$);

-- Mã QR dán tại bệnh viện
insert into public.indoor_qr_locations(id, map_version_id, branch_id, building_id, floor_id, node_id, qr_code, label, location_hint)
select id, 'mv-b1-v1', 'b1', building_id, floor_id, node_id, qr_code, label, location_hint
from jsonb_populate_recordset(null::public.indoor_qr_locations, $j$[
  {"id":"qr-b1-lobby","building_id":"bld-b1-a","floor_id":"fl-b1-a1","node_id":"n-b1-a1-ent","qr_code":"CC-INDOOR:b1:qr-b1-lobby:528D","label":"Sảnh chính Tòa nhà A (Tầng 1)","location_hint":"Cột thông tin ngay cửa chính ra vào","is_active":true},
  {"id":"qr-b1-elev1","building_id":"bld-b1-a","floor_id":"fl-b1-a1","node_id":"n-b1-a1-elev","qr_code":"CC-INDOOR:b1:qr-b1-elev1:6BC8","label":"Trước Thang máy A (Tầng 1)","location_hint":"Bảng chỉ dẫn cạnh nút bấm thang máy","is_active":true},
  {"id":"qr-b1-f2-hall","building_id":"bld-b1-a","floor_id":"fl-b1-a2","node_id":"n-b1-a2-j1","qr_code":"CC-INDOOR:b1:qr-b1-f2-hall:F6FC","label":"Sảnh Thang máy Tầng 2 (Khoa Tim mạch)","location_hint":"Đối diện cửa thang máy Tầng 2","is_active":true}
]$j$);

commit;

-- Kết quả: các phòng khám và bác sĩ được gắn. Nhập mã QR này trong mục "Nhập mã QR" của app để thử định vị.
select o.code as phong, o.name as ten_phong,
  (select string_agg(p.full_name, ', ') from public.doctors d join public.profiles p on p.id = d.profile_id where d.id = any (o.doctor_ids)) as bac_si,
  (select q.qr_code from public.indoor_qr_locations q where q.id = 'qr-b1-lobby' and q.map_version_id = o.map_version_id) as ma_qr_sanh_chinh
from public.indoor_map_objects o where o.map_version_id = 'mv-b1-v1' and o.object_type = 'room' order by o.code;
