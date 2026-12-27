-- =====================================================================
-- XÓA TOÀN BỘ DỮ LIỆU — KHÔNG HOÀN TÁC ĐƯỢC sau khi chạy xong.
-- Chỉ dùng cho project thử nghiệm. Không phải bước cài đặt: không chạy cùng các file trong supabase/setup.
--
-- Xóa:  bác sĩ, khung giờ, lịch hẹn, đơn thuốc, thanh toán, thông báo, nhật ký, chuyên khoa, chi nhánh,
--       bản đồ trong bệnh viện, cài đặt phòng khám và MỌI tài khoản đăng nhập không phải quản trị viên.
-- Giữ:  tài khoản quản trị viên, cấu trúc bảng, hàm, quyền truy cập, ảnh trong Storage.
--
-- Cần bản 02_app_features.sql mới nhất đã chạy trên project.
-- Lỗi ở bất kỳ dòng nào thì không có gì bị xóa. Nếu báo "cannot truncate a table referenced in a foreign key
-- constraint", project có bảng khác đang dùng dữ liệu này: hãy hỏi người tạo bảng đó, đừng thêm CASCADE.
-- =====================================================================
begin;

truncate table
  public.notifications, public.audit_logs, public.idempotency_keys,
  public.patient_risk_flag_history, public.patient_risk_flags, public.no_show_policies,
  public.service_orders, public.bank_transactions, public.payments, public.medical_services, public.payment_settings,
  public.medication_reminders, public.prescription_items, public.prescriptions, public.follow_ups,
  public.reschedule_batch_items, public.reschedule_batches, public.doctor_absences,
  public.appointment_events, public.appointments, public.time_slots, public.doctors, public.specialties,
  public.indoor_map_change_history, public.indoor_qr_locations, public.indoor_nav_edges, public.indoor_nav_nodes,
  public.indoor_map_objects, public.indoor_map_versions, public.indoor_floors, public.indoor_buildings,
  public.branch_location_history, public.branches
restart identity;

delete from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id and p.role = 'admin');
delete from public.profiles where role <> 'admin';

-- Các dòng mặc định mà 02_app_features.sql tạo sẵn; thiếu chúng thì app không hoạt động đúng.
insert into public.no_show_policies(id) values ('default');
insert into public.payment_settings(id) values ('default');
insert into public.branches(id, name, address, city, district, latitude, longitude) values
  ('b1', 'ClinicCare Quận 1 (Trụ sở chính)', '125 Nguyễn Trãi, Phường Bến Thành, Quận 1, TP. Hồ Chí Minh',
   'TP. Hồ Chí Minh', 'Quận 1', 10.7719, 106.6938);

commit;

select
  (select count(*) from public.profiles where role = 'admin')  as quan_tri_con_lai,
  (select count(*) from public.profiles where role <> 'admin') as tai_khoan_khac,
  (select count(*) from public.doctors)                        as bac_si,
  (select count(*) from public.appointments)                   as lich_hen,
  (select count(*) from public.payments)                       as thanh_toan;
