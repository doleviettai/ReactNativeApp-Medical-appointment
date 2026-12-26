-- =====================================================================
-- THÊM DỮ LIỆU MẪU: 4 bác sĩ, 5 bệnh nhân, khung giờ 14 ngày tới, lịch hẹn ở mọi trạng thái,
-- bảng giá dịch vụ, thanh toán, đơn thuốc và lịch tái khám. Chạy trong SQL Editor, sau 02_app_features.sql.
--
-- TRƯỚC KHI CHẠY: ở dòng mat_khau bên dưới, thay phần trong dấu nháy bằng mật khẩu bạn tự đặt (12 đến 72 ký tự).
-- Mọi tài khoản mẫu dùng chung mật khẩu này. Không lưu mật khẩu thật vào file trong git.
--
-- Email @example.com và số điện thoại 00000000xx là giả, không gửi thư hay gọi tới ai.
-- Lỗi ở bất kỳ dòng nào thì không có gì được thêm. Xóa dữ liệu mẫu trước khi cho bệnh nhân thật dùng.
-- =====================================================================
begin;
set local search_path = public, extensions;

do $$
declare
  mat_khau   text := 'DOI_MAT_KHAU_NAY';

  hom_nay    date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  -- Khung 30 phút kế tiếp, để lịch "hôm nay" luôn còn ở phía trước.
  ke_tiep    timestamp := date_trunc('hour', now() at time zone 'Asia/Ho_Chi_Minh')
                          + case when extract(minute from now()) < 30 then interval '30 minutes' else interval '1 hour' end;
  quan_tri   uuid;
  r          record;
  uid        uuid;
  bs         public.doctors;
  bn         uuid;
  khung      bigint;
  lich       bigint;
  khoan      bigint;
  luc        timestamp;
  bat_dau    timestamptz;
