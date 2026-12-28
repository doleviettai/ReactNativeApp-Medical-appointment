-- =====================================================================
-- KIỂM THỬ LUỒNG TIỀN — chạy trong SQL Editor, sau bản 02_app_features.sql mới nhất.
--
-- File này LUÔN kết thúc bằng một thông báo lỗi màu đỏ. Đó là chủ ý: lỗi làm mọi dữ liệu thử được hoàn tác,
-- không có gì thay đổi trong project. Hãy đọc dòng đầu của thông báo:
--   KẾT QUẢ: ĐẠT 30/30   → luồng tiền chạy đúng.
--   KẾT QUẢ: HỎNG ...    → có trường hợp sai, tên các trường hợp nằm ngay sau đó.
--   DỪNG GIỮA CHỪNG ...  → một bước báo lỗi ngoài dự kiến, thường do chưa chạy lại 02_app_features.sql.
--
-- Mã của khoản thu, lịch hẹn tiếp theo có thể nhảy vài số. Điều này không ảnh hưởng gì.
-- =====================================================================
do $kiem_thu$
declare
  gia       constant integer := 200000;
  tai_khoan constant text := '9990001112223';
  goc       text := current_user;
  buoc      text := 'chuẩn bị';
  dem       text := replace(gen_random_uuid()::text, '-', '');
  ngay      date := (now() at time zone 'Asia/Ho_Chi_Minh')::date + 10;
  luc       text := to_char((now() at time zone 'Asia/Ho_Chi_Minh') - interval '20 minutes', 'YYYY-MM-DD HH24:MI:SS');
  admin_id  uuid := gen_random_uuid();
  bacsi_id  uuid := gen_random_uuid();
  benh_id   uuid := gen_random_uuid();
  bs        uuid;
  khoa      bigint;
  khung     bigint[];
  dich_vu   bigint;
  lich      bigint;
  a         public.appointments;
  p         public.payments;
  b         public.bank_transactions;
  s         public.payment_settings;
  tra_loi   text;
  kq        jsonb;
  loi       text;
  tong      integer;
  dat       integer;
  hong      text;