begin
  if mat_khau like 'DOI_MAT_KHAU%' then
    raise exception 'Chưa đặt mật khẩu: hãy sửa dòng mat_khau ở đầu file. Không có gì được thêm.';
  end if;
  if length(mat_khau) < 12 or octet_length(mat_khau) > 72 then
    raise exception 'Mật khẩu ở dòng mat_khau dài % ký tự, cần từ 12 đến 72. Không có gì được thêm.', length(mat_khau);
  end if;
  if exists (select 1 from auth.users where email in ('bacsi.hung@example.com', 'benhnhan.an@example.com')) then
    raise exception 'Dữ liệu mẫu đã có sẵn. Không có gì được thêm.';
  end if;

  -- 1. Tài khoản đăng nhập. Hồ sơ (profiles) do trigger on_auth_user_created tự tạo.
  for r in
    select * from (values
      ('quantri@example.com',        'Quản Trị Mẫu',       '0000000000', date '1985-01-15', 'other',  '',                                  'admin'),
      ('bacsi.hung@example.com',     'BS. Nguyễn Văn Hùng',    '0000000001', date '1978-04-12', 'male',   '',                                  'doctor'),
      ('bacsi.ngoc@example.com',     'BS. Trần Thị Bích Ngọc', '0000000002', date '1983-09-03', 'female', '',                                  'doctor'),
      ('bacsi.khang@example.com',    'BS. Lê Minh Khang',      '0000000003', date '1980-11-21', 'male',   '',                                  'doctor'),
      ('bacsi.lan@example.com',      'BS. Phạm Thu Lan',       '0000000004', date '1987-06-30', 'female', '',                                  'doctor'),
      ('benhnhan.an@example.com',    'Nguyễn Minh An',     '0000000011', date '1996-02-18', 'female', 'Quận 3, TP. Hồ Chí Minh',           'patient'),
      ('benhnhan.binh@example.com',  'Trần Quốc Bình',     '0000000012', date '1988-07-07', 'male',   'Quận 1, TP. Hồ Chí Minh',           'patient'),
      ('benhnhan.cuc@example.com',   'Lê Thị Cúc',         '0000000013', date '1948-03-25', 'female', 'Quận Bình Thạnh, TP. Hồ Chí Minh',  'patient'),
      ('benhnhan.dung@example.com',  'Phạm Anh Dũng',      '0000000014', date '1972-12-01', 'male',   'TP. Thủ Đức, TP. Hồ Chí Minh',      'patient'),
      ('benhnhan.giang@example.com', 'Võ Hương Giang',     '0000000015', date '2001-10-10', 'female', 'Quận 7, TP. Hồ Chí Minh',           'patient')
    ) as t(email, ten, sdt, ngay_sinh, gioi_tinh, dia_chi, vai_tro)
  loop
    -- Chỉ tạo quản trị viên mẫu khi project chưa có quản trị viên nào.
    continue when r.vai_tro = 'admin' and exists (select 1 from public.profiles where role = 'admin');
    uid := gen_random_uuid();
    -- Các cột token phải là chuỗi rỗng: để NULL thì Supabase Auth báo lỗi khi đăng nhập.
    insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', r.email,
      crypt(mat_khau, gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', r.ten, 'phone', r.sdt, 'date_of_birth', r.ngay_sinh, 'gender', r.gioi_tinh),
      now(), now(), '', '', '', '', '', '', '', '');
    insert into auth.identities(id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text, 'email',
      jsonb_build_object('sub', uid::text, 'email', r.email, 'email_verified', true, 'phone_verified', false),
      now(), now(), now());
    update public.profiles set role = r.vai_tro::public.user_role, address = nullif(r.dia_chi, '') where id = uid;
  end loop;
  select id into quan_tri from public.profiles where role = 'admin' order by created_at limit 1;

  -- 2. Chuyên khoa, bác sĩ, bảng giá dịch vụ
  insert into public.specialties(name, description) values
    ('Nội tổng quát', 'Khám tổng quát, cảm sốt, theo dõi bệnh mạn tính'),
    ('Tim mạch',      'Tăng huyết áp, đau ngực, rối loạn nhịp tim'),
    ('Nhi khoa',      'Khám và theo dõi sức khỏe trẻ em'),
    ('Da liễu',       'Mụn, dị ứng, viêm da, nấm da')
  on conflict (name) do nothing;

  insert into public.doctors(profile_id, specialty_id, bio, room, years_experience, consultation_fee)
  select p.id, s.id, t.gioi_thieu, t.phong, t.nam, t.gia
  from (values
    ('bacsi.hung@example.com',  'Nội tổng quát', 'Khám nội tổng quát, tư vấn tăng huyết áp và đái tháo đường.', 'P.105', 18, 250000),
    ('bacsi.ngoc@example.com',  'Tim mạch',      'Chuyên khám và theo dõi bệnh tim mạch ở người lớn.',          'P.201', 12, 350000),
    ('bacsi.khang@example.com', 'Nhi khoa',      'Khám trẻ em, tư vấn dinh dưỡng và tiêm chủng.',               'P.108', 15, 300000),
    ('bacsi.lan@example.com',   'Da liễu',       'Điều trị mụn, viêm da cơ địa và dị ứng.',                     'P.203',  9, 280000)
  ) as t(email, khoa, gioi_thieu, phong, nam, gia)
  join public.profiles p on p.email = t.email
  join public.specialties s on s.name = t.khoa;

  insert into public.medical_services(name, description, price) values
    ('Siêu âm ổ bụng',            'Nhịn ăn 6 giờ trước khi làm',  250000),
    ('Xét nghiệm máu tổng quát',  'Có kết quả sau khoảng 1 giờ',  180000),
    ('Chụp X-quang ngực',         '',                             200000),
    ('Điện tâm đồ',               '',                             120000)
  on conflict (lower(name)) do nothing;

  -- 3. Khung giờ trống: 14 ngày tới, trừ Chủ nhật, sáng 08:00–11:30 và chiều 13:30–17:00
  insert into public.time_slots(doctor_id, slot_date, start_time, end_time)
  select d.id, g.ngay::date, g.ngay::time, (g.ngay + interval '30 minutes')::time
  from public.doctors d
  join public.profiles p on p.id = d.profile_id and p.email like 'bacsi.%@example.com'
  cross join generate_series(hom_nay::timestamp, hom_nay + interval '14 days 23 hours', interval '30 minutes') as g(ngay)
  where g.ngay >= ke_tiep and extract(dow from g.ngay) <> 0
    and (g.ngay::time between time '08:00' and time '11:00' or g.ngay::time between time '13:30' and time '16:30');

  -- 4. Lịch hẹn. "ngay" là số ngày so với hôm nay; ngày 0 dùng khung giờ kế tiếp (gio = thứ tự khung).
  for r in
    select * from (values
      ('hung',  'an',    -9, '08:30', 'completed', 'Ho và sốt nhẹ 3 ngày',             'Viêm họng cấp. Nghỉ ngơi, uống nhiều nước.',       '',                         'cash'),
      ('ngoc',  'cuc',   -6, '09:00', 'completed', 'Chóng mặt, huyết áp cao',          'Tăng huyết áp độ 1. Theo dõi huyết áp mỗi sáng.',  '',                         'bank_transfer'),
      ('hung',  'dung',  -4, '14:00', 'completed', 'Đau bụng âm ỉ sau ăn',             'Viêm dạ dày nhẹ. Siêu âm chưa thấy bất thường.',   '',                         'cash'),
      ('lan',   'giang', -3, '10:00', 'cancelled', 'Nổi mẩn đỏ ở tay',                 '',                                                 'Có việc bận đột xuất',     ''),
      ('khang', 'binh',  -2, '08:00', 'no_show',   'Khám sức khỏe cho bé',             '',                                                 '',                         ''),
      ('hung',  'cuc',    0, '0',     'arrived',   'Đau khớp gối',                     '',                                                 '',                         ''),
      ('hung',  'an',     0, '1',     'confirmed', 'Tái khám viêm họng',               '',                                                 '',                         ''),
      ('ngoc',  'binh',   0, '2',     'confirmed', 'Đau tức ngực khi leo cầu thang',   '',                                                 '',                         ''),
      ('ngoc',  'an',     3, '09:00', 'confirmed', 'Hồi hộp, tim đập nhanh',           '',                                                 '',                         ''),
      ('lan',   'giang',  4, '14:30', 'pending',   'Nổi mụn nhiều ở trán',             '',                                                 '',                         ''),
      ('khang', 'binh',   5, '10:30', 'pending',   'Bé biếng ăn, tư vấn dinh dưỡng',   '',                                                 '',                         ''),
      ('hung',  'dung',   6, '08:00', 'pending',   'Tái khám dạ dày',                  '',                                                 '',                         ''),
      ('ngoc',  'cuc',    8, '09:30', 'confirmed', 'Tái khám huyết áp',                '',                                                 '',                         '')
    ) as t(bac_si, benh_nhan, ngay, gio, trang_thai, ly_do, ghi_chu, ly_do_huy, cach_tra)
  loop
    if r.ngay = 0 then
      luc := ke_tiep + r.gio::integer * interval '30 minutes';
      -- Chạy lúc gần nửa đêm thì hôm nay không còn khung giờ nào.
      continue when luc::date <> hom_nay or luc::time > time '23:00';
    else
      luc := (hom_nay + r.ngay) + r.gio::time;
      if extract(dow from luc) = 0 then luc := luc + sign(r.ngay) * interval '1 day'; end if;
    end if;
    bat_dau := luc at time zone 'Asia/Ho_Chi_Minh';
    select d.* into strict bs from public.doctors d join public.profiles p on p.id = d.profile_id where p.email = 'bacsi.' || r.bac_si || '@example.com';
    select id into strict bn from public.profiles where email = 'benhnhan.' || r.benh_nhan || '@example.com';
    insert into public.time_slots(doctor_id, slot_date, start_time, end_time)
    values (bs.id, luc::date, luc::time, (luc + interval '30 minutes')::time) on conflict (doctor_id, slot_date, start_time) do nothing;
    select id into strict khung from public.time_slots where doctor_id = bs.id and slot_date = luc::date and start_time = luc::time;

    insert into public.appointments(patient_id, doctor_id, slot_id, status, reason, doctor_note, cancel_reason, created_at, updated_at,
      checked_in_at, started_at, completed_at)
    values (bn, bs.id, khung, (case when r.trang_thai = 'arrived' then 'confirmed' else r.trang_thai end)::public.appointment_status,
      r.ly_do, nullif(r.ghi_chu, ''), nullif(r.ly_do_huy, ''), least(now(), bat_dau) - interval '2 days', least(now(), bat_dau),
      case when r.trang_thai = 'completed' then bat_dau - interval '10 minutes' end,
      case when r.trang_thai = 'completed' then bat_dau end,
      case when r.trang_thai = 'completed' then bat_dau + interval '20 minutes' end)
    returning id into lich;
    -- Lượt khám trong hàng chờ được tính lúc cập nhật giờ đến.
    if r.trang_thai = 'arrived' then update public.appointments set checked_in_at = now() where id = lich; end if;
    if r.ngay < 0 then update public.appointment_events set created_at = bat_dau where appointment_id = lich; end if;

    if r.trang_thai = 'completed' then
      insert into public.payments(appointment_id, patient_id, amount, payment_type, status, method, paid_at, created_at, collected_by)
      values (lich, bn, bs.consultation_fee, 'consultation', 'paid', r.cach_tra, bat_dau - interval '5 minutes', bat_dau - interval '10 minutes', quan_tri);
      update public.appointments set payment_status = 'paid', fee_paid_at = bat_dau - interval '5 minutes' where id = lich;

      -- Đơn thuốc và tái khám đi qua hàm của app, thay mặt bác sĩ khám.
      perform set_config('request.jwt.claims', jsonb_build_object('sub', bs.profile_id, 'aal', 'aal1', 'role', 'authenticated')::text, true);
      if r.bac_si = 'ngoc' then
        perform public.app_create_prescription(lich, 'Tăng huyết áp độ 1', 'Uống thuốc đúng giờ, hạn chế ăn mặn.',
          '[{"medication_name":"Amlodipine","strength":"5 mg","dosage":"1 viên","intake_times":["07:30"],"duration_days":30,"instructions":"Uống sau ăn sáng"},
            {"medication_name":"Vitamin B1","strength":"100 mg","dosage":"1 viên","intake_times":["07:30","19:30"],"duration_days":14,"instructions":"Uống sau ăn"}]'::jsonb);
        perform public.app_create_follow_up(lich, hom_nay + 14, 'Kiểm tra lại huyết áp');
      elsif r.benh_nhan = 'dung' then
        perform public.app_create_prescription(lich, 'Viêm dạ dày nhẹ', 'Ăn đúng bữa, tránh đồ cay và rượu bia.',
          '[{"medication_name":"Omeprazole","strength":"20 mg","dosage":"1 viên","intake_times":["07:00"],"duration_days":14,"instructions":"Uống trước ăn sáng 30 phút"}]'::jsonb);
      end if;
      perform set_config('request.jwt.claims', '', true);

      if r.benh_nhan = 'dung' then
        -- Ca có dịch vụ kỹ thuật: bác sĩ chỉ định, bệnh nhân đồng ý, trả tiền rồi mới làm.
        insert into public.payments(appointment_id, patient_id, amount, payment_type, status, method, paid_at, created_at, collected_by)
        select lich, bn, price, 'service', 'paid', 'cash', bat_dau + interval '8 minutes', bat_dau + interval '6 minutes', quan_tri
        from public.medical_services where lower(name) = lower('Siêu âm ổ bụng') returning id into khoan;
        insert into public.service_orders(appointment_id, patient_id, doctor_id, service_id, name, price, status, payment_id,
          paid_at, decided_by, decided_at, done_at, created_at)
        select lich, bn, bs.id, id, name, price, 'done', khoan, bat_dau + interval '8 minutes', bn, bat_dau + interval '6 minutes',
          bat_dau + interval '15 minutes', bat_dau + interval '5 minutes'
        from public.medical_services where lower(name) = lower('Siêu âm ổ bụng');
      end if;
    end if;
  end loop;
end $$;

commit;

-- Kết quả: danh sách tài khoản mẫu (dùng chung mật khẩu bạn vừa đặt) và số lịch hẹn của từng người.
select p.role as vai_tro, p.full_name as ho_ten, p.email,
  (select count(*) from public.appointments a left join public.doctors d on d.id = a.doctor_id
   where a.patient_id = p.id or d.profile_id = p.id) as so_lich_hen
from public.profiles p
where p.email like '%@example.com'
order by p.role, p.email;