begin
  if to_regprocedure('public.app_bank_sync(text,jsonb)') is null then
    raise exception 'chưa chạy bản 02_app_features.sql mới nhất';
  end if;
  create temp table kiem_thu_kq(ten text, dung boolean) on commit drop;

  -- ---------- hàm phụ, tự biến mất khi hoàn tác ----------
  execute $f$ create function pg_temp.kiem(ten text, dung boolean) returns void language sql as
    'insert into pg_temp.kiem_thu_kq values ($1, coalesce($2, false))' $f$;
  -- Đóng vai một người dùng đang đăng nhập (null = máy chủ).
  execute $f$ create function pg_temp.la(uid uuid) returns void language plpgsql as $x$ begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', case when uid is null then '{"role":"service_role"}'
      else json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text end, true);
  end $x$ $f$;
  -- SePay báo tiền vào, với đúng quyền của hàm sepay-webhook.
  execute $f$ create function pg_temp.sepay(goc text, tx jsonb) returns text language plpgsql as $x$
    declare tra_loi text;
    begin
      perform pg_temp.la(null);
      perform set_config('role', 'service_role', true);
      tra_loi := public.app_bank_transaction('sepay_test', tx);
      perform set_config('role', goc, true);
      return tra_loi;
    end $x$ $f$;
  -- Lấy bù qua API, với đúng quyền của hàm sepay-sync.
  execute $f$ create function pg_temp.lay_bu(goc text, ds jsonb) returns jsonb language plpgsql as $x$
    declare tra_loi jsonb;
    begin
      perform pg_temp.la(null);
      perform set_config('role', 'service_role', true);
      tra_loi := public.app_bank_sync('sepay_test', ds);
      perform set_config('role', goc, true);
      return tra_loi;
    end $x$ $f$;
  -- Bệnh nhân đặt lịch và chọn trả trước toàn bộ; trả về mã lịch hẹn.
  execute $f$ create function pg_temp.dat_lich(benh uuid, khung bigint) returns bigint language plpgsql as $x$
    declare ma bigint;
    begin
      perform pg_temp.la(benh);
      ma := public.app_book_appointment(khung, 'Kiểm thử thanh toán', null, null, 'full');
      perform pg_temp.la(null);
      return ma;
    end $x$ $f$;

  -- ---------- dữ liệu thử ----------
  perform pg_temp.la(null);
  insert into auth.users(instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  select '00000000-0000-0000-0000-000000000000', t.id, 'authenticated', 'authenticated', t.ten || '.' || dem || '@example.com', '{}'::jsonb,
         jsonb_build_object('full_name', 'Kiểm thử ' || t.ten, 'phone', '0000000099', 'date_of_birth', '1990-01-01', 'gender', 'other'), now(), now()
  from (values (admin_id, 'quantri'), (bacsi_id, 'bacsi'), (benh_id, 'benhnhan')) as t(id, ten);
  update public.profiles set role = 'admin' where id = admin_id;
  update public.profiles set role = 'doctor' where id = bacsi_id;
  insert into public.specialties(name) values ('Kiểm thử ' || dem) returning id into khoa;
  insert into public.doctors(profile_id, specialty_id, consultation_fee) values (bacsi_id, khoa, gia) returning id into bs;
  with moi as (
    insert into public.time_slots(doctor_id, slot_date, start_time, end_time)
    select bs, ngay, time '07:00' + n * interval '30 minutes', time '07:30' + n * interval '30 minutes' from generate_series(0, 15) n
    returning id)
  select array_agg(id order by id) into khung from moi;
  insert into public.medical_services(name, price) values ('Kiểm thử ' || dem, 120000) returning id into dich_vu;

  buoc := 'lưu tài khoản nhận tiền';
  perform pg_temp.la(admin_id);
  perform public.app_admin_save_payment_settings('970422', 'MB Bank', tai_khoan, 'KIEM THU');
  begin
    perform public.app_admin_set_auto_confirm(true); loi := '';
  exception when others then loi := sqlerrm; end;
  perform pg_temp.kiem('Chưa có tín hiệu thì không bật được tự động xác nhận', loi = 'ACTION_NOT_ALLOWED');
  begin
    perform public.app_admin_bank_sync_start(); loi := '';
  exception when others then loi := sqlerrm; end;
  perform pg_temp.kiem('Chưa nối SePay thì không tìm giao dịch bị lỡ', loi = 'BANK_SYNC_OFF');

  -- ---------- 1. Tài khoản khác ----------
  buoc := 'tài khoản khác';
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '1', 'amount', '50000', 'account', '111', 'content', 'mua ca phe', 'reference', dem || '1', 'time', luc));
  select * into s from public.payment_settings where id = 'default';
  perform pg_temp.kiem('Tiền vào tài khoản khác, không có mã: bỏ qua', tra_loi = 'ignored' and not exists (select 1 from public.bank_transactions where reference_code = dem || '1'));
  perform pg_temp.kiem('Tài khoản khác không được tính là đã kết nối', s.gateway_last_at is null and s.gateway_since is null);
  lich := pg_temp.dat_lich(benh_id, khung[1]);
  select * into p from public.payments where appointment_id = lich;
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '2', 'amount', gia::text, 'account', '111', 'content', public.app_transfer_code(p.id), 'reference', dem || '2', 'time', luc));
  select * into b from public.bank_transactions where reference_code = dem || '2';
  select * into p from public.payments where id = p.id;
  perform pg_temp.kiem('Đúng mã nhưng vào tài khoản khác: chờ quản trị viên', tra_loi = 'review' and b.reason = 'other_account' and p.status = 'pending' and p.reported_at is not null);

  -- ---------- 2. Đúng mã, đúng tiền ----------
  buoc := 'đúng mã, đúng tiền';
  lich := pg_temp.dat_lich(benh_id, khung[2]);
  select * into p from public.payments where appointment_id = lich;
  perform pg_temp.kiem('Đặt lịch trả trước: giữ chỗ và có khoản cần thu', p.status = 'pending' and p.amount = gia
    and (select status = 'pending' and hold_expires_at is not null from public.appointments where id = lich));
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '3', 'amount', gia::text, 'account', tai_khoan,
    'content', 'MBVCB.77.' || public.app_transfer_code(p.id) || '.CT tu 0123', 'reference', dem || '3', 'time', luc));
  select * into p from public.payments where id = p.id;
  select * into a from public.appointments where id = lich;
  select * into s from public.payment_settings where id = 'default';
  perform pg_temp.kiem('Đúng mã, đúng tiền: khoản thu đã trả', tra_loi = 'matched' and p.status = 'paid' and p.refund_due = 0);
  perform pg_temp.kiem('Đúng mã, đúng tiền: lịch tự xác nhận', a.status = 'confirmed' and a.payment_status = 'paid' and a.hold_expires_at is null);
  perform pg_temp.kiem('Bệnh nhân và bác sĩ nhận được thông báo', (select count(*) = 2 from public.notifications where dedupe_key = 'paid-' || p.id));
  perform pg_temp.kiem('Ghi nhận đã kết nối, và là tiền giả', s.gateway_last_at is not null and s.gateway_since is not null and s.gateway_test);

  -- ---------- 3. Gửi lại, lấy bù khoản đã có ----------
  buoc := 'gửi trùng';
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '3', 'amount', gia::text, 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '3', 'time', luc));
  perform pg_temp.kiem('SePay gửi lại cùng giao dịch: không ghi hai lần', tra_loi = 'duplicate');
  kq := pg_temp.lay_bu(goc, jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'amount', gia::text, 'account', tai_khoan,
    'content', 'MBVCB.77.' || public.app_transfer_code(p.id) || '.CT tu 0123', 'reference', dem || '3', 'time', luc)));
  perform pg_temp.kiem('Webhook rồi lấy bù: không ghi hai lần', kq = '{"added":0,"matched":0,"failed":0}'::jsonb
    and (select count(*) = 1 from public.bank_transactions where payment_id = p.id));
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '4', 'amount', gia::text, 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '4', 'time', luc));
  perform pg_temp.kiem('Chuyển lần hai cho khoản đã trả: chờ quản trị viên', tra_loi = 'review' and (select reason = 'already_paid' from public.bank_transactions where reference_code = dem || '4'));

  -- ---------- 4. Sai số tiền ----------
  buoc := 'sai số tiền';
  lich := pg_temp.dat_lich(benh_id, khung[3]);
  select * into p from public.payments where appointment_id = lich;
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '5', 'amount', '150000', 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '5', 'time', luc));
  update public.appointments set hold_expires_at = now() - interval '1 hour' where id = lich;
  perform pg_temp.la(benh_id);
  perform public.app_release_expired_holds();
  select * into a from public.appointments where id = lich;
  perform pg_temp.kiem('Sai số tiền: chưa xác nhận nhưng vẫn giữ chỗ', tra_loi = 'review' and a.status = 'pending');
  select * into b from public.bank_transactions where reference_code = dem || '5';
  perform pg_temp.la(admin_id);
  perform public.app_admin_resolve_bank_transaction(b.id, 'accept', p.id);
  select * into a from public.appointments where id = lich;
  perform pg_temp.kiem('Ghi nhận khoản thiếu: xác nhận lịch, còn thu tại quầy', a.status = 'confirmed' and a.payment_status = 'deposit_paid' and public.app_fee_left(a) = 50000);
  begin
    perform public.app_admin_resolve_bank_transaction(b.id, 'accept', p.id); loi := '';
  exception when others then loi := sqlerrm; end;
  perform pg_temp.kiem('Không ghi nhận được một giao dịch hai lần', loi = 'STATE_CHANGED');

  -- ---------- 5. Không có mã, chuyển thừa ----------
  buoc := 'không có mã';
  lich := pg_temp.dat_lich(benh_id, khung[4]);
  select * into p from public.payments where appointment_id = lich;
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '6', 'amount', '250000', 'account', tai_khoan, 'content', 'chuyen tien kham', 'reference', dem || '6', 'time', luc));
  select * into b from public.bank_transactions where reference_code = dem || '6';
  perform pg_temp.kiem('Không có mã: chờ quản trị viên', tra_loi = 'review' and b.reason = 'no_code' and b.payment_id is null);
  perform pg_temp.la(admin_id);
  perform public.app_admin_resolve_bank_transaction(b.id, 'accept', p.id);
  select * into p from public.payments where id = p.id;
  perform pg_temp.kiem('Ghi nhận khoản thừa: phần thừa vào Cần hoàn', p.status = 'paid' and p.amount = 250000 and p.refund_due = 50000 and p.refund_reason = 'overpaid');

  -- ---------- 6. Tiền đến sau khi hết giờ giữ chỗ ----------
  buoc := 'tiền đến muộn';
  lich := pg_temp.dat_lich(benh_id, khung[5]);
  select * into p from public.payments where appointment_id = lich;
  update public.appointments set hold_expires_at = now() - interval '10 minutes' where id = lich;
  perform pg_temp.la(benh_id);
  perform public.app_release_expired_holds();
  select * into a from public.appointments where id = lich;
  perform pg_temp.kiem('Hết giờ giữ chỗ mà chưa trả: trả lại khung giờ', a.status = 'cancelled' and not (select is_booked from public.time_slots where id = khung[5]));
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '7', 'amount', gia::text, 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '7', 'time', luc));
  select * into p from public.payments where id = p.id;
  select * into a from public.appointments where id = lich;
  perform pg_temp.kiem('Tiền đến muộn: hoàn đủ, lịch vẫn hủy', tra_loi = 'matched' and a.status = 'cancelled' and p.status = 'paid' and p.refund_due = gia and p.refund_reason = 'late_payment');

  -- ---------- 7. Lấy bù giao dịch bị lỡ ----------
  buoc := 'lấy bù';
  lich := pg_temp.dat_lich(benh_id, khung[6]);
  select * into p from public.payments where appointment_id = lich;
  kq := pg_temp.lay_bu(goc, jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'amount', '1000', 'account', tai_khoan, 'content', 'dong hong', 'reference', dem || '8', 'time', 'hôm qua'),
    jsonb_build_object('id', gen_random_uuid(), 'amount', gia::text, 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '9', 'time', luc),
    jsonb_build_object('id', gen_random_uuid(), 'amount', gia::text, 'account', tai_khoan, 'content', 'khong ma', 'reference', dem || '10', 'time', luc)));
  select * into a from public.appointments where id = lich;
  perform pg_temp.kiem('Lấy bù: ghi đủ khoản đúng, một dòng hỏng không chặn dòng khác', kq = '{"added":2,"matched":1,"failed":1}'::jsonb);
  perform pg_temp.kiem('Lấy bù: lịch được xác nhận, tính theo lúc chuyển tiền', a.status = 'confirmed' and a.payment_status = 'paid'
    and a.fee_paid_at = luc::timestamp at time zone 'Asia/Ho_Chi_Minh');
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '9', 'amount', gia::text, 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '9', 'time', luc));
  perform pg_temp.kiem('Lấy bù rồi SePay mới gửi lại: không ghi hai lần', tra_loi = 'duplicate' and (select refund_due = 0 from public.payments where id = p.id));

  buoc := 'bắt đầu tìm giao dịch';
  perform pg_temp.la(admin_id);
  update public.payment_settings set gateway_since = now() - interval '30 days', synced_at = null where id = 'default';
  kq := public.app_admin_bank_sync_start();
  perform pg_temp.kiem('Chỉ tìm trong 7 ngày gần nhất', (kq ->> 'from')::timestamp = date_trunc('second', (now() - interval '7 days') at time zone 'Asia/Ho_Chi_Minh'));
  begin
    perform public.app_admin_bank_sync_start(); loi := '';
  exception when others then loi := sqlerrm; end;
  perform pg_temp.kiem('Bấm tìm liên tiếp thì phải chờ', loi = 'TOO_MANY_REQUESTS');

  -- ---------- 8. Dịch vụ kỹ thuật ----------
  buoc := 'dịch vụ kỹ thuật';
  perform pg_temp.la(null);
  update public.appointments set checked_in_at = now(), started_at = now() where id = lich;
  perform pg_temp.la(bacsi_id);
  perform public.app_order_services(lich, array[dich_vu]);
  perform pg_temp.la(benh_id);
  perform public.app_decide_services(lich, (select array_agg(id) from public.service_orders where appointment_id = lich), '{}');
  select * into p from public.payments where appointment_id = lich and payment_type = 'service';
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '11', 'amount', '100000', 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '11', 'time', luc));
  select * into b from public.bank_transactions where reference_code = dem || '11';
  perform pg_temp.la(admin_id);
  begin
    perform public.app_admin_resolve_bank_transaction(b.id, 'accept', p.id); loi := '';
  exception when others then loi := sqlerrm; end;
  perform pg_temp.kiem('Dịch vụ trả thiếu: không ghi nhận được', p.amount = 120000 and tra_loi = 'review' and loi = 'VALIDATION');
  tra_loi := pg_temp.sepay(goc, jsonb_build_object('id', '12', 'amount', '120000', 'account', tai_khoan, 'content', public.app_transfer_code(p.id), 'reference', dem || '12', 'time', luc));
  perform pg_temp.kiem('Dịch vụ trả đủ: được phép làm', tra_loi = 'matched' and (select bool_and(paid_at is not null) from public.service_orders where appointment_id = lich));

  -- ---------- 9. Quyền ----------
  buoc := 'quyền';
  perform pg_temp.la(benh_id);
  perform set_config('role', 'authenticated', true);
  begin
    perform public.app_bank_transaction('sepay', '{"id":"99","amount":"1"}'); loi := '';
  exception when others then loi := sqlstate; end;
  begin
    perform public.app_bank_sync('sepay', '[]'); loi := loi || '';
  exception when others then loi := loi || sqlstate; end;
  begin
    perform public.app_settle_payment(p.id, 'cash'); loi := loi || '';
  exception when others then loi := loi || sqlstate; end;
  perform set_config('role', goc, true);
  perform pg_temp.kiem('Bệnh nhân không gọi được hàm nhận tiền', loi = '425014250142501');
  begin
    perform public.app_admin_bank_sync_start(); loi := '';
  exception when others then loi := sqlerrm; end;
  begin
    perform public.app_admin_resolve_bank_transaction(b.id, 'dismiss', null, 'thử'); loi := loi || '';
  exception when others then loi := loi || sqlerrm; end;
  perform pg_temp.kiem('Bệnh nhân không dùng được chức năng thu ngân', loi = 'FORBIDDENFORBIDDEN');

  -- ---------- 10. Đổi tài khoản ----------
  buoc := 'đổi tài khoản';
  perform pg_temp.la(admin_id);
  perform public.app_admin_set_auto_confirm(true);
  perform public.app_admin_save_payment_settings('970422', 'MB Bank', tai_khoan || '9', 'KIEM THU');
  select * into s from public.payment_settings where id = 'default';
  perform pg_temp.kiem('Đổi tài khoản: phải nối lại từ đầu', not s.auto_confirm and not s.gateway_test and s.gateway_last_at is null and s.gateway_since is null);

  -- ---------- kết quả ----------
  select count(*), count(*) filter (where dung), string_agg('- ' || ten, E'\n') filter (where not dung) into tong, dat, hong from pg_temp.kiem_thu_kq;
  if dat = tong then
    raise exception using errcode = 'KT000', message = format('KẾT QUẢ: ĐẠT %s/%s. Mọi dữ liệu thử đã được hoàn tác, đây không phải là lỗi.', dat, tong);
  end if;
  raise exception using errcode = 'KT000', message = format(E'KẾT QUẢ: HỎNG %s/%s. Dữ liệu thử đã được hoàn tác. Các trường hợp sai:\n%s', tong - dat, tong, hong);
exception
  when sqlstate 'KT000' then raise;
  when others then
    raise exception 'DỪNG GIỮA CHỪNG ở bước "%": % (%). Dữ liệu thử đã được hoàn tác.', buoc, sqlerrm, sqlstate;
end $kiem_thu$;
