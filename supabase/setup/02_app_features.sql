-- =====================================================================
-- BỔ SUNG CHO APP REACT NATIVE — chạy SAU 01_original_schema.sql
-- Chỉ thêm cột, bảng, hàm mới. Không xóa bảng/cột, không đổi kiểu dữ liệu của cấu trúc gốc.
-- Có thể chạy lại nhiều lần. Lỗi ở bất kỳ dòng nào thì toàn bộ được hoàn tác.
--
-- Thay thế supabase/migrations/20261225_001, 20261225_002 và 20261226_003 (các file đó dùng mã kiểu TEXT, không khớp
-- khóa uuid/bigint của cấu trúc gốc, và thiếu RLS cho đơn thuốc, thanh toán, thông báo, bản đồ).
-- =====================================================================
begin;

do $$
begin
  if to_regclass('public.appointment_events') is null then
    raise exception 'Hãy chạy 01_original_schema.sql trước.';
  end if;
  -- Hai file migration cũ tạo prescriptions.patient_id kiểu text: dừng lại thay vì trộn hai cấu trúc.
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='prescriptions' and column_name='patient_id' and data_type<>'uuid') then
    raise exception 'CSDL đã chạy migration 20261225_001 (mã kiểu text). Không có gì bị thay đổi; cần chuyển đổi các bảng đó trước.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. CHI NHÁNH
-- ---------------------------------------------------------------------
create table if not exists public.branches (
  id               text primary key default 'b-' || gen_random_uuid()::text,
  name             text not null check (length(trim(name)) between 1 and 200),
  address          text not null check (length(trim(address)) between 1 and 500),
  city             text not null default '',
  district         text not null default '',
  latitude         double precision check (latitude between -90 and 90),
  longitude        double precision check (longitude between -180 and 180),
  phone            text not null default '',
  emergency_phone  text not null default '',
  operating_hours  text not null default '',
  contact_email    text not null default '',
  is_active        boolean not null default true,
  location_version integer not null default 1,
  updated_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.branch_location_history (
  id              bigint generated always as identity primary key,
  branch_id       text not null references public.branches(id) on delete restrict,
  branch_name     text not null,
  changed_by      uuid references public.profiles(id) on delete set null,
  changed_by_name text not null default '',
  changed_at      timestamptz not null default now(),
  old_address     text not null default '',
  new_address     text not null,
  old_city        text not null default '',
  new_city        text not null default '',
  old_district    text not null default '',
  new_district    text not null default '',
  old_latitude    double precision,
  old_longitude   double precision,
  new_latitude    double precision not null,
  new_longitude   double precision not null,
  old_version     integer not null,
  new_version     integer not null,
  reason          text not null
);

-- ---------------------------------------------------------------------
-- 2. BÁC SĨ NGHỈ VÀ ĐIỀU PHỐI LỊCH
-- ---------------------------------------------------------------------
create table if not exists public.doctor_absences (
  id           bigint generated always as identity primary key,
  doctor_id    uuid not null references public.doctors(id) on delete cascade,
  branch_id    text references public.branches(id),
  absence_date date not null,
  session      text not null check (session in ('full_day','morning','afternoon')),
  reason       text not null check (length(trim(reason)) between 1 and 1000),
  status       text not null default 'active' check (status in ('active','reopened')),
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  reopened_by  uuid references public.profiles(id) on delete set null,
  reopened_at  timestamptz
);
create index if not exists idx_absences_doctor on public.doctor_absences(doctor_id, absence_date) where status='active';

create table if not exists public.reschedule_batches (
  id              bigint generated always as identity primary key,
  absence_id      bigint not null references public.doctor_absences(id) on delete cascade,
  executed_by     uuid references public.profiles(id) on delete set null,
  reason          text not null,
  total_count     integer not null default 0,
  succeeded_count integer not null default 0,
  failed_count    integer not null default 0,
  created_at      timestamptz not null default now()
);

create table if not exists public.reschedule_batch_items (
  id               bigint generated always as identity primary key,
  batch_id         bigint not null references public.reschedule_batches(id) on delete cascade,
  appointment_id   bigint not null,
  strategy         text not null check (strategy in ('reassign_doctor','change_slot','notify_patient_reselect','manual_handling')),
  before_doctor_id uuid,
  before_slot_id   bigint,
  after_doctor_id  uuid,
  after_slot_id    bigint,
  status           text not null check (status in ('pending','succeeded','failed','skipped')),
  error_code       text,
  updated_at       timestamptz not null default now()
);
create index if not exists idx_batch_items_batch on public.reschedule_batch_items(batch_id);

-- ---------------------------------------------------------------------
-- 3. CỘT BỔ SUNG CHO BẢNG GỐC
-- ---------------------------------------------------------------------
alter table public.doctors add column if not exists branch_id text references public.branches(id);

alter table public.time_slots add column if not exists branch_id text references public.branches(id);
alter table public.time_slots add column if not exists is_locked boolean not null default false;
-- Khung giờ ai cũng đọc được, nên không ghi lý do nghỉ thật của bác sĩ vào đây (xem doctor_absences.reason).
alter table public.time_slots add column if not exists locked_reason text not null default '';
alter table public.time_slots add column if not exists absence_id bigint references public.doctor_absences(id) on delete set null;

alter table public.appointments add column if not exists branch_id text references public.branches(id);
alter table public.appointments add column if not exists checkin_qr_token text;
alter table public.appointments add column if not exists checkin_qr_expires_at timestamptz;
alter table public.appointments add column if not exists payment_status text not null default 'unpaid';
alter table public.appointments add column if not exists needs_manual_reschedule boolean not null default false;
alter table public.appointments add column if not exists patient_reselect_required boolean not null default false;
alter table public.appointments add column if not exists follow_up_of_id bigint references public.appointments(id) on delete set null;
do $$ begin
  alter table public.appointments add constraint appointments_payment_status_chk
    check (payment_status in ('unpaid','deposit_paid','paid','refunded'));
exception when duplicate_object then null; end $$;
-- Phòng chờ: mức ưu tiên, lượt khám (chốt lúc tiếp nhận), tạm dừng chờ kết quả, số lần đổi lịch sát giờ.
alter table public.appointments add column if not exists priority text not null default 'normal';
alter table public.appointments add column if not exists priority_reason text not null default '';
alter table public.appointments add column if not exists queue_at timestamptz;
alter table public.appointments add column if not exists awaiting_results_at timestamptz;
alter table public.appointments add column if not exists awaiting_results_note text not null default '';
alter table public.appointments add column if not exists late_reschedule_count integer not null default 0;
do $$ begin
  alter table public.appointments add constraint appointments_priority_chk check (priority in ('normal','priority','emergency'));
exception when duplicate_object then null; end $$;
create unique index if not exists uq_appt_qr_token on public.appointments(checkin_qr_token);
-- Thanh toán: phí khám chốt lúc đặt lịch (bác sĩ đổi giá sau đó không ảnh hưởng), lúc tiền khám được gửi,
-- và hạn giữ chỗ 15 phút của lịch đang chờ trả trước.
alter table public.appointments add column if not exists fee_vnd numeric(12,0);
alter table public.appointments add column if not exists fee_paid_at timestamptz;
alter table public.appointments add column if not exists hold_expires_at timestamptz;
create index if not exists idx_appt_hold on public.appointments(hold_expires_at) where status='pending' and hold_expires_at is not null;

-- ---------------------------------------------------------------------
-- 4. ĐƠN THUỐC, NHẮC THUỐC, TÁI KHÁM
-- ---------------------------------------------------------------------
create table if not exists public.prescriptions (
  id             bigint generated always as identity primary key,
  appointment_id bigint not null references public.appointments(id) on delete restrict,
  patient_id     uuid not null references public.profiles(id) on delete cascade,
  doctor_id      uuid not null references public.doctors(id) on delete restrict,
  diagnosis      text not null default '',
  instructions   text not null default '',
  status         text not null default 'active' check (status in ('active','revised','cancelled')),
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()

  
);
create index if not exists idx_rx_patient on public.prescriptions(patient_id, created_at desc);
create index if not exists idx_rx_appointment on public.prescriptions(appointment_id);

-- Sửa đơn tạo dòng thuốc mới với version mới; dòng cũ được giữ để tra cứu.
create table if not exists public.prescription_items (
  id              bigint generated always as identity primary key,
  prescription_id bigint not null references public.prescriptions(id) on delete cascade,
  version         integer not null default 1,
  medication_name text not null check (length(trim(medication_name)) between 1 and 200),
  strength        text not null default '',
  dosage          text not null default '',
  times_per_day   integer not null check (times_per_day between 1 and 24),
  intake_times    text[] not null,
  duration_days   integer not null check (duration_days between 1 and 365),
  instructions    text not null default '',
  start_date      date not null,
  end_date        date not null
);
create index if not exists idx_rx_items_rx on public.prescription_items(prescription_id, version);

create table if not exists public.medication_reminders (
  id                   bigint generated always as identity primary key,
  prescription_id      bigint not null references public.prescriptions(id) on delete cascade,
  prescription_item_id bigint not null references public.prescription_items(id) on delete cascade,
  patient_id           uuid not null references public.profiles(id) on delete cascade,
  medication_name      text not null,
  dosage               text not null default '',
  scheduled_date       date not null,
  scheduled_time       text not null check (scheduled_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone             text not null default 'Asia/Ho_Chi_Minh',
  status               text not null default 'pending' check (status in ('pending','taken','missed','paused','cancelled')),
  taken_at             timestamptz,
  paused_at            timestamptz,
  updated_at           timestamptz not null default now(),
  unique (prescription_item_id, scheduled_date, scheduled_time)
);
create index if not exists idx_reminders_patient on public.medication_reminders(patient_id, scheduled_date, scheduled_time);

create table if not exists public.follow_ups (
  id                    bigint generated always as identity primary key,
  appointment_id        bigint not null references public.appointments(id) on delete cascade,
  patient_id            uuid not null references public.profiles(id) on delete cascade,
  doctor_id             uuid not null references public.doctors(id) on delete cascade,
  specialty_id          bigint not null references public.specialties(id),
  recommended_date      date not null,
  reminder_date         date not null,
  reason                text not null default '',
  status                text not null default 'pending' check (status in ('pending','booked','dismissed','cancelled')),
  booked_appointment_id bigint references public.appointments(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists idx_follow_ups_patient on public.follow_ups(patient_id, status);

-- ---------------------------------------------------------------------
-- 5. THANH TOÁN, CHÍNH SÁCH VẮNG MẶT, THÔNG BÁO, NHẬT KÝ
-- ---------------------------------------------------------------------
-- Một dòng payments là một khoản cần thu. App không ghi thẳng vào đây: bệnh nhân chỉ báo "đã chuyển khoản",
-- còn "đã nhận tiền" do quản trị viên xác nhận, hoặc SePay báo về (app_bank_transaction), đều qua app_settle_payment.
create table if not exists public.payments (
  id              bigint generated always as identity primary key,
  appointment_id  bigint not null references public.appointments(id) on delete restrict,
  patient_id      uuid not null references public.profiles(id) on delete restrict,
  amount          numeric(12,0) not null check (amount >= 0),
  refunded_amount numeric(12,0) not null default 0 check (refunded_amount >= 0 and refunded_amount <= amount),
  payment_type    text not null check (payment_type in ('deposit','consultation')),
  status          text not null default 'pending' check (status in ('pending','paid','failed','refunded')),
  method          text not null check (method in ('card','bank_transfer','cash','ewallet')),
  idempotency_key text not null unique,
  paid_at         timestamptz,
  refunded_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists idx_payments_appointment on public.payments(appointment_id);
create index if not exists idx_payments_patient on public.payments(patient_id);
alter table public.payments drop constraint if exists payments_payment_type_check;
alter table public.payments add constraint payments_payment_type_check check (payment_type in ('deposit','consultation','service'));
alter table public.payments alter column idempotency_key set default gen_random_uuid()::text;
alter table public.payments add column if not exists reported_at timestamptz;
alter table public.payments add column if not exists refund_due numeric(12,0) not null default 0;
alter table public.payments add column if not exists refund_reason text not null default '';
alter table public.payments add column if not exists refund_account text not null default '';
alter table public.payments add column if not exists collected_by uuid references public.profiles(id) on delete set null;
do $$ begin
  alter table public.payments add constraint payments_refund_due_chk check (refund_due >= 0 and refund_due <= amount - refunded_amount);
exception when duplicate_object then null; end $$;
create unique index if not exists uq_payments_open_fee on public.payments(appointment_id)
  where status='pending' and payment_type in ('deposit','consultation');

-- Bảng giá dịch vụ kỹ thuật (siêu âm, xét nghiệm...). Phòng khám tự nhập trong app.
create table if not exists public.medical_services (
  id          bigint generated always as identity primary key,
  name        text not null check (length(trim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 500),
  price       numeric(12,0) not null check (price between 0 and 1000000000),
  is_active   boolean not null default true,
  updated_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists uq_medical_services_name on public.medical_services(lower(name));

-- Dịch vụ bác sĩ chỉ định trong ca khám. Tên và giá chốt lúc chỉ định.
create table if not exists public.service_orders (
  id             bigint generated always as identity primary key,
  appointment_id bigint not null references public.appointments(id) on delete restrict,
  patient_id     uuid not null references public.profiles(id) on delete restrict,
  doctor_id      uuid not null references public.doctors(id) on delete restrict,
  service_id     bigint not null references public.medical_services(id) on delete restrict,
  name           text not null,
  price          numeric(12,0) not null check (price >= 0),
  status         text not null default 'proposed' check (status in ('proposed','accepted','declined','done','cancelled')),
  payment_id     bigint references public.payments(id) on delete set null,
  paid_at        timestamptz,
  decided_by     uuid references public.profiles(id) on delete set null,
  decided_at     timestamptz,
  done_at        timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_service_orders_appointment on public.service_orders(appointment_id);
create index if not exists idx_service_orders_patient on public.service_orders(patient_id);

-- Tài khoản ngân hàng nhận tiền. Để trống số tài khoản = tắt thanh toán trực tuyến.
create table if not exists public.payment_settings (
  id             text primary key default 'default' check (id = 'default'),
  bank_bin       text not null default '',
  bank_name      text not null default '',
  account_number text not null default '',
  account_name   text not null default '',
  updated_by     uuid references public.profiles(id) on delete set null,
  updated_at     timestamptz not null default now()
);
-- Tự động xác nhận qua SePay: công tắc, và lần cuối SePay gọi tới đúng chữ ký.
alter table public.payment_settings add column if not exists auto_confirm boolean not null default false;
alter table public.payment_settings add column if not exists gateway_last_at timestamptz;
-- Tín hiệu gần nhất là tiền giả của chế độ thử; tín hiệu đầu tiên của tài khoản hiện tại; lần tìm giao dịch bị lỡ gần nhất.
alter table public.payment_settings add column if not exists gateway_test boolean not null default false;
alter table public.payment_settings add column if not exists gateway_since timestamptz;
alter table public.payment_settings add column if not exists synced_at timestamptz;

-- Tiền vào tài khoản phòng khám do SePay báo (hàm sepay-webhook), hoặc lấy bù khi SePay không báo được (hàm sepay-sync).
-- 'sepay_test' là giao dịch giả của chế độ thử.
-- matched: đã ghi nhận cho một khoản thu; review: chờ quản trị viên xử lý; dismissed: đã xử lý bên ngoài app.
create table if not exists public.bank_transactions (
  id             bigint generated always as identity primary key,
  provider       text not null check (provider in ('sepay','sepay_test')),
  provider_tx_id text not null check (length(provider_tx_id) between 1 and 64),
  bank_name      text not null default '',
  account_number text not null default '',
  reference_code text not null default '',
  content        text not null default '',
  amount         numeric(12,0) not null check (amount > 0),
  transacted_at  timestamptz not null default now(),
  payment_id     bigint references public.payments(id) on delete set null,
  status         text not null default 'review' check (status in ('matched','review','dismissed')),
  reason         text not null default '' check (reason in ('','no_code','not_found','wrong_amount','already_paid','other_account')),
  note           text not null default '',
  resolved_by    uuid references public.profiles(id) on delete set null,
  resolved_at    timestamptz,
  created_at     timestamptz not null default now(),
  unique (provider, provider_tx_id)
);
create index if not exists idx_bank_transactions_payment on public.bank_transactions(payment_id);
alter table public.bank_transactions add column if not exists source text not null default 'webhook' check (source in ('webhook','sync'));

create table if not exists public.no_show_policies (
  id                         text primary key default 'default' check (id = 'default'),
  enabled                    boolean not null default false,
  no_show_threshold_count    integer not null default 2 check (no_show_threshold_count >= 1),
  no_show_threshold_rate     numeric not null default 0.25 check (no_show_threshold_rate between 0 and 1),
  deposit_amount_vnd         numeric(12,0) not null default 100000 check (deposit_amount_vnd >= 0),
  deposit_percent            numeric not null default 30 check (deposit_percent between 0 and 100),
  excuse_valid_cancellations boolean not null default true,
  updated_by                 uuid references public.profiles(id) on delete set null,
  updated_at                 timestamptz not null default now()
);

create table if not exists public.patient_risk_flags (
  patient_id      uuid primary key references public.profiles(id) on delete cascade,
  require_deposit boolean not null,
  reason          text not null,
  flagged_by      uuid references public.profiles(id) on delete set null,
  flagged_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.patient_risk_flag_history (
  id         bigint generated always as identity primary key,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  action     text not null check (action in ('flagged','unflagged')),
  reason     text not null,
  actor_id   uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  channel    text not null default 'in_app' check (channel in ('in_app','push','local','sync')),
  category   text not null,
  title      text not null,
  body       text not null,
  deep_link  text not null default '',
  dedupe_key text not null,
  read_at    timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index if not exists idx_notifications_user on public.notifications(user_id, created_at desc);

create table if not exists public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_role  text not null,
  action      text not null,
  entity_type text not null,
  entity_id   text not null,
  before_data jsonb,
  after_data  jsonb,
  reason      text not null default '',
  created_at  timestamptz not null default now()
);

-- Chống ghi trùng khi app gửi lại thao tác sau lúc mất mạng.
create table if not exists public.idempotency_keys (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  key         text not null check (length(key) between 1 and 200),
  operation   text not null,
  resource_id text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, key)
);

-- ---------------------------------------------------------------------
-- 6. PHÂN QUYỀN (RLS): app chỉ được đọc; mọi thao tác ghi đi qua hàm ở mục 8
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['branches','branch_location_history','doctor_absences','reschedule_batches',
    'reschedule_batch_items','prescriptions','prescription_items','medication_reminders','follow_ups','payments',
    'no_show_policies','patient_risk_flags','patient_risk_flag_history','notifications','audit_logs','idempotency_keys',
    'medical_services','service_orders','payment_settings','bank_transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists app_read on public.%I', t);
    if t <> 'idempotency_keys' then execute format('grant select on public.%I to authenticated', t); end if;
  end loop;
end $$;

create policy app_read on public.branches for select to authenticated
  using (public.has_required_aal() and (is_active or public.is_admin()));
create policy app_read on public.branch_location_history for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.doctor_absences for select to authenticated
  using (public.has_required_aal() and (doctor_id = public.current_doctor_id() or public.is_admin()));
create policy app_read on public.reschedule_batches for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.reschedule_batch_items for select to authenticated
  using (public.has_required_aal() and public.is_admin());
-- Dữ liệu y tế: chỉ bệnh nhân và bác sĩ kê đơn. Quản trị viên không đọc được đơn thuốc.
create policy app_read on public.prescriptions for select to authenticated
  using (public.has_required_aal() and (patient_id = auth.uid() or doctor_id = public.current_doctor_id()));
create policy app_read on public.prescription_items for select to authenticated
  using (public.has_required_aal() and exists (select 1 from public.prescriptions p where p.id = prescription_id
         and (p.patient_id = auth.uid() or p.doctor_id = public.current_doctor_id())));
create policy app_read on public.medication_reminders for select to authenticated
  using (public.has_required_aal() and (patient_id = auth.uid() or exists (
         select 1 from public.prescriptions p where p.id = prescription_id and p.doctor_id = public.current_doctor_id())));
create policy app_read on public.follow_ups for select to authenticated
  using (public.has_required_aal() and (patient_id = auth.uid() or doctor_id = public.current_doctor_id()));
create policy app_read on public.payments for select to authenticated
  using (public.has_required_aal() and (patient_id = auth.uid() or public.is_admin()));
create policy app_read on public.medical_services for select to authenticated
  using (public.has_required_aal() and (is_active or public.is_admin()));
create policy app_read on public.service_orders for select to authenticated
  using (public.has_required_aal() and (patient_id = auth.uid() or doctor_id = public.current_doctor_id() or public.is_admin()));
-- Bệnh nhân cần số tài khoản để chuyển khoản.
create policy app_read on public.payment_settings for select to authenticated
  using (public.has_required_aal());
create policy app_read on public.bank_transactions for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.no_show_policies for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.patient_risk_flags for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.patient_risk_flag_history for select to authenticated
  using (public.has_required_aal() and public.is_admin());
create policy app_read on public.notifications for select to authenticated
  using (public.has_required_aal() and user_id = auth.uid());
create policy app_read on public.audit_logs for select to authenticated
  using (public.has_required_aal() and public.is_admin());

-- ---------------------------------------------------------------------
-- 7. HÀM NỘI BỘ VÀ TRIGGER
-- Lỗi trả về là mã AppErrorCode của app (src/core/errors.ts), ví dụ SLOT_TAKEN.
-- ---------------------------------------------------------------------
create or replace function public.app_fail(p_code text) returns void language plpgsql set search_path='' as $$
begin raise exception '%', p_code using errcode='P0001'; end $$;

create or replace function public.app_require_admin() returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_admin() or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
end $$;

create or replace function public.app_require_doctor() returns uuid language plpgsql security definer set search_path='' as $$
declare doc uuid := public.current_doctor_id();
begin
  if doc is null or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  return doc;
end $$;

create or replace function public.app_require_patient() returns uuid language plpgsql security definer set search_path='' as $$
begin
  if not public.is_patient() or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  return auth.uid();
end $$;

create or replace function public.app_in_session(p_time time, p_session text) returns boolean
language sql immutable set search_path='' as $$
  select case p_session when 'full_day' then true when 'morning' then p_time < time '12:00' else p_time >= time '12:00' end;
$$;

create or replace function public.app_audit(p_role text, p_action text, p_type text, p_id text, p_before jsonb, p_after jsonb, p_reason text default '')
returns void language sql security definer set search_path='' as $$
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id,before_data,after_data,reason)
  values (auth.uid(),p_role,p_action,p_type,p_id,p_before,p_after,coalesce(trim(p_reason),''));
$$;

create or replace function public.app_notify(p_user uuid, p_category text, p_title text, p_body text, p_link text, p_dedupe text)
returns void language sql security definer set search_path='' as $$
  insert into public.notifications(user_id,category,title,body,deep_link,dedupe_key)
  values (p_user,p_category,p_title,p_body,p_link,p_dedupe) on conflict (user_id,dedupe_key) do nothing;
$$;

-- Khung giờ mới: lấy chi nhánh của bác sĩ, tự khóa nếu bác sĩ đang nghỉ buổi đó.
create or replace function public.app_prepare_slot() returns trigger
language plpgsql security definer set search_path='' as $$
declare ab bigint;
begin
  if new.branch_id is null then select d.branch_id into new.branch_id from public.doctors d where d.id=new.doctor_id; end if;
  select a.id into ab from public.doctor_absences a where a.doctor_id=new.doctor_id and a.absence_date=new.slot_date
    and a.status='active' and public.app_in_session(new.start_time,a.session) limit 1;
  new.is_locked := ab is not null;
  new.absence_id := ab;
  new.locked_reason := case when ab is null then '' else 'Bác sĩ nghỉ' end;
  return new;
end $$;
drop trigger if exists app_prepare_slot on public.time_slots;
create trigger app_prepare_slot before insert on public.time_slots for each row execute function public.app_prepare_slot();

create or replace function public.app_prepare_doctor() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.branch_id is null then
    select b.id into new.branch_id from public.branches b where b.is_active order by b.created_at, b.id limit 1;
  end if;
  return new;
end $$;
drop trigger if exists app_prepare_doctor on public.doctors;
create trigger app_prepare_doctor before insert on public.doctors for each row execute function public.app_prepare_doctor();

-- Cấu trúc gốc cho bệnh nhân INSERT thẳng vào appointments, nên các cột mới phải được bảo vệ:
-- không ai tự đặt "đã thanh toán" hay tự chọn mã QR. SECURITY INVOKER để current_user là vai trò gọi thật.
create or replace function public.app_guard_appointment_fields() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user not in ('anon','authenticated') then return new; end if;
  if tg_op='INSERT' then
    new.branch_id := null; new.checkin_qr_token := null; new.checkin_qr_expires_at := null;
    new.payment_status := 'unpaid'; new.needs_manual_reschedule := false;
    new.patient_reselect_required := false; new.follow_up_of_id := null;
    new.priority := 'normal'; new.priority_reason := ''; new.queue_at := null;
    new.awaiting_results_at := null; new.awaiting_results_note := ''; new.late_reschedule_count := 0;
    new.fee_vnd := null; new.fee_paid_at := null; new.hold_expires_at := null;
  elsif row(new.fee_vnd,new.fee_paid_at,new.hold_expires_at) is distinct from row(old.fee_vnd,old.fee_paid_at,old.hold_expires_at)
     or row(new.priority,new.priority_reason,new.queue_at,new.awaiting_results_at,new.awaiting_results_note,new.late_reschedule_count)
     is distinct from row(old.priority,old.priority_reason,old.queue_at,old.awaiting_results_at,old.awaiting_results_note,old.late_reschedule_count)
     or row(new.branch_id,new.checkin_qr_token,new.checkin_qr_expires_at,new.payment_status,new.needs_manual_reschedule,new.patient_reselect_required,new.follow_up_of_id)
     is distinct from row(old.branch_id,old.checkin_qr_token,old.checkin_qr_expires_at,old.payment_status,old.needs_manual_reschedule,old.patient_reselect_required,old.follow_up_of_id) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  return new;
end $$;
-- Trigger cùng thời điểm chạy theo thứ tự tên: a_... phải chạy trước app_prepare_appointment.
drop trigger if exists a_app_guard_fields on public.appointments;
create trigger a_app_guard_fields before insert or update on public.appointments
for each row execute function public.app_guard_appointment_fields();

-- Mọi đường đặt/đổi lịch (kể cả hàm của cấu trúc gốc) đều phải tôn trọng khóa lịch và chính sách đặt cọc.
create or replace function public.app_prepare_appointment() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.time_slots;
begin
  if tg_op='UPDATE' and new.slot_id is not distinct from old.slot_id then return new; end if;
  select * into s from public.time_slots where id=new.slot_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if s.is_locked then perform public.app_fail('SLOT_LOCKED'); end if;
  if auth.uid() is not null and (s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh' <= now() then
    perform public.app_fail('SLOT_PAST');
  end if;
  if tg_op='INSERT' and auth.uid() = new.patient_id
     and exists (select 1 from public.no_show_policies where enabled)
     and exists (select 1 from public.patient_risk_flags f where f.patient_id=new.patient_id and f.require_deposit) then
    -- Chỉ app_book_appointment với lựa chọn trả trước mới đi tiếp được (lịch được giữ chỗ, chưa xác nhận).
    if coalesce(current_setting('clinic.prepay',true),'')<>'1' then perform public.app_fail('DEPOSIT_REQUIRED'); end if;
  end if;
  -- Chốt phí khám lúc đặt. Đổi sang bác sĩ khác khi chưa trả tiền thì tính theo bác sĩ mới; đã trả thì giữ giá cũ.
  if tg_op='INSERT' then
    select consultation_fee into new.fee_vnd from public.doctors where id=new.doctor_id;
  elsif new.doctor_id is distinct from old.doctor_id and new.payment_status='unpaid'
     and not exists (select 1 from public.payments p where p.appointment_id=new.id and p.status='pending' and p.reported_at is not null) then
    select consultation_fee into new.fee_vnd from public.doctors where id=new.doctor_id;
  end if;
  new.branch_id := s.branch_id;
  if new.checkin_qr_token is null then new.checkin_qr_token := 'CC-' || replace(gen_random_uuid()::text,'-',''); end if;
  new.checkin_qr_expires_at := ((s.slot_date+s.end_time) at time zone 'Asia/Ho_Chi_Minh') + interval '30 minutes';
  new.patient_reselect_required := false;
  new.needs_manual_reschedule := false;
  return new;
end $$;
drop trigger if exists app_prepare_appointment on public.appointments;
create trigger app_prepare_appointment before insert or update of slot_id on public.appointments
for each row execute function public.app_prepare_appointment();

-- Cấu trúc gốc chỉ cho bệnh nhân HỦY lịch. Hàm kiểm tra gốc được giữ nguyên; nó chỉ được bỏ qua khi
-- app_reschedule_my_appointment (mục 8a) đang đổi lịch. App không tự đặt được biến này, và gọi thẳng
-- vào bảng thì current_user là 'authenticated' nên vẫn bị kiểm tra như cũ.
drop trigger if exists guard_appointment_identity on public.appointments;
create trigger guard_appointment_identity before insert or update on public.appointments for each row
when (not (current_user in ('postgres','supabase_admin') and coalesce(current_setting('clinic.patient_action',true),'')='reschedule'))
execute function public.guard_appointment_identity();

-- Lượt khám được chốt lúc tiếp nhận, dù tiếp nhận bằng app này hay web gốc (quy tắc: src/core/domain/queue-rules.ts):
--   đúng giờ, hoặc đã trả tiền trước giờ hẹn và trễ tối đa 15 phút -> giữ lượt theo giờ hẹn;
--   đến trễ -> xếp sau những người đã có mặt mà lượt của họ còn trong 30 phút tới.
create or replace function public.app_set_queue_turn() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.time_slots; start_at timestamptz; born date; years integer; ahead timestamptz;
begin
  if new.status='cancelled' and old.status<>'cancelled' and old.awaiting_results_at is not null then
    perform public.app_fail('ACTION_NOT_ALLOWED');
  end if;
  if new.status='confirmed' then new.hold_expires_at := null; end if;
  if new.checked_in_at is null or old.checked_in_at is not null then return new; end if;
  select * into s from public.time_slots where id=new.slot_id;
  start_at := (s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh';
  if date_trunc('minute',new.checked_in_at) <= start_at + (case when new.fee_paid_at <= start_at then interval '15 minutes' else interval '0' end) then
    new.queue_at := start_at;
  else
    -- Hai người đến trễ cùng lúc phải xếp hàng, nếu không sẽ trùng lượt.
    perform pg_advisory_xact_lock(hashtextextended('queue:'||new.doctor_id::text,0));
    select max(a.queue_at) into ahead from public.appointments a join public.time_slots o on o.id=a.slot_id
    where a.doctor_id=new.doctor_id and a.id<>new.id and o.slot_date=s.slot_date and a.status='confirmed'
      and a.checked_in_at is not null and a.started_at is null and a.awaiting_results_at is null
      and a.queue_at <= new.checked_in_at + interval '30 minutes';
    new.queue_at := greatest(new.checked_in_at,ahead) + interval '1 second';
  end if;
  if new.priority='normal' then
    select date_of_birth into born from public.profiles where id=new.patient_id;
    years := extract(year from age((now() at time zone 'Asia/Ho_Chi_Minh')::date,born));
    if years between 0 and 5 then new.priority := 'priority'; new.priority_reason := 'child';
    elsif years >= 75 then new.priority := 'priority'; new.priority_reason := 'elderly'; end if;
  end if;
  return new;
end $$;
drop trigger if exists app_set_queue_turn on public.appointments;
create trigger app_set_queue_turn before update on public.appointments
for each row execute function public.app_set_queue_turn();

-- Nhật ký gốc ghi mọi thay đổi của started_at là 'start'; gọi đúng tên khi tạm dừng và khám tiếp.
create or replace function public.app_name_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare a public.appointments;
begin
  if new.action<>'start' then return new; end if;
  select * into a from public.appointments where id=new.appointment_id;
  if a.started_at is null then new.action := 'await_results'; new.reason := nullif(a.awaiting_results_note,'');
  elsif a.awaiting_results_at is not null then new.action := 'resume'; end if;
  return new;
end $$;
drop trigger if exists app_name_event on public.appointment_events;
create trigger app_name_event before insert on public.appointment_events
for each row execute function public.app_name_event();

-- Thông báo trong app, sinh từ nhật ký lịch hẹn sẵn có của cấu trúc gốc.
create or replace function public.app_notify_from_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  s public.time_slots; doc_user uuid; doc_name text; patient_name text; at_text text; why text := ''; r record;
  by_patient boolean := new.actor_id is not distinct from new.patient_id;
begin
  if new.actor_id is null or new.action not in ('created','confirm','cancel','reschedule') then return null; end if;
  -- Bệnh nhân đang đứng tại quầy: không gửi "vui lòng đến trước 15 phút".
  if new.action='confirm' and coalesce(current_setting('clinic.at_reception',true),'')='1' then return null; end if;
  select * into s from public.time_slots where id=new.new_slot_id;
  select p.id, p.full_name into doc_user, doc_name from public.doctors d join public.profiles p on p.id=d.profile_id where d.id=new.doctor_id;
  select full_name into patient_name from public.profiles where id=new.patient_id;
  at_text := to_char(s.start_time,'HH24:MI') || ' ngày ' || to_char(s.slot_date,'DD/MM/YYYY');
  if nullif(trim(new.reason),'') is not null then why := ' Lý do: ' || trim(new.reason); end if;

  if by_patient then
    -- Lịch đang giữ chỗ chờ trả tiền: phòng khám chỉ được báo khi có tiền (app_report_transfer, app_settle_payment).
    if new.action in ('created','cancel') and (select hold_expires_at from public.appointments where id=new.appointment_id) is not null then return null; end if;
    for r in select doc_user as uid, '/doctor/appointment/' as link
             union select p.id, '/admin/appointment/' from public.profiles p where p.role='admin' loop
      if new.action='created' then
        perform public.app_notify(r.uid,'appointment_booked','Lịch hẹn mới cần xác nhận',
          patient_name || ' đặt khám lúc ' || at_text || '.', r.link || new.appointment_id, 'event-' || new.id);
      elsif new.action='cancel' then
        perform public.app_notify(r.uid,'appointment_cancelled','Bệnh nhân đã hủy lịch',
          patient_name || ' hủy lịch lúc ' || at_text || '.' || why, r.link || new.appointment_id, 'event-' || new.id);
      elsif new.action='reschedule' then
        perform public.app_notify(r.uid,'appointment_rescheduled','Bệnh nhân đã đổi lịch',
          patient_name || ' đổi sang ' || at_text || '.' || case when new.new_status='pending' then ' Cần xác nhận lại.' else '' end,
          r.link || new.appointment_id, 'event-' || new.id);
      end if;
    end loop;
    return null;
  end if;

  if new.action='created' then
    perform public.app_notify(new.patient_id,'appointment_booked','Phòng khám đã đặt lịch cho bạn',
      'Khám với ' || doc_name || ' lúc ' || at_text || '.','/client/appointments','event-' || new.id);
  elsif new.action='confirm' then
    perform public.app_notify(new.patient_id,'appointment_confirmed','Lịch hẹn đã được xác nhận',
      'Khám với ' || doc_name || ' lúc ' || at_text || '. Vui lòng đến trước 15 phút.','/client/appointments','event-' || new.id);
  elsif new.action='cancel' then
    perform public.app_notify(new.patient_id,'appointment_cancelled','Lịch hẹn đã bị hủy',
      'Lịch khám với ' || doc_name || ' lúc ' || at_text || ' đã bị hủy.' || why,'/client/appointments','event-' || new.id);
  else
    perform public.app_notify(new.patient_id,'appointment_rescheduled','Lịch hẹn đã được đổi',
      'Giờ khám mới: ' || at_text || ' với ' || doc_name || '.' || why,'/client/appointments','event-' || new.id);
  end if;
  if doc_user is distinct from new.actor_id and new.action in ('created','cancel','reschedule') then
    perform public.app_notify(doc_user,
      case new.action when 'created' then 'appointment_booked' when 'cancel' then 'appointment_cancelled' else 'appointment_rescheduled' end,
      case new.action when 'created' then 'Bạn có lịch hẹn mới' when 'cancel' then 'Phòng khám đã hủy một lịch hẹn' else 'Phòng khám đã đổi một lịch hẹn' end,
      patient_name || ' · ' || at_text || '.' || why,'/doctor/appointment/' || new.appointment_id,'event-' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists app_notify_from_event on public.appointment_events;
create trigger app_notify_from_event after insert on public.appointment_events
for each row execute function public.app_notify_from_event();

-- ---------------------------------------------------------------------
-- 8. HÀM CHO APP
-- ---------------------------------------------------------------------
-- 8a. Bệnh nhân
-- p_pay: 'later' = trả tại phòng khám (mặc định); 'full' = trả trước toàn bộ; 'deposit' = đặt cọc (chỉ khi phòng khám yêu cầu).
-- Trả trước: khung giờ được giữ 15 phút, nhận tiền xong lịch mới được xác nhận.
drop function if exists public.app_book_appointment(bigint,text,text,bigint);
create or replace function public.app_book_appointment(p_slot_id bigint, p_reason text, p_idempotency_key text default null, p_follow_up_id bigint default null, p_pay text default 'later')
returns bigint language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); s public.time_slots; f public.follow_ups; done text; result bigint; fee numeric; due numeric := 0; need jsonb;
begin
  if length(coalesce(p_reason,'')) > 1000 or p_pay is null or p_pay not in ('later','full','deposit') then perform public.app_fail('VALIDATION'); end if;
  -- Cùng khóa với guard_patient_appointment_time của cấu trúc gốc: hai lần bấm liên tiếp phải xếp hàng.
  perform pg_advisory_xact_lock(hashtextextended('patient:'||me::text,0));
  if p_idempotency_key is not null then
    select resource_id into done from public.idempotency_keys where user_id=me and key=p_idempotency_key and operation='book_appointment';
    if found then return done::bigint; end if;
  end if;
  if p_follow_up_id is not null then
    select * into f from public.follow_ups where id=p_follow_up_id and patient_id=me for update;
    if not found then perform public.app_fail('NOT_FOUND'); end if;
    if f.status<>'pending' then perform public.app_fail('STATE_CHANGED'); end if;
  end if;
  select * into s from public.time_slots where id=p_slot_id for update;
  if not found or not exists (select 1 from public.doctors d join public.profiles p on p.id=d.profile_id
                              where d.id=s.doctor_id and d.is_active and p.role='doctor') then
    perform public.app_fail('NOT_FOUND');
  end if;
  if s.is_locked then perform public.app_fail('SLOT_LOCKED'); end if;
  if (s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh' <= now() then perform public.app_fail('SLOT_PAST'); end if;
  if s.is_booked then
    -- Có thể khung này chỉ đang bị giữ chỗ quá hạn.
    if public.app_release_expired_holds()>0 then select * into s from public.time_slots where id=p_slot_id; end if;
    if s.is_booked then perform public.app_fail('SLOT_TAKEN'); end if;
  end if;
  if p_pay<>'later' then
    select consultation_fee into fee from public.doctors where id=s.doctor_id;
    need := public.app_my_deposit_requirement();
    if p_pay='deposit' and not (need->>'required')::boolean then perform public.app_fail('VALIDATION'); end if;
    due := case when p_pay='deposit' then least((need->>'depositAmountVnd')::numeric,fee) else fee end;
    if due>0 and not public.app_online_payment_on() then perform public.app_fail('ONLINE_PAYMENT_OFF'); end if;
  end if;
  if exists (select 1 from public.appointments a join public.time_slots o on o.id=a.slot_id
             where a.patient_id=me and a.status in ('pending','confirmed') and o.slot_date=s.slot_date
               and o.start_time<s.end_time and o.end_time>s.start_time) then
    perform public.app_fail('SELF_OVERLAP');
  end if;
  if p_pay<>'later' then perform set_config('clinic.prepay','1',true); end if;
  insert into public.appointments(patient_id,doctor_id,slot_id,status,reason,follow_up_of_id,hold_expires_at)
  values (me,s.doctor_id,s.id,'pending',nullif(trim(p_reason),''),f.appointment_id,
    case when due>0 then least(now()+interval '15 minutes',(s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh') end) returning id into result;
  perform set_config('clinic.prepay','',true);
  if due>0 then
    insert into public.payments(appointment_id,patient_id,amount,payment_type,method)
    values (result,me,due,case when due<fee then 'deposit' else 'consultation' end,'bank_transfer');
  end if;
  if f.id is not null then
    update public.follow_ups set status='booked',booked_appointment_id=result,updated_at=now() where id=f.id;
    delete from public.notifications where user_id=me and dedupe_key='follow-up-'||f.id;
  end if;
  if p_idempotency_key is not null then
    insert into public.idempotency_keys(user_id,key,operation,resource_id) values (me,p_idempotency_key,'book_appointment',result::text);
  end if;
  return result;
exception when unique_violation then
  raise exception 'SLOT_TAKEN' using errcode='P0001';
end $$;

create or replace function public.app_cancel_my_appointment(p_appointment_id bigint, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); a public.appointments;
begin
  select * into a from public.appointments where id=p_appointment_id and patient_id=me for update;
  if not found or a.status not in ('pending','confirmed') or a.started_at is not null then perform public.app_fail('STATE_CHANGED'); end if;
  update public.appointments set status='cancelled', cancel_reason=left(coalesce(nullif(trim(p_reason),''),'Bệnh nhân yêu cầu hủy lịch'),1000) where id=a.id;
end $$;

-- Đổi giờ khám. Trong 24 giờ trước giờ hẹn chỉ được đổi 1 lần; bác sĩ nghỉ thì không giới hạn và được chọn
-- bác sĩ khác cùng chuyên khoa. Lịch chưa trả tiền quay về "chờ xác nhận" vì phòng khám mới xác nhận giờ cũ.
create or replace function public.app_reschedule_my_appointment(p_appointment_id bigint, p_slot_id bigint)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); a public.appointments; cur public.time_slots; target public.time_slots; any_doctor boolean; late boolean := false; start_at timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('patient:'||me::text,0));
  select * into a from public.appointments where id=p_appointment_id and patient_id=me for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status not in ('pending','confirmed') or a.checked_in_at is not null or a.started_at is not null or a.hold_expires_at is not null then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  select * into cur from public.time_slots where id=a.slot_id;
  any_doctor := a.patient_reselect_required or a.needs_manual_reschedule or cur.is_locked;
  if not any_doctor then
    start_at := (cur.slot_date+cur.start_time) at time zone 'Asia/Ho_Chi_Minh';
    if start_at <= now() then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
    late := start_at <= now() + interval '24 hours';
    if late and a.late_reschedule_count >= 1 then perform public.app_fail('RESCHEDULE_LIMIT'); end if;
  end if;
  select * into target from public.time_slots where id=p_slot_id for update;
  if not found or target.id=a.slot_id or (target.doctor_id<>a.doctor_id and not any_doctor)
     or not exists (select 1 from public.doctors d join public.profiles p on p.id=d.profile_id join public.doctors mine on mine.id=a.doctor_id
                    where d.id=target.doctor_id and d.is_active and p.role='doctor' and d.specialty_id is not distinct from mine.specialty_id) then
    perform public.app_fail('NOT_FOUND');
  end if;
  if target.is_locked then perform public.app_fail('SLOT_LOCKED'); end if;
  if (target.slot_date+target.start_time) at time zone 'Asia/Ho_Chi_Minh' <= now() then perform public.app_fail('SLOT_PAST'); end if;
  if target.is_booked then perform public.app_fail('SLOT_TAKEN'); end if;
  if exists (select 1 from public.appointments o join public.time_slots s on s.id=o.slot_id
             where o.patient_id=me and o.id<>a.id and o.status in ('pending','confirmed') and s.slot_date=target.slot_date
               and s.start_time<target.end_time and s.end_time>target.start_time) then perform public.app_fail('SELF_OVERLAP'); end if;
  perform set_config('clinic.patient_action','reschedule',true);
  perform set_config('clinic.doctor_reason','',true);
  update public.appointments set slot_id=target.id, doctor_id=target.doctor_id, late_reschedule_count=late_reschedule_count+late::integer,
    status=case when status='confirmed' and payment_status='unpaid' then 'pending' else status end, updated_at=clock_timestamp() where id=a.id;
  perform set_config('clinic.patient_action','',true);
exception when unique_violation then
  raise exception 'SLOT_TAKEN' using errcode='P0001';
end $$;

-- Thứ tự gọi: cấp cứu (ai đến trước) -> nhóm ưu tiên theo luật -> theo lượt.
create or replace function public.app_queue_level(p_priority text) returns integer language sql immutable set search_path='' as $$
  select case p_priority when 'emergency' then 2 when 'priority' then 1 else 0 end;
$$;

-- Bệnh nhân chỉ nhận về số người phía trước, không thấy họ là ai.
create or replace function public.app_my_queue(p_appointment_id bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); a public.appointments; day date; n integer; busy boolean;
begin
  select * into a from public.appointments where id=p_appointment_id and patient_id=me;
  if not found or a.status<>'confirmed' or a.checked_in_at is null or a.started_at is not null or a.awaiting_results_at is not null then
    perform public.app_fail('NOT_FOUND'); end if;
  select slot_date into day from public.time_slots where id=a.slot_id;
  select count(*) filter (where o.started_at is null and o.awaiting_results_at is null and o.checked_in_at is not null
           and (-public.app_queue_level(o.priority), case when o.priority='emergency' then o.checked_in_at else coalesce(o.queue_at,o.checked_in_at) end, o.id)
             < (-public.app_queue_level(a.priority), case when a.priority='emergency' then a.checked_in_at else coalesce(a.queue_at,a.checked_in_at) end, a.id)),
         coalesce(bool_or(o.started_at is not null),false)
    into n, busy
  from public.appointments o join public.time_slots s on s.id=o.slot_id
  where o.doctor_id=a.doctor_id and o.id<>a.id and o.status='confirmed' and s.slot_date=day;
  return jsonb_build_object('ahead',n,'doctorBusy',busy);
end $$;

create or replace function public.app_my_deposit_requirement() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); p public.no_show_policies; f public.patient_risk_flags;
begin
  select * into p from public.no_show_policies where id='default';
  select * into f from public.patient_risk_flags where patient_id=me and require_deposit;
  return jsonb_build_object('required', coalesce(p.enabled,false) and f.patient_id is not null,
    'depositAmountVnd', coalesce(p.deposit_amount_vnd,0), 'reason', coalesce(f.reason,''));
end $$;

create or replace function public.app_update_reminder(p_reminder_id bigint, p_status text, p_taken_at timestamptz default null, p_expected_updated_at timestamptz default null)
returns public.medication_reminders language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); r public.medication_reminders;
begin
  if p_status is null or p_status not in ('taken','missed','paused','pending') then perform public.app_fail('VALIDATION'); end if;
  select * into r from public.medication_reminders where id=p_reminder_id and patient_id=me for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if r.status='cancelled' then perform public.app_fail('STATE_CHANGED'); end if;
  if r.status=p_status then return r; end if;
  if p_expected_updated_at is not null and r.updated_at<>p_expected_updated_at then perform public.app_fail('CONFLICT'); end if;
  update public.medication_reminders set status=p_status,
    taken_at=case when p_status='taken' then least(coalesce(p_taken_at,now()),now()) end,
    paused_at=case when p_status='paused' then now() end, updated_at=clock_timestamp()
  where id=r.id returning * into r;
  return r;
end $$;

create or replace function public.app_create_travel_reminder(p_appointment_id bigint, p_eta_minutes integer)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); s public.time_slots; leave_at timestamp;
begin
  select t.* into s from public.appointments a join public.time_slots t on t.id=a.slot_id
  where a.id=p_appointment_id and a.patient_id=me and a.status in ('pending','confirmed');
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if p_eta_minutes is null or p_eta_minutes not between 0 and 1440 then perform public.app_fail('VALIDATION'); end if;
  leave_at := s.slot_date + s.start_time - make_interval(mins => p_eta_minutes + 15);
  perform public.app_notify(me,'travel_reminder','Nhắc giờ xuất phát đi khám',
    'Bạn nên xuất phát lúc ' || to_char(leave_at,'HH24:MI') || ' ngày ' || to_char(leave_at,'DD/MM/YYYY') ||
    ' để kịp giờ khám ' || to_char(s.start_time,'HH24:MI') || '.','/client/appointments','travel-'||p_appointment_id||'-'||s.id);
end $$;

-- 8b. Dùng chung
create or replace function public.app_check_priority(p_priority text, p_reason text) returns void language plpgsql set search_path='' as $$
begin
  if p_priority is null or p_reason is null or p_priority not in ('normal','priority','emergency')
     or (p_priority='priority' and p_reason not in ('child','elderly','pregnant','disability','merit'))
     or (p_priority<>'priority' and p_reason<>'') then perform public.app_fail('VALIDATION'); end if;
end $$;

-- Bác sĩ chỉ xử lý lịch của mình; quản trị viên (quầy lễ tân) xử lý mọi lịch.
create or replace function public.app_lock_receivable(p_appointment_id bigint) returns public.appointments
language plpgsql security definer set search_path='' as $$
declare doc uuid := public.current_doctor_id(); adm boolean := public.is_admin(); a public.appointments;
begin
  if (doc is null and not adm) or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  select * into a from public.appointments where id=p_appointment_id and (adm or doctor_id=doc) for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  return a;
end $$;

create or replace function public.app_notify_emergency(p_appointment public.appointments) returns void
language plpgsql security definer set search_path='' as $$
declare doc_user uuid; who text;
begin
  select profile_id into doc_user from public.doctors where id=p_appointment.doctor_id;
  if doc_user is not distinct from auth.uid() then return; end if;
  select full_name into who from public.profiles where id=p_appointment.patient_id;
  perform public.app_notify(doc_user,'emergency_arrival','Có bệnh nhân cấp cứu',who||' đang chờ và được xếp đầu hàng.',
    '/doctor/appointment/'||p_appointment.id,'emergency-'||p_appointment.id);
end $$;

-- Tiếp nhận tại quầy (quét QR hoặc chọn tên). Lịch chưa xác nhận được xác nhận luôn.
create or replace function public.app_check_in(p_appointment_id bigint, p_priority text default 'normal', p_reason text default '')
returns void language plpgsql security definer set search_path='' as $$
declare a public.appointments;
begin
  perform public.app_check_priority(p_priority,p_reason);
  a := public.app_lock_receivable(p_appointment_id);
  if a.status not in ('pending','confirmed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if a.checked_in_at is not null then perform public.app_fail('ALREADY_CHECKED_IN'); end if;
  if (select slot_date from public.time_slots where id=a.slot_id) <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then perform public.app_fail('WRONG_DAY'); end if;
  perform set_config('clinic.doctor_action','check_in',true);
  if a.status='pending' then
    perform set_config('clinic.at_reception','1',true);
    update public.appointments set status='confirmed',updated_at=clock_timestamp() where id=a.id;
    perform set_config('clinic.at_reception','',true);
  end if;
  update public.appointments set checked_in_at=clock_timestamp(),priority=p_priority,priority_reason=p_reason,updated_at=clock_timestamp()
  where id=a.id returning * into a;
  perform set_config('clinic.doctor_action','',true);
  if a.priority='emergency' then perform public.app_notify_emergency(a); end if;
end $$;

create or replace function public.app_set_priority(p_appointment_id bigint, p_priority text, p_reason text default '')
returns void language plpgsql security definer set search_path='' as $$
declare a public.appointments;
begin
  perform public.app_check_priority(p_priority,p_reason);
  a := public.app_lock_receivable(p_appointment_id);
  if a.status<>'confirmed' or a.checked_in_at is null or a.started_at is not null then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if a.priority=p_priority and a.priority_reason=p_reason then return; end if;
  perform set_config('clinic.doctor_action','priority',true);
  update public.appointments set priority=p_priority,priority_reason=p_reason,updated_at=clock_timestamp() where id=a.id returning * into a;
  perform set_config('clinic.doctor_action','',true);
  insert into public.appointment_events(appointment_id,doctor_id,patient_id,actor_id,action,old_status,new_status,old_slot_id,new_slot_id,reason)
  values (a.id,a.doctor_id,a.patient_id,auth.uid(),'priority',a.status::text,a.status::text,a.slot_id,a.slot_id,coalesce(nullif(p_reason,''),p_priority));
  if a.priority='emergency' then perform public.app_notify_emergency(a); end if;
end $$;

create or replace function public.app_mark_notifications_read(p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if auth.uid() is null or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  update public.notifications set read_at=now()
  where user_id=auth.uid() and read_at is null and (p_ids is null or id=any(p_ids));
  get diagnostics n = row_count; return n;
end $$;

-- Bác sĩ (cho chính mình) hoặc quản trị viên tạo nhiều khung giờ; khung trùng hoặc đã qua được bỏ qua.
create or replace function public.app_add_slots(p_doctor_id uuid, p_slots jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d record; made integer := 0; skipped integer := 0;
begin
  if p_doctor_id is null or (p_doctor_id is distinct from public.current_doctor_id() and not public.is_admin()) or not public.has_required_aal() then
    perform public.app_fail('FORBIDDEN'); end if;
  if not exists (select 1 from public.doctors where id=p_doctor_id) then perform public.app_fail('NOT_FOUND'); end if;
  if jsonb_typeof(p_slots) is distinct from 'array' or jsonb_array_length(p_slots) > 1000 then perform public.app_fail('VALIDATION'); end if;
  for d in select * from jsonb_to_recordset(p_slots) as x(slot_date date, start_time time, end_time time) loop
    if d.slot_date is null or d.start_time is null or d.end_time is null or d.end_time <= d.start_time then perform public.app_fail('VALIDATION'); end if;
    if (d.slot_date+d.start_time) at time zone 'Asia/Ho_Chi_Minh' <= now() then skipped := skipped+1; continue; end if;
    begin
      insert into public.time_slots(doctor_id,slot_date,start_time,end_time) values (p_doctor_id,d.slot_date,d.start_time,d.end_time);
      made := made+1;
    exception when unique_violation or exclusion_violation then skipped := skipped+1;
    end;
  end loop;
  return jsonb_build_object('created',made,'skipped',skipped);
end $$;

create or replace function public.app_delete_slots(p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n integer; doc uuid := public.current_doctor_id(); adm boolean := public.is_admin();
begin
  if (doc is null and not adm) or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  delete from public.time_slots s where s.id=any(p_ids) and (adm or s.doctor_id=doc) and not s.is_booked and not s.is_locked
    and not exists (select 1 from public.appointments a where a.slot_id=s.id)
    and (adm or (s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh' > now());
  get diagnostics n = row_count;
  return jsonb_build_object('deleted',n,'skipped',coalesce(cardinality(p_ids),0)-n);
end $$;

-- 8c. Bác sĩ: chờ kết quả, đơn thuốc và tái khám
-- Tạm dừng ca khám để khám người khác. Khám tiếp bằng thao tác 'start' của cấu trúc gốc.
create or replace function public.app_await_results(p_appointment_id bigint, p_expected_updated_at timestamptz, p_waiting_for text default '', p_note text default null)
returns void language plpgsql security definer set search_path='' as $$
declare doc uuid := public.app_require_doctor(); a public.appointments;
begin
  perform pg_advisory_xact_lock(hashtextextended(doc::text,0));
  select * into a from public.appointments where id=p_appointment_id and doctor_id=doc for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.updated_at is distinct from p_expected_updated_at then perform public.app_fail('CONFLICT'); end if;
  if a.status<>'confirmed' or a.started_at is null then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if length(coalesce(p_waiting_for,''))>200 or length(coalesce(p_note,''))>10000 then perform public.app_fail('VALIDATION'); end if;
  perform set_config('clinic.doctor_action','await_results',true);
  update public.appointments set started_at=null,awaiting_results_at=clock_timestamp(),awaiting_results_note=coalesce(trim(p_waiting_for),''),
    doctor_note=coalesce(p_note,doctor_note),updated_at=clock_timestamp() where id=a.id;
  perform set_config('clinic.doctor_action','',true);
end $$;

create or replace function public.app_insert_rx_items(p_rx public.prescriptions, p_items jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare d record; item public.prescription_items; times text[]; start_on date; n integer; total integer := 0;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then perform public.app_fail('VALIDATION'); end if;
  for d in select * from jsonb_to_recordset(p_items) as x(medication_name text, strength text, dosage text, intake_times text[], duration_days integer, instructions text, start_date text) loop
    -- Không tự đoán giờ uống khi bác sĩ chưa ghi.
    if coalesce(cardinality(d.intake_times),0)=0 or coalesce(d.duration_days,0)<=0 then perform public.app_fail('PRESCRIPTION_SCHEDULE_INCOMPLETE'); end if;
    select array_agg(distinct t order by t) into times from unnest(d.intake_times) t;
    if nullif(trim(d.medication_name),'') is null or d.duration_days>365 or cardinality(times)>24
       or exists (select 1 from unnest(d.intake_times) t where t is null or t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then perform public.app_fail('VALIDATION'); end if;
    start_on := coalesce(nullif(d.start_date,'')::date,(now() at time zone 'Asia/Ho_Chi_Minh')::date);
    insert into public.prescription_items(prescription_id,version,medication_name,strength,dosage,times_per_day,intake_times,duration_days,instructions,start_date,end_date)
    values (p_rx.id,p_rx.version,trim(d.medication_name),coalesce(trim(d.strength),''),coalesce(trim(d.dosage),''),cardinality(times),times,
            d.duration_days,coalesce(trim(d.instructions),''),start_on,start_on+d.duration_days-1) returning * into item;
    insert into public.medication_reminders(prescription_id,prescription_item_id,patient_id,medication_name,dosage,scheduled_date,scheduled_time)
    select p_rx.id,item.id,p_rx.patient_id,item.medication_name,item.dosage,start_on+g,t
    from generate_series(0,d.duration_days-1) g cross join unnest(times) t;
    get diagnostics n = row_count; total := total+n;
  end loop;
  return total;
exception when invalid_datetime_format or datetime_field_overflow then raise exception 'VALIDATION' using errcode='P0001';
end $$;

create or replace function public.app_create_prescription(p_appointment_id bigint, p_diagnosis text, p_instructions text, p_items jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare doc uuid := public.app_require_doctor(); a public.appointments; rx public.prescriptions; n integer;
begin
  select * into a from public.appointments where id=p_appointment_id and doctor_id=doc;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status not in ('confirmed','completed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  insert into public.prescriptions(appointment_id,patient_id,doctor_id,diagnosis,instructions)
  values (a.id,a.patient_id,doc,coalesce(trim(p_diagnosis),''),coalesce(trim(p_instructions),'')) returning * into rx;
  n := public.app_insert_rx_items(rx,p_items);
  perform public.app_audit('doctor','create_prescription','prescription',rx.id::text,null,jsonb_build_object('appointment_id',a.id,'reminder_count',n));
  perform public.app_notify(a.patient_id,'prescription','Bạn có đơn thuốc mới','Xem đơn thuốc và bật nhắc giờ uống trong mục Đơn thuốc.','/client/medications','rx-'||rx.id||'-v1');
  return rx.id;
end $$;

create or replace function public.app_change_prescription(p_prescription_id bigint, p_mode text, p_items jsonb default null, p_reason text default '')
returns void language plpgsql security definer set search_path='' as $$
declare doc uuid := public.app_require_doctor(); rx public.prescriptions; before jsonb; n integer := 0;
begin
  if p_mode is null or p_mode not in ('revise','cancel') then perform public.app_fail('VALIDATION'); end if;
  select * into rx from public.prescriptions where id=p_prescription_id and doctor_id=doc for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if rx.status='cancelled' then perform public.app_fail('STATE_CHANGED'); end if;
  before := jsonb_build_object('status',rx.status,'version',rx.version);
  update public.medication_reminders set status='cancelled',updated_at=clock_timestamp() where prescription_id=rx.id and status in ('pending','paused');
  update public.prescriptions set status=case when p_mode='cancel' then 'cancelled' else 'active' end,
    version=version+case when p_mode='revise' then 1 else 0 end, updated_at=clock_timestamp() where id=rx.id returning * into rx;
  if p_mode='revise' then n := public.app_insert_rx_items(rx,p_items); end if;
  perform public.app_audit('doctor',case when p_mode='cancel' then 'cancel_prescription' else 'update_prescription' end,'prescription',rx.id::text,
    before,jsonb_build_object('status',rx.status,'version',rx.version,'reminder_count',n),p_reason);
  perform public.app_notify(rx.patient_id,'prescription',case when p_mode='cancel' then 'Đơn thuốc đã được hủy' else 'Đơn thuốc đã được điều chỉnh' end,
    'Vui lòng xem lại đơn thuốc trước khi uống liều tiếp theo.','/client/medications','rx-'||rx.id||'-v'||rx.version||'-'||p_mode);
end $$;

create or replace function public.app_create_follow_up(p_appointment_id bigint, p_date date, p_reason text)
returns bigint language plpgsql security definer set search_path='' as $$
declare doc uuid := public.app_require_doctor(); a public.appointments; result bigint;
begin
  select * into a from public.appointments where id=p_appointment_id and doctor_id=doc;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status not in ('confirmed','completed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if p_date is null or p_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date then perform public.app_fail('VALIDATION'); end if;
  insert into public.follow_ups(appointment_id,patient_id,doctor_id,specialty_id,recommended_date,reminder_date,reason)
  select a.id,a.patient_id,doc,d.specialty_id,p_date,p_date-3,coalesce(nullif(trim(p_reason),''),'Tái khám theo chỉ định của bác sĩ.')
  from public.doctors d where d.id=doc returning id into result;
  perform public.app_audit('doctor','create_follow_up','follow_up',result::text,null,jsonb_build_object('recommended_date',p_date));
  perform public.app_notify(a.patient_id,'follow_up_reminder','Nhắc lịch tái khám','Bác sĩ hẹn bạn tái khám vào ngày '||to_char(p_date,'DD/MM/YYYY')||'.','/client/medications','follow-up-'||result);
  return result;
end $$;

-- 8d. Quản trị viên
create or replace function public.app_admin_create_absence(p_doctor_id uuid, p_branch_id text, p_date date, p_session text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ab public.doctor_absences; locked integer; affected integer; r record; doc_name text;
begin
  perform public.app_require_admin();
  if nullif(trim(p_reason),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
  if p_date is null or p_session is null or p_session not in ('full_day','morning','afternoon') or length(p_reason)>1000 then perform public.app_fail('VALIDATION'); end if;
  select p.full_name into doc_name from public.doctors d join public.profiles p on p.id=d.profile_id where d.id=p_doctor_id for update of d;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if exists (select 1 from public.doctor_absences where status='active' and doctor_id=p_doctor_id and absence_date=p_date
             and (session=p_session or session='full_day' or p_session='full_day')) then perform public.app_fail('CONFLICT'); end if;
  insert into public.doctor_absences(doctor_id,branch_id,absence_date,session,reason,created_by)
  values (p_doctor_id,p_branch_id,p_date,p_session,trim(p_reason),auth.uid()) returning * into ab;
  update public.time_slots set is_locked=true,locked_reason='Bác sĩ nghỉ',absence_id=ab.id
  where doctor_id=p_doctor_id and slot_date=p_date and public.app_in_session(start_time,p_session);
  get diagnostics locked = row_count;
  select count(*) into affected from public.appointments a join public.time_slots s on s.id=a.slot_id where s.absence_id=ab.id;
  for r in select a.id,a.patient_id from public.appointments a join public.time_slots s on s.id=a.slot_id
           where s.absence_id=ab.id and a.status in ('pending','confirmed') loop
    perform public.app_notify(r.patient_id,'doctor_absence','Bác sĩ nghỉ đột xuất',
      doc_name||' nghỉ ngày '||to_char(p_date,'DD/MM/YYYY')||'. Phòng khám đang sắp xếp lại lịch hẹn #'||r.id||' cho bạn.','/client/appointments','absence-'||ab.id||'-'||r.id);
  end loop;
  perform public.app_audit('admin','lock_doctor_schedule','doctor_absence',ab.id::text,null,
    jsonb_build_object('doctor_id',p_doctor_id,'absence_date',p_date,'session',p_session,'locked_slots',locked),p_reason);
  return jsonb_build_object('absence',to_jsonb(ab),'lockedSlotsCount',locked,'affectedCount',affected);
end $$;

create or replace function public.app_admin_reopen_absence(p_absence_id bigint, p_reason text default '')
returns void language plpgsql security definer set search_path='' as $$
declare ab public.doctor_absences;
begin
  perform public.app_require_admin();
  select * into ab from public.doctor_absences where id=p_absence_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if ab.status='reopened' then perform public.app_fail('STATE_CHANGED'); end if;
  update public.doctor_absences set status='reopened',reopened_by=auth.uid(),reopened_at=now() where id=ab.id;
  update public.time_slots set is_locked=false,locked_reason='',absence_id=null where absence_id=ab.id;
  perform public.app_audit('admin','reopen_doctor_schedule','doctor_absence',ab.id::text,jsonb_build_object('status','active'),jsonb_build_object('status','reopened'),p_reason);
end $$;

-- Mỗi lịch hẹn được xử lý riêng: một lịch lỗi không làm hỏng các lịch còn lại.
create or replace function public.app_admin_bulk_reschedule(p_absence_id bigint, p_reason text, p_instructions jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare ab public.doctor_absences; batch bigint; i record; a public.appointments; cur public.time_slots; target public.time_slots;
  ok integer := 0; bad integer := 0; code text; after_doc uuid; after_slot bigint;
begin
  perform public.app_require_admin();
  if nullif(trim(p_reason),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
  if jsonb_typeof(p_instructions) is distinct from 'array' then perform public.app_fail('VALIDATION'); end if;
  select * into ab from public.doctor_absences where id=p_absence_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if ab.status<>'active' then perform public.app_fail('STATE_CHANGED'); end if;
  insert into public.reschedule_batches(absence_id,executed_by,reason) values (ab.id,auth.uid(),trim(p_reason)) returning id into batch;
  perform set_config('clinic.doctor_reason',trim(p_reason),true);

  for i in select * from jsonb_to_recordset(p_instructions) as x("appointmentId" bigint, strategy text, "targetDoctorId" uuid, "targetSlotId" bigint) loop
    code := null; a := null; after_doc := i."targetDoctorId"; after_slot := i."targetSlotId";
    begin
      if i.strategy is null or i.strategy not in ('reassign_doctor','change_slot','notify_patient_reselect','manual_handling') then perform public.app_fail('VALIDATION'); end if;
      select * into a from public.appointments where id=i."appointmentId" for update;
      if not found then perform public.app_fail('NOT_FOUND'); end if;
      if a.status not in ('pending','confirmed') or a.checked_in_at is not null or a.started_at is not null or a.hold_expires_at is not null then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
      select * into cur from public.time_slots where id=a.slot_id;
      if cur.absence_id is distinct from ab.id then perform public.app_fail('STATE_CHANGED'); end if;

      if i.strategy in ('reassign_doctor','change_slot') then
        select * into target from public.time_slots where id=i."targetSlotId" for update;
        if not found or target.doctor_id is distinct from (case when i.strategy='change_slot' then a.doctor_id else i."targetDoctorId" end)
           or not exists (select 1 from public.doctors d where d.id=target.doctor_id and d.is_active) then perform public.app_fail('NOT_FOUND'); end if;
        if target.is_locked then perform public.app_fail('SLOT_LOCKED'); end if;
        if (target.slot_date+target.start_time) at time zone 'Asia/Ho_Chi_Minh' <= now() then perform public.app_fail('SLOT_PAST'); end if;
        if target.is_booked then perform public.app_fail('SLOT_TAKEN'); end if;
        if exists (select 1 from public.appointments o join public.time_slots s on s.id=o.slot_id
                   where o.patient_id=a.patient_id and o.id<>a.id and o.status in ('pending','confirmed') and s.slot_date=target.slot_date
                     and s.start_time<target.end_time and s.end_time>target.start_time) then perform public.app_fail('SELF_OVERLAP'); end if;
        update public.appointments set doctor_id=target.doctor_id,slot_id=target.id,updated_at=clock_timestamp() where id=a.id;
        after_doc := target.doctor_id; after_slot := target.id;
      elsif i.strategy='notify_patient_reselect' then
        update public.appointments set patient_reselect_required=true,needs_manual_reschedule=false,updated_at=clock_timestamp() where id=a.id;
        perform public.app_notify(a.patient_id,'reselect_required','Vui lòng chọn lại giờ khám','Bác sĩ nghỉ đột xuất. Bạn vui lòng chọn lại giờ cho lịch hẹn #'||a.id||'.','/client/reschedule?id='||a.id,'reselect-'||batch||'-'||a.id);
        after_doc := a.doctor_id; after_slot := a.slot_id;
      else
        update public.appointments set needs_manual_reschedule=true,updated_at=clock_timestamp() where id=a.id;
        after_doc := a.doctor_id; after_slot := a.slot_id;
      end if;
      perform public.app_audit('admin',case when i.strategy='reassign_doctor' then 'reassign_doctor' else 'change_slot' end,'appointment',a.id::text,
        jsonb_build_object('doctor_id',a.doctor_id,'slot_id',a.slot_id),jsonb_build_object('doctor_id',after_doc,'slot_id',after_slot,'strategy',i.strategy),p_reason);
      ok := ok+1;
    exception
      when raise_exception then code := sqlerrm; bad := bad+1;
      when unique_violation then code := 'SLOT_TAKEN'; bad := bad+1;
      when others then code := 'UNKNOWN'; bad := bad+1;
    end;
    insert into public.reschedule_batch_items(batch_id,appointment_id,strategy,before_doctor_id,before_slot_id,after_doctor_id,after_slot_id,status,error_code)
    values (batch,coalesce(i."appointmentId",0),case when i.strategy in ('reassign_doctor','change_slot','notify_patient_reselect') then i.strategy else 'manual_handling' end,
            a.doctor_id,a.slot_id,after_doc,after_slot,case when code is null then 'succeeded' else 'failed' end,code);
  end loop;
  update public.reschedule_batches set total_count=ok+bad,succeeded_count=ok,failed_count=bad where id=batch;
  perform set_config('clinic.doctor_reason','',true);
  return batch;
end $$;

create or replace function public.app_admin_save_branch(p_branch jsonb, p_reason text default '')
returns public.branches language plpgsql security definer set search_path='' as $$
declare old_b public.branches; b public.branches; who text; bid text := nullif(p_branch->>'id','');
  lat double precision := round((p_branch->>'latitude')::numeric,6); lng double precision := round((p_branch->>'longitude')::numeric,6);
begin
  perform public.app_require_admin();
  if nullif(trim(p_branch->>'name'),'') is null or nullif(trim(p_branch->>'address'),'') is null then perform public.app_fail('VALIDATION'); end if;
  if lat is null or lng is null or lat not between -90 and 90 or lng not between -180 and 180 or (lat=0 and lng=0) then perform public.app_fail('INVALID_COORDINATES'); end if;
  select full_name into who from public.profiles where id=auth.uid();
  if bid is not null then
    select * into old_b from public.branches where id=bid for update;
    if not found then perform public.app_fail('NOT_FOUND'); end if;
    update public.branches set name=trim(p_branch->>'name'),address=trim(p_branch->>'address'),city=coalesce(trim(p_branch->>'city'),''),
      district=coalesce(trim(p_branch->>'district'),''),latitude=lat,longitude=lng,phone=coalesce(trim(p_branch->>'phone'),''),
      emergency_phone=coalesce(trim(p_branch->>'emergency_phone'),''),operating_hours=coalesce(trim(p_branch->>'operating_hours'),''),
      contact_email=coalesce(trim(p_branch->>'contact_email'),''),is_active=coalesce((p_branch->>'is_active')::boolean,true),
      location_version=location_version+1,updated_by=auth.uid(),updated_at=now() where id=bid returning * into b;
  else
    insert into public.branches(name,address,city,district,latitude,longitude,phone,emergency_phone,operating_hours,contact_email,is_active,updated_by)
    values (trim(p_branch->>'name'),trim(p_branch->>'address'),coalesce(trim(p_branch->>'city'),''),coalesce(trim(p_branch->>'district'),''),lat,lng,
      coalesce(trim(p_branch->>'phone'),''),coalesce(trim(p_branch->>'emergency_phone'),''),coalesce(trim(p_branch->>'operating_hours'),''),
      coalesce(trim(p_branch->>'contact_email'),''),coalesce((p_branch->>'is_active')::boolean,true),auth.uid()) returning * into b;
  end if;
  insert into public.branch_location_history(branch_id,branch_name,changed_by,changed_by_name,old_address,new_address,old_city,new_city,old_district,new_district,
    old_latitude,old_longitude,new_latitude,new_longitude,old_version,new_version,reason)
  values (b.id,b.name,auth.uid(),coalesce(who,''),coalesce(old_b.address,''),b.address,coalesce(old_b.city,''),b.city,coalesce(old_b.district,''),b.district,
    old_b.latitude,old_b.longitude,lat,lng,coalesce(old_b.location_version,0),b.location_version,
    coalesce(nullif(trim(p_reason),''),case when bid is null then 'Tạo chi nhánh mới' else 'Cập nhật vị trí phòng khám' end));
  perform public.app_audit('admin','update_branch','branch',b.id,case when bid is not null then to_jsonb(old_b) end,to_jsonb(b),p_reason);
  return b;
end $$;

create or replace function public.app_admin_update_no_show_policy(p_patch jsonb) returns public.no_show_policies
language plpgsql security definer set search_path='' as $$
declare old_p public.no_show_policies; p public.no_show_policies;
begin
  perform public.app_require_admin();
  select * into old_p from public.no_show_policies where id='default' for update;
  update public.no_show_policies set
    enabled=coalesce((p_patch->>'enabled')::boolean,enabled),
    no_show_threshold_count=coalesce((p_patch->>'no_show_threshold_count')::integer,no_show_threshold_count),
    no_show_threshold_rate=coalesce((p_patch->>'no_show_threshold_rate')::numeric,no_show_threshold_rate),
    deposit_amount_vnd=coalesce((p_patch->>'deposit_amount_vnd')::numeric,deposit_amount_vnd),
    deposit_percent=coalesce((p_patch->>'deposit_percent')::numeric,deposit_percent),
    excuse_valid_cancellations=coalesce((p_patch->>'excuse_valid_cancellations')::boolean,excuse_valid_cancellations),
    updated_by=auth.uid(),updated_at=now() where id='default' returning * into p;
  perform public.app_audit('admin','update_no_show_policy','no_show_policy','default',to_jsonb(old_p),to_jsonb(p));
  return p;
exception when check_violation or invalid_text_representation or numeric_value_out_of_range then raise exception 'VALIDATION' using errcode='P0001';
end $$;

create or replace function public.app_admin_set_deposit_flag(p_patient_id uuid, p_require boolean, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare old_f public.patient_risk_flags; h bigint;
begin
  perform public.app_require_admin();
  if nullif(trim(p_reason),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
  if p_require is null then perform public.app_fail('VALIDATION'); end if;
  if not exists (select 1 from public.profiles where id=p_patient_id and role='patient') then perform public.app_fail('NOT_FOUND'); end if;
  select * into old_f from public.patient_risk_flags where patient_id=p_patient_id;
  insert into public.patient_risk_flags(patient_id,require_deposit,reason,flagged_by) values (p_patient_id,p_require,trim(p_reason),auth.uid())
  on conflict (patient_id) do update set require_deposit=excluded.require_deposit,reason=excluded.reason,flagged_by=excluded.flagged_by,updated_at=now();
  insert into public.patient_risk_flag_history(patient_id,action,reason,actor_id)
  values (p_patient_id,case when p_require then 'flagged' else 'unflagged' end,trim(p_reason),auth.uid()) returning id into h;
  perform public.app_audit('admin',case when p_require then 'flag_patient_no_show' else 'unflag_patient_no_show' end,'patient_risk_flag',p_patient_id::text,
    case when old_f.patient_id is not null then to_jsonb(old_f) end,jsonb_build_object('require_deposit',p_require),p_reason);
  perform public.app_notify(p_patient_id,'no_show_policy',case when p_require then 'Cần đặt cọc khi đặt lịch' else 'Đã gỡ yêu cầu đặt cọc' end,
    case when p_require then 'Các lần đặt lịch tiếp theo cần đặt cọc. Lý do: ' else 'Bạn có thể đặt lịch bình thường. Ghi chú: ' end||trim(p_reason),'/client/booking','risk-flag-'||h);
end $$;

-- Cấu trúc gốc không cho sửa cột email trực tiếp. Chỉ bổ sung được email cho hồ sơ vãng lai (chưa có tài khoản đăng nhập).
create or replace function public.app_admin_set_walkin_email(p_patient_id uuid, p_email text)
returns void language plpgsql security definer set search_path='' as $$
declare e text := lower(trim(p_email));
begin
  perform public.app_require_admin();
  if e is null or length(e)>254 or e !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then perform public.app_fail('VALIDATION'); end if;
  if exists (select 1 from public.profiles where lower(email)=e and id<>p_patient_id) then perform public.app_fail('EMAIL_TAKEN'); end if;
  if exists (select 1 from auth.users where id=p_patient_id) then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  update public.profiles set email=e where id=p_patient_id and role='patient';
  if not found then perform public.app_fail('NOT_FOUND'); end if;
end $$;

-- 8e. Thanh toán và dịch vụ kỹ thuật (quy tắc song song ở src/core/domain/payment-rules.ts)
-- Thứ tự khóa luôn là lịch hẹn trước, khoản thu sau.
create or replace function public.app_vnd(p_amount numeric) returns text language sql immutable set search_path='' as $$
  select replace(to_char(coalesce(p_amount,0),'FM999,999,999,999'),',','.') || ' đ';
$$;

-- Tiền khám đã thu (trừ phần đã hoàn) và còn thiếu.
create or replace function public.app_fee_paid(p_appointment_id bigint) returns numeric
language sql stable security definer set search_path='' as $$
  select coalesce(sum(amount-refunded_amount),0) from public.payments
  where appointment_id=p_appointment_id and payment_type in ('deposit','consultation') and status='paid';
$$;
create or replace function public.app_fee_left(p_appointment public.appointments) returns numeric
language sql stable security definer set search_path='' as $$
  select greatest(0, coalesce(p_appointment.fee_vnd,0) - public.app_fee_paid(p_appointment.id));
$$;

-- Nội dung chuyển khoản của một khoản thu, giống transferContent trong app: CC000125.
create or replace function public.app_transfer_code(p_payment_id bigint) returns text language sql immutable set search_path='' as $$
  select 'CC'||lpad(p_payment_id::text,greatest(6,length(p_payment_id::text)),'0');
$$;

create or replace function public.app_online_payment_on() returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.payment_settings where bank_bin<>'' and account_number<>'');
$$;

create or replace function public.app_notify_admins(p_category text, p_title text, p_body text, p_link text, p_dedupe text) returns void
language sql security definer set search_path='' as $$
  insert into public.notifications(user_id,category,title,body,deep_link,dedupe_key)
  select id,p_category,p_title,p_body,p_link,p_dedupe from public.profiles where role='admin' and id is distinct from auth.uid()
  on conflict (user_id,dedupe_key) do nothing;
$$;

-- Ghi nhận ĐÃ NHẬN TIỀN cho một khoản thu. Đây là chỗ duy nhất biến tiền thành "đã trả" và tự xác nhận lịch;
-- SePay (app_bank_transaction) cũng gọi hàm này. Gọi lại với khoản đã thu thì không làm gì.
create or replace function public.app_settle_payment(p_payment_id bigint, p_method text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.payments; a public.appointments; s public.time_slots; doc_user uuid; doc_name text; who text; at_text text; over numeric; was_pending boolean;
begin
  if p_method is null or p_method not in ('card','bank_transfer','cash','ewallet') then perform public.app_fail('VALIDATION'); end if;
  select * into p from public.payments where id=p_payment_id;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  select * into a from public.appointments where id=p.appointment_id for update;
  select * into p from public.payments where id=p_payment_id for update;
  if p.status='paid' then return; end if;
  if p.status not in ('pending','failed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  update public.payments set status='paid',method=p_method,paid_at=now(),collected_by=auth.uid() where id=p.id;

  -- Tiền đến sau khi lịch đã hủy hoặc vắng: không giữ chỗ được nữa, phòng khám phải hoàn lại.
  if a.status in ('cancelled','no_show') then
    update public.payments set refund_due=p.amount,refund_reason='late_payment' where id=p.id;
    perform public.app_notify(a.patient_id,'payment','Đã nhận tiền, sẽ hoàn lại cho bạn',
      'Phòng khám nhận được '||public.app_vnd(p.amount)||' sau khi lịch hẹn #'||a.id||' đã kết thúc. Vui lòng nhập tài khoản nhận hoàn tiền.','/client/payments','paid-'||p.id);
    return;
  end if;

  select * into s from public.time_slots where id=a.slot_id;
  select d.profile_id, u.full_name into doc_user, doc_name from public.doctors d join public.profiles u on u.id=d.profile_id where d.id=a.doctor_id;
  select full_name into who from public.profiles where id=a.patient_id;
  at_text := to_char(s.start_time,'HH24:MI')||' ngày '||to_char(s.slot_date,'DD/MM/YYYY');

  if p.payment_type='service' then
    update public.service_orders set paid_at=now() where payment_id=p.id and status in ('accepted','done') and paid_at is null;
    -- Dịch vụ bị bỏ trong lúc tiền đang chuyển: hoàn phần đó.
    select coalesce(sum(price),0) into over from public.service_orders where payment_id=p.id and status in ('declined','cancelled');
    if over>0 then update public.payments set refund_due=least(over,p.amount),refund_reason='service_not_done' where id=p.id; end if;
    perform public.app_notify(a.patient_id,'payment','Đã nhận tiền dịch vụ','Phòng khám đã nhận '||public.app_vnd(p.amount)||'. Bạn có thể làm dịch vụ theo hướng dẫn của bác sĩ.','/client/services?id='||a.id,'paid-'||p.id);
    if doc_user is distinct from auth.uid() then
      perform public.app_notify(doc_user,'payment','Bệnh nhân đã trả tiền dịch vụ',who||' đã trả '||public.app_vnd(p.amount)||'. Có thể thực hiện dịch vụ.','/doctor/appointment/'||a.id,'paid-'||p.id);
    end if;
    return;
  end if;

  -- Trả hai lần (chuyển khoản rồi lại trả ở quầy): phần thừa phải hoàn.
  over := public.app_fee_paid(a.id) - coalesce(a.fee_vnd,0);
  if over>0 then update public.payments set refund_due=least(over,p.amount),refund_reason='overpaid' where id=p.id; end if;
  was_pending := a.status='pending';
  perform set_config('clinic.at_reception','1',true);
  update public.appointments set status=case when status='pending' then 'confirmed'::public.appointment_status else status end,
    payment_status=case when over>=0 then 'paid' else 'deposit_paid' end,
    fee_paid_at=coalesce(fee_paid_at,p.reported_at,now()), hold_expires_at=null, updated_at=clock_timestamp()
  where id=a.id;
  perform set_config('clinic.at_reception','',true);
  if was_pending then
    perform public.app_notify(a.patient_id,'payment','Đã nhận tiền, lịch hẹn đã xác nhận',
      'Phòng khám đã nhận '||public.app_vnd(p.amount)||'. Khám với '||doc_name||' lúc '||at_text||'. Vui lòng đến trước 15 phút.','/client/appointments','paid-'||p.id);
    if doc_user is distinct from auth.uid() then
      perform public.app_notify(doc_user,'appointment_booked','Bạn có lịch hẹn mới',who||' · '||at_text||' (đã trả tiền).','/doctor/appointment/'||a.id,'paid-'||p.id);
    end if;
  else
    perform public.app_notify(a.patient_id,'payment','Đã nhận tiền khám','Phòng khám đã nhận '||public.app_vnd(p.amount)||' cho lịch hẹn #'||a.id||'.','/client/payments','paid-'||p.id);
  end if;
end $$;

-- Lịch hẹn kết thúc thì các khoản tiền đi theo:
--   phòng khám hủy, bác sĩ nghỉ -> hoàn 100%; bệnh nhân hủy trước 24 giờ và chưa đổi lịch sát giờ -> hoàn 100%;
--   bệnh nhân hủy trong 24 giờ, hoặc vắng -> không hoàn; dịch vụ đã trả mà chưa làm -> luôn hoàn.
create or replace function public.app_close_money() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.time_slots; full_refund boolean; due numeric; who text;
begin
  if new.status not in ('cancelled','no_show','completed') or new.status=old.status then return null; end if;
  if new.status='completed' then
    if exists (select 1 from public.service_orders where appointment_id=new.id and status='accepted') then perform public.app_fail('SERVICES_OPEN'); end if;
    update public.service_orders set status='cancelled' where appointment_id=new.id and status='proposed';
    return null;
  end if;
  if new.status='cancelled' then
    select * into s from public.time_slots where id=new.slot_id;
    full_refund := auth.uid() is distinct from new.patient_id or s.is_locked or old.patient_reselect_required or old.needs_manual_reschedule
      or (new.late_reschedule_count=0 and (s.slot_date+s.start_time) at time zone 'Asia/Ho_Chi_Minh' >= now()+interval '24 hours');
    if full_refund then
      update public.payments set refund_due=amount-refunded_amount,
        refund_reason=case when auth.uid() is not distinct from new.patient_id then 'patient_cancelled' else 'clinic_cancelled' end
      where appointment_id=new.id and status='paid' and payment_type in ('deposit','consultation') and refunded_amount<amount;
    end if;
  end if;
  update public.payments p set refund_due=least(p.amount-p.refunded_amount,p.refund_due+o.total),refund_reason='service_not_done'
  from (select payment_id,sum(price) as total from public.service_orders where appointment_id=new.id and status='accepted' and paid_at is not null group by payment_id) o
  where p.id=o.payment_id and p.status='paid';
  update public.service_orders set status='cancelled' where appointment_id=new.id and status in ('proposed','accepted');
  -- Khoản đã báo chuyển được giữ lại để quản trị viên đối chiếu.
  update public.payments set status='failed' where appointment_id=new.id and status='pending' and reported_at is null;
  select sum(refund_due) into due from public.payments where appointment_id=new.id;
  if due>0 then
    select full_name into who from public.profiles where id=new.patient_id;
    perform public.app_notify(new.patient_id,'payment','Bạn được hoàn '||public.app_vnd(due),'Vui lòng nhập tài khoản nhận hoàn tiền trong mục Thanh toán.','/client/payments','refund-due-'||new.id);
    perform public.app_notify_admins('payment','Cần hoàn tiền',who||': hoàn '||public.app_vnd(due)||' của lịch hẹn #'||new.id||'.','/admin/cashier','refund-due-'||new.id);
  end if;
  return null;
end $$;
drop trigger if exists app_close_money on public.appointments;
create trigger app_close_money after update of status on public.appointments
for each row execute function public.app_close_money();

-- Trả lại các khung giờ giữ quá 15 phút mà chưa có tiền, chờ thêm 2 phút cho khoản chuyển ở phút cuối.
-- App gọi hàm này trước khi đọc khung giờ và trước khi đặt lịch.
create or replace function public.app_release_expired_holds() returns integer
language plpgsql security definer set search_path='' as $$
declare r record; n integer := 0;
  claims text := coalesce(current_setting('request.jwt.claims',true),''); sub text := coalesce(current_setting('request.jwt.claim.sub',true),'');
begin
  if auth.uid() is null or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  for r in select a.id,a.patient_id from public.appointments a where a.status='pending' and a.hold_expires_at<=now()-interval '2 minutes'
             and not exists (select 1 from public.payments p where p.appointment_id=a.id and p.status='pending' and p.reported_at is not null)
           order by a.id for update skip locked loop
    -- Việc của hệ thống, không phải của người đang mở app: tạm bỏ danh tính để nhật ký không ghi tên họ.
    perform set_config('request.jwt.claims','',true); perform set_config('request.jwt.claim.sub','',true);
    update public.appointments set status='cancelled',cancel_reason='Hết thời gian giữ chỗ chờ thanh toán',updated_at=clock_timestamp() where id=r.id;
    update public.follow_ups set status='pending',booked_appointment_id=null,updated_at=now() where booked_appointment_id=r.id;
    perform set_config('request.jwt.claims',claims,true); perform set_config('request.jwt.claim.sub',sub,true);
    perform public.app_notify(r.patient_id,'payment','Đã hết giờ giữ chỗ','Lịch hẹn #'||r.id||' đã được trả lại vì chưa có thanh toán. Nếu bạn đã chuyển khoản, hãy mở mục Thanh toán và bấm "Tôi đã chuyển khoản".','/client/payments','hold-'||r.id);
    n := n+1;
  end loop;
  return n;
end $$;

-- Bệnh nhân mở màn hình trả tiền khám: tạo (hoặc tính lại) khoản cần thu, trả về mã khoản thu.
create or replace function public.app_pay_fee(p_appointment_id bigint) returns bigint
language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); a public.appointments; p public.payments; due numeric; result bigint;
begin
  select * into a from public.appointments where id=p_appointment_id and patient_id=me for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status not in ('pending','confirmed','completed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  select * into p from public.payments where appointment_id=a.id and status='pending' and payment_type in ('deposit','consultation');
  if p.id is not null and (p.reported_at is not null or a.hold_expires_at is not null) then return p.id; end if;
  if not public.app_online_payment_on() then perform public.app_fail('ONLINE_PAYMENT_OFF'); end if;
  due := public.app_fee_left(a);
  if due<=0 then perform public.app_fail('STATE_CHANGED'); end if;
  if p.id is not null then
    update public.payments set amount=due,payment_type='consultation' where id=p.id;
    return p.id;
  end if;
  insert into public.payments(appointment_id,patient_id,amount,payment_type,method) values (a.id,me,due,'consultation','bank_transfer') returning id into result;
  return result;
end $$;

-- "Tôi đã chuyển khoản": chỉ là lời báo để quản trị viên đối chiếu sao kê, KHÔNG phải bằng chứng đã trả.
create or replace function public.app_report_transfer(p_payment_id bigint) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); p public.payments; who text;
begin
  select * into p from public.payments where id=p_payment_id and patient_id=me for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if p.status='paid' or (p.status='pending' and p.reported_at is not null) then return; end if;
  if p.status not in ('pending','failed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if not public.app_online_payment_on() then perform public.app_fail('ONLINE_PAYMENT_OFF'); end if;
  update public.payments set status='pending',reported_at=now() where id=p.id;
  select full_name into who from public.profiles where id=me;
  perform public.app_notify_admins('payment','Cần kiểm tra chuyển khoản',who||' báo đã chuyển '||public.app_vnd(p.amount)||', nội dung '||public.app_transfer_code(p.id)||'.',
    '/admin/cashier','transfer-'||p.id||'-'||to_char(now(),'YYYYMMDDHH24MI'));
exception when unique_violation then raise exception 'STATE_CHANGED' using errcode='P0001';
end $$;

create or replace function public.app_set_refund_account(p_payment_id bigint, p_account text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := public.app_require_patient(); who text;
begin
  if nullif(trim(p_account),'') is null or length(p_account)>200 then perform public.app_fail('VALIDATION'); end if;
  update public.payments set refund_account=trim(p_account) where id=p_payment_id and patient_id=me and refund_due>0;
  if not found then perform public.app_fail('STATE_CHANGED'); end if;
  select full_name into who from public.profiles where id=me;
  perform public.app_notify_admins('payment','Có tài khoản nhận hoàn tiền',who||' đã gửi tài khoản nhận hoàn tiền.','/admin/cashier','refund-account-'||p_payment_id);
end $$;

-- Quản trị viên xác nhận đã nhận tiền của một khoản (chuyển khoản đã đối chiếu, hoặc trả tại quầy).
create or replace function public.app_admin_receive_payment(p_payment_id bigint, p_method text default 'bank_transfer') returns void
language plpgsql security definer set search_path='' as $$
declare p public.payments;
begin
  perform public.app_require_admin();
  perform public.app_settle_payment(p_payment_id,p_method);
  select * into p from public.payments where id=p_payment_id;
  perform public.app_audit('admin','receive_payment','payment',p.id::text,null,jsonb_build_object('amount',p.amount,'method',p.method,'type',p.payment_type));
end $$;

-- Không thấy tiền trong sao kê. Lịch đang giữ chỗ trở thành lịch thường (trả tại quầy); người bắt buộc đặt cọc thì lịch bị hủy.
create or replace function public.app_admin_reject_transfer(p_payment_id bigint, p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.payments; a public.appointments; must_deposit boolean;
begin
  perform public.app_require_admin();
  if nullif(trim(p_note),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
  if length(p_note)>500 then perform public.app_fail('VALIDATION'); end if;
  select * into p from public.payments where id=p_payment_id;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  select * into a from public.appointments where id=p.appointment_id for update;
  select * into p from public.payments where id=p_payment_id for update;
  if p.status<>'pending' or p.reported_at is null then perform public.app_fail('STATE_CHANGED'); end if;
  update public.payments set reported_at=null,status=case when a.status in ('cancelled','no_show') then 'failed' else 'pending' end where id=p.id;
  perform public.app_notify(a.patient_id,'payment','Phòng khám chưa nhận được tiền',
    'Khoản '||public.app_vnd(p.amount)||' (nội dung '||public.app_transfer_code(p.id)||') chưa về tài khoản. '||trim(p_note),'/client/payments','rejected-'||p.id||'-'||to_char(now(),'YYYYMMDDHH24MI'));
  perform public.app_audit('admin','reject_transfer','payment',p.id::text,null,jsonb_build_object('amount',p.amount),p_note);
  if a.status='pending' and a.hold_expires_at is not null then
    must_deposit := exists (select 1 from public.no_show_policies where enabled)
      and exists (select 1 from public.patient_risk_flags f where f.patient_id=a.patient_id and f.require_deposit);
    if must_deposit then
      update public.appointments set status='cancelled',cancel_reason='Chưa nhận được tiền đặt cọc',updated_at=clock_timestamp() where id=a.id;
    else
      update public.appointments set hold_expires_at=null,updated_at=clock_timestamp() where id=a.id;
    end if;
  end if;
end $$;

-- Thu tiền khám tại quầy.
create or replace function public.app_admin_collect_fee(p_appointment_id bigint, p_method text) returns bigint
language plpgsql security definer set search_path='' as $$
declare a public.appointments; p public.payments; due numeric; pid bigint;
begin
  perform public.app_require_admin();
  select * into a from public.appointments where id=p_appointment_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status not in ('pending','confirmed','completed') then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  select * into p from public.payments where appointment_id=a.id and status='pending' and payment_type in ('deposit','consultation') for update;
  if p.reported_at is not null then perform public.app_fail('TRANSFER_PENDING'); end if;
  due := public.app_fee_left(a);
  if due<=0 then perform public.app_fail('STATE_CHANGED'); end if;
  if p.id is not null then
    update public.payments set amount=due,payment_type='consultation' where id=p.id;
    pid := p.id;
  else
    insert into public.payments(appointment_id,patient_id,amount,payment_type,method) values (a.id,a.patient_id,due,'consultation','cash') returning id into pid;
  end if;
  perform public.app_admin_receive_payment(pid,p_method);
  return pid;
end $$;

-- Ghi nhận đã hoàn tiền (phòng khám chuyển lại hoặc trả tiền mặt, thực hiện bên ngoài app). Khác số cần hoàn thì phải có ghi chú.
create or replace function public.app_admin_refund(p_payment_id bigint, p_amount numeric, p_note text default '') returns void
language plpgsql security definer set search_path='' as $$
declare p public.payments; a public.appointments; kept numeric;
begin
  perform public.app_require_admin();
  select * into p from public.payments where id=p_payment_id;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  select * into a from public.appointments where id=p.appointment_id for update;
  select * into p from public.payments where id=p_payment_id for update;
  if p.status<>'paid' then perform public.app_fail('STATE_CHANGED'); end if;
  if p_amount is null or p_amount<>trunc(p_amount) or p_amount<0 or p_amount>p.amount-p.refunded_amount or length(coalesce(p_note,''))>500
     or (p_amount=0 and p.refund_due=0) then perform public.app_fail('VALIDATION'); end if;
  if p_amount<>p.refund_due and nullif(trim(p_note),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
  update public.payments set refunded_amount=refunded_amount+p_amount,refund_due=0,refund_reason=case when refund_reason='' then 'other' else refund_reason end,
    refunded_at=case when p_amount>0 then now() else refunded_at end,
    status=case when refunded_amount+p_amount>=amount then 'refunded' else 'paid' end where id=p.id;
  if p.payment_type<>'service' and p_amount>0 then
    kept := public.app_fee_paid(a.id);
    update public.appointments set payment_status=case when kept<=0 then 'refunded' when kept>=coalesce(fee_vnd,0) then 'paid' else 'deposit_paid' end,updated_at=clock_timestamp() where id=a.id;
  end if;
  perform public.app_audit('admin','refund_payment','payment',p.id::text,jsonb_build_object('refund_due',p.refund_due,'refunded',p.refunded_amount),jsonb_build_object('refunded_now',p_amount),p_note);
  perform public.app_notify(p.patient_id,'payment',case when p_amount>0 then 'Đã hoàn tiền' else 'Kết quả xem xét hoàn tiền' end,
    case when p_amount>0 then 'Phòng khám đã hoàn '||public.app_vnd(p_amount)||' cho lịch hẹn #'||a.id||'.' else 'Khoản '||public.app_vnd(p.amount)||' của lịch hẹn #'||a.id||' không được hoàn.' end
    ||case when nullif(trim(p_note),'') is null then '' else ' Ghi chú: '||trim(p_note) end,'/client/payments','refund-'||p.id||'-'||(p.refunded_amount+p_amount)||'-'||p.refund_due);
end $$;

create or replace function public.app_admin_save_service(p_id bigint, p_name text, p_description text, p_price numeric, p_is_active boolean) returns bigint
language plpgsql security definer set search_path='' as $$
declare old_s public.medical_services; m public.medical_services;
begin
  perform public.app_require_admin();
  if nullif(trim(p_name),'') is null or length(trim(p_name))>120 or length(coalesce(p_description,''))>500
     or p_price is null or p_price<>trunc(p_price) or p_price not between 0 and 1000000000 then perform public.app_fail('VALIDATION'); end if;
  if p_id is null then
    insert into public.medical_services(name,description,price,is_active,updated_by)
    values (trim(p_name),coalesce(trim(p_description),''),p_price,coalesce(p_is_active,true),auth.uid()) returning * into m;
  else
    select * into old_s from public.medical_services where id=p_id for update;
    if not found then perform public.app_fail('NOT_FOUND'); end if;
    update public.medical_services set name=trim(p_name),description=coalesce(trim(p_description),''),price=p_price,is_active=coalesce(p_is_active,true),
      updated_by=auth.uid(),updated_at=now() where id=p_id returning * into m;
  end if;
  perform public.app_audit('admin','save_service','medical_service',m.id::text,case when p_id is not null then to_jsonb(old_s) end,to_jsonb(m));
  return m.id;
exception when unique_violation then raise exception 'NAME_TAKEN' using errcode='P0001';
end $$;

-- Đổi tài khoản nhận tiền là việc nhạy cảm: luôn ghi nhật ký và báo cho các quản trị viên khác.
create or replace function public.app_admin_save_payment_settings(p_bank_bin text, p_bank_name text, p_account_number text, p_account_name text) returns void
language plpgsql security definer set search_path='' as $$
declare old_s public.payment_settings; s public.payment_settings; who text;
  bin text := coalesce(trim(p_bank_bin),''); num text := upper(coalesce(replace(p_account_number,' ',''),'')); holder text := coalesce(trim(p_account_name),''); bank text := coalesce(trim(p_bank_name),'');
begin
  perform public.app_require_admin();
  if num='' then bin := ''; bank := ''; holder := '';
  elsif bin !~ '^[0-9]{6}$' or num !~ '^[A-Z0-9]{4,19}$' or length(holder) not between 2 and 60 or length(bank) not between 2 and 60 then perform public.app_fail('VALIDATION'); end if;
  select * into old_s from public.payment_settings where id='default' for update;
  insert into public.payment_settings(id,bank_bin,bank_name,account_number,account_name,updated_by) values ('default',bin,bank,num,holder,auth.uid())
  on conflict (id) do update set bank_bin=excluded.bank_bin,bank_name=excluded.bank_name,account_number=excluded.account_number,account_name=excluded.account_name,
    -- Đổi tài khoản: SePay có thể vẫn theo dõi tài khoản cũ, nên phải nối và bật lại.
    auto_confirm=payment_settings.auto_confirm and payment_settings.account_number=excluded.account_number and payment_settings.bank_bin=excluded.bank_bin,
    gateway_last_at=case when payment_settings.account_number=excluded.account_number and payment_settings.bank_bin=excluded.bank_bin then payment_settings.gateway_last_at end,
    gateway_since=case when payment_settings.account_number=excluded.account_number and payment_settings.bank_bin=excluded.bank_bin then payment_settings.gateway_since end,
    gateway_test=payment_settings.gateway_test and payment_settings.account_number=excluded.account_number and payment_settings.bank_bin=excluded.bank_bin,
    updated_by=excluded.updated_by,updated_at=now() returning * into s;
  select full_name into who from public.profiles where id=auth.uid();
  perform public.app_audit('admin','update_payment_settings','payment_settings','default',to_jsonb(old_s),to_jsonb(s));
  perform public.app_notify_admins('payment','Tài khoản nhận tiền đã thay đổi',coalesce(who,'Một quản trị viên')||case when num='' then ' đã tắt thanh toán trực tuyến.' else ' đã đổi sang '||bank||' · '||num||'.' end,
    '/admin/payment-settings','payment-settings-'||extract(epoch from now())::bigint);
end $$;

-- Tự động xác nhận chỉ đổi lời hướng dẫn cho bệnh nhân; tiền SePay báo về luôn được ghi nhận. Bật khi đã từng nhận tín hiệu.
create or replace function public.app_admin_set_auto_confirm(p_on boolean) returns void
language plpgsql security definer set search_path='' as $$
declare s public.payment_settings;
begin
  perform public.app_require_admin();
  if p_on is null then perform public.app_fail('VALIDATION'); end if;
  select * into s from public.payment_settings where id='default' for update;
  if p_on and coalesce(s.account_number,'')='' then perform public.app_fail('ONLINE_PAYMENT_OFF'); end if;
  if p_on and s.gateway_last_at is null then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if s.auto_confirm=p_on then return; end if;
  update public.payment_settings set auto_confirm=p_on,updated_by=auth.uid(),updated_at=now() where id='default';
  perform public.app_audit('admin','update_payment_settings','payment_settings','default',jsonb_build_object('auto_confirm',s.auto_confirm),jsonb_build_object('auto_confirm',p_on));
end $$;

-- SePay báo có tiền vào. Chỉ hàm sepay-webhook (sau khi đã kiểm chữ ký) và app_bank_sync gọi được.
-- p_tx.source: 'webhook' (mặc định) hoặc 'sync' (lấy bù qua API). Hai nguồn đánh mã khác nhau cho cùng một giao dịch.
-- Trả về: matched | review | duplicate | ignored. Lỗi thì không ghi gì, để SePay gửi lại.
create or replace function public.app_bank_transaction(p_provider text, p_tx jsonb) returns text
language plpgsql security definer set search_path='' as $$
declare s public.payment_settings; p public.payments; tx_id text := left(trim(p_tx->>'id'),64); amt numeric; words text; ids bigint[];
  acct text := upper(replace(coalesce(p_tx->>'account',''),' ','')); sub_acct text := upper(replace(coalesce(p_tx->>'sub_account',''),' ',''));
  ref text := left(trim(coalesce(p_tx->>'reference','')),100); body text := left(coalesce(p_tx->>'content',''),500);
  src text := coalesce(p_tx->>'source','webhook'); at_time timestamptz := now(); ours boolean; why text := ''; rid bigint;
begin
  if p_provider is null or p_provider not in ('sepay','sepay_test') or src not in ('webhook','sync')
     or coalesce(tx_id,'')='' or coalesce(p_tx->>'amount','') !~ '^[0-9]{1,12}$' then
    perform public.app_fail('VALIDATION');
  end if;
  amt := (p_tx->>'amount')::numeric;
  if amt=0 then perform public.app_fail('VALIDATION'); end if;
  if p_tx->>'time' ~ '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$' then
    begin at_time := (p_tx->>'time')::timestamp at time zone 'Asia/Ho_Chi_Minh'; exception when others then at_time := now(); end;
  elsif src='sync' then
    perform public.app_fail('VALIDATION'); -- Lấy bù phải có thời điểm chính xác để so trùng ở dưới.
  end if;

  -- Khóa dòng cài đặt: các lần gọi cùng lúc lần lượt đi qua đây, nên không có hai lần ghi cùng một giao dịch.
  select * into s from public.payment_settings where id='default' for update;
  ours := coalesce(s.account_number<>'' and s.account_number in (acct,sub_acct),false);
  -- Chỉ tin báo về đúng tài khoản trong app mới tính là đã kết nối; nhập sai số tài khoản thì không bật được tự động xác nhận.
  if ours and src='webhook' then
    update public.payment_settings set gateway_last_at=now(),gateway_since=coalesce(gateway_since,now()),gateway_test=(p_provider='sepay_test') where id='default';
  end if;
  if exists (select 1 from public.bank_transactions where provider=p_provider and provider_tx_id=tx_id) then return 'duplicate'; end if;
  -- Cùng một giao dịch đến từ nguồn kia. So chặt: thà hiện dư một dòng cho quản trị viên còn hơn bỏ sót một khoản tiền.
  if exists (select 1 from public.bank_transactions b where b.provider=p_provider and b.source<>src and b.amount=amt and b.transacted_at=at_time
             and b.reference_code=ref and (ref<>'' or b.content=body)) then return 'duplicate'; end if;

  -- Mã trong nội dung: CC000125 ở bất kỳ đâu (ngân hàng hay dán thêm chữ), hoặc kiểu cũ CC125 đứng riêng.
  words := upper(coalesce(p_tx->>'content','')||' '||coalesce(p_tx->>'code',''));
  select array_agg(distinct m[1]::bigint) into ids from (
    select regexp_matches(words,'CC([0-9]{6,12})(?![0-9])','g') m
    union all select regexp_matches(words,'(?:^|[^A-Z0-9])CC([1-9][0-9]{0,4})(?![0-9])','g')) found;
  select * into p from public.payments where id=any(ids)
  order by (status in ('pending','failed') and amount=amt) desc,(status in ('pending','failed')) desc,id desc limit 1;
  if p.id is not null then
    -- Cùng thứ tự khóa với app_settle_payment, rồi đọc lại vì có thể vừa đổi.
    perform 1 from public.appointments where id=p.appointment_id for update;
    select * into p from public.payments where id=p.id for update;
  end if;

  -- Tài khoản khác của chủ phòng khám: không lưu, trừ khi rõ ràng là tiền trả cho một khoản đang chờ.
  if not ours and (p.id is null or p.status not in ('pending','failed')) then return 'ignored'; end if;

  if not ours then why := 'other_account';
  elsif ids is null then why := 'no_code';
  elsif p.id is null then why := 'not_found';
  elsif p.status in ('pending','failed') then
    if p.amount<>amt then why := 'wrong_amount'; end if;
  -- Quản trị viên đã đối chiếu sao kê và bấm nhận trước khi SePay báo: vẫn là khoản tiền đó.
  elsif not (p.status='paid' and p.method='bank_transfer' and p.amount=amt
             and not exists (select 1 from public.bank_transactions b where b.payment_id=p.id)) then why := 'already_paid';
  end if;

  insert into public.bank_transactions(provider,provider_tx_id,source,bank_name,account_number,reference_code,content,amount,transacted_at,payment_id,status,reason)
  values (p_provider,tx_id,src,left(coalesce(p_tx->>'bank',''),60),left(coalesce(nullif(sub_acct,''),acct),40),ref,
    body,amt,at_time,p.id,case when why='' then 'matched' else 'review' end,why) returning id into rid;

  if why='' then
    if p.status<>'paid' then
      -- Lấy bù muộn: lượt khám vẫn tính theo lúc bệnh nhân chuyển tiền (fee_paid_at).
      if src='sync' then update public.payments set reported_at=coalesce(reported_at,at_time) where id=p.id; end if;
      perform public.app_settle_payment(p.id,'bank_transfer');
      perform public.app_audit('system','receive_payment','payment',p.id::text,null,
        jsonb_build_object('amount',amt,'method','bank_transfer','type',p.payment_type,'provider',p_provider,'source',src,'bank_transaction',rid));
    end if;
    return 'matched';
  end if;
  if why in ('wrong_amount','other_account') and p.status='pending' then
    -- Tiền đã đi: giữ chỗ và báo "đang kiểm tra" cho tới khi quản trị viên xử lý.
    update public.payments set reported_at=coalesce(reported_at,now()) where id=p.id;
    perform public.app_notify(p.patient_id,'payment','Phòng khám đang kiểm tra khoản chuyển của bạn',
      case when why='wrong_amount' then 'Đã nhận '||public.app_vnd(amt)||', khác số cần trả '||public.app_vnd(p.amount)||'.' else 'Tiền không vào đúng tài khoản nhận tiền hiện tại.' end
      ||' Phòng khám sẽ báo lại cho bạn.','/client/payments','bank-'||rid);
  end if;
  perform public.app_notify_admins('payment','Có khoản chuyển cần xử lý','Nhận '||public.app_vnd(amt)||', '||case why
      when 'no_code' then 'không có mã thanh toán.' when 'not_found' then 'mã thanh toán không tồn tại.'
      when 'wrong_amount' then 'khác số cần trả '||public.app_vnd(p.amount)||'.' when 'already_paid' then 'nhưng khoản này đã được trả trước đó.'
      else 'vào tài khoản khác với tài khoản trong app.' end,'/admin/cashier','bank-'||rid);
  return 'review';
end $$;

-- Tìm giao dịch bị lỡ: SePay chỉ gửi lại trong khoảng 33 phút, máy chủ ngừng lâu hơn thì phải hỏi lại qua API (hàm sepay-sync).
-- Bước 1, bằng quyền của quản trị viên: trả về thời điểm bắt đầu tìm. Không tìm trước lúc nối SePay, để tiền cũ trong tài khoản không lẫn vào.
create or replace function public.app_admin_bank_sync_start() returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.payment_settings;
begin
  perform public.app_require_admin();
  select * into s from public.payment_settings where id='default' for update;
  if coalesce(s.account_number,'')='' then perform public.app_fail('ONLINE_PAYMENT_OFF'); end if;
  if s.gateway_since is null then perform public.app_fail('BANK_SYNC_OFF'); end if;
  if s.synced_at>now()-interval '1 minute' then perform public.app_fail('TOO_MANY_REQUESTS'); end if;
  update public.payment_settings set synced_at=now() where id='default';
  return jsonb_build_object('from',to_char(greatest(s.gateway_since,now()-interval '7 days') at time zone 'Asia/Ho_Chi_Minh','YYYY-MM-DD HH24:MI:SS'));
end $$;

-- Bước 2, chỉ hàm sepay-sync gọi được (service_role): ghi bù từng giao dịch. Một dòng lỗi không làm hỏng các dòng khác.
create or replace function public.app_bank_sync(p_provider text, p_list jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tx jsonb; answer text; added integer := 0; matched integer := 0; failed integer := 0;
begin
  if p_list is null or jsonb_typeof(p_list)<>'array' then perform public.app_fail('VALIDATION'); end if;
  if jsonb_array_length(p_list)>100 then perform public.app_fail('VALIDATION'); end if;
  for tx in select e.value from jsonb_array_elements(p_list) with ordinality e(value,n) order by e.n loop
    begin
      answer := public.app_bank_transaction(p_provider,tx||'{"source":"sync"}'::jsonb);
      if answer in ('matched','review') then added := added+1; end if;
      if answer='matched' then matched := matched+1; end if;
    exception when others then
      failed := failed+1;
      raise warning 'app_bank_sync: % (%)',sqlerrm,sqlstate;
    end;
  end loop;
  return jsonb_build_object('added',added,'matched',matched,'failed',failed);
end $$;

-- Quản trị viên xử lý giao dịch app không tự khớp được:
--   accept: ghi nhận cho một khoản thu theo số tiền thực nhận (thừa thì vào "Cần hoàn", thiếu thì thu phần còn lại tại quầy);
--   dismiss: đã xử lý bên ngoài app (chuyển trả, tiền không phải của bệnh nhân), bắt buộc ghi chú.
create or replace function public.app_admin_resolve_bank_transaction(p_id bigint, p_action text, p_payment_id bigint default null, p_note text default '') returns void
language plpgsql security definer set search_path='' as $$
declare b public.bank_transactions; p public.payments; asked numeric;
begin
  perform public.app_require_admin();
  if p_action is null or p_action not in ('accept','dismiss') or length(coalesce(p_note,''))>500 then perform public.app_fail('VALIDATION'); end if;
  select * into b from public.bank_transactions where id=p_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if b.status<>'review' then perform public.app_fail('STATE_CHANGED'); end if;

  if p_action='dismiss' then
    if nullif(trim(p_note),'') is null then perform public.app_fail('REASON_REQUIRED'); end if;
    update public.bank_transactions set status='dismissed',note=trim(p_note),resolved_by=auth.uid(),resolved_at=now() where id=b.id;
    perform public.app_audit('admin','dismiss_bank_transaction','bank_transaction',b.id::text,null,jsonb_build_object('amount',b.amount,'reason',b.reason),p_note);
    return;
  end if;

  select * into p from public.payments where id=coalesce(p_payment_id,b.payment_id);
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  perform 1 from public.appointments where id=p.appointment_id for update;
  select * into p from public.payments where id=p.id for update;
  if not found or p.status not in ('pending','failed') then perform public.app_fail('STATE_CHANGED'); end if;
  -- Dịch vụ phải trả đủ mới được làm, không có trả một phần.
  if p.payment_type='service' and b.amount<p.amount then perform public.app_fail('VALIDATION'); end if;
  asked := p.amount;
  if b.amount<>asked then update public.payments set amount=b.amount where id=p.id; end if;
  perform public.app_settle_payment(p.id,'bank_transfer');
  if p.payment_type='service' and b.amount>asked then
    update public.payments set refund_due=least(amount,refund_due+b.amount-asked),refund_reason=case when refund_reason='' then 'overpaid' else refund_reason end where id=p.id;
  end if;
  update public.bank_transactions set status='matched',payment_id=p.id,note=coalesce(trim(p_note),''),resolved_by=auth.uid(),resolved_at=now() where id=b.id;
  perform public.app_audit('admin','receive_payment','payment',p.id::text,jsonb_build_object('amount',asked),
    jsonb_build_object('amount',b.amount,'method','bank_transfer','type',p.payment_type,'bank_transaction',b.id),p_note);
end $$;

-- Bác sĩ chỉ định dịch vụ trong ca khám. Bệnh nhân chọn đồng ý hoặc không từng mục, chưa đồng ý thì chưa tính tiền.
create or replace function public.app_order_services(p_appointment_id bigint, p_service_ids bigint[]) returns integer
language plpgsql security definer set search_path='' as $$
declare doc uuid := public.app_require_doctor(); a public.appointments; n integer; names text; total numeric; last_id bigint;
begin
  select * into a from public.appointments where id=p_appointment_id and doctor_id=doc for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status<>'confirmed' or (a.started_at is null and a.awaiting_results_at is null) then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  if coalesce(cardinality(p_service_ids),0) not between 1 and 30 then perform public.app_fail('VALIDATION'); end if;
  if (select count(*) from public.medical_services where id=any(p_service_ids) and is_active)<>(select count(distinct x) from unnest(p_service_ids) x) then perform public.app_fail('NOT_FOUND'); end if;
  with made as (
    insert into public.service_orders(appointment_id,patient_id,doctor_id,service_id,name,price)
    select a.id,a.patient_id,doc,m.id,m.name,m.price from public.medical_services m
    where m.id=any(p_service_ids) and not exists (select 1 from public.service_orders o where o.appointment_id=a.id and o.service_id=m.id and o.status in ('proposed','accepted'))
    order by m.name returning *)
  select count(*),string_agg(name,', '),coalesce(sum(price),0),max(id) into n,names,total,last_id from made;
  if n=0 then perform public.app_fail('DUPLICATE_REQUEST'); end if;
  perform public.app_notify(a.patient_id,'service_order','Bác sĩ đề nghị làm thêm dịch vụ',names||'. Tổng '||public.app_vnd(total)||'. Bạn xem và chọn đồng ý hoặc không.','/client/services?id='||a.id,'service-'||last_id);
  return n;
end $$;

-- Gom các dịch vụ đã đồng ý, chưa trả vào một khoản cần thu. Khoản bệnh nhân đã báo chuyển thì giữ nguyên số tiền.
create or replace function public.app_charge_services(p_appointment_id bigint) returns void
language plpgsql security definer set search_path='' as $$
declare p public.payments; who uuid; total numeric;
begin
  select patient_id into who from public.appointments where id=p_appointment_id;
  update public.service_orders set paid_at=now() where appointment_id=p_appointment_id and status='accepted' and price=0 and paid_at is null;
  select * into p from public.payments where appointment_id=p_appointment_id and payment_type='service' and status='pending' and reported_at is null order by id limit 1 for update;
  select coalesce(sum(o.price),0) into total from public.service_orders o where o.appointment_id=p_appointment_id and o.status in ('accepted','done') and o.paid_at is null
    and (o.payment_id is null or o.payment_id=p.id);
  if total=0 then
    if p.id is not null then
      update public.service_orders set payment_id=null where payment_id=p.id;
      delete from public.payments where id=p.id;
    end if;
    return;
  end if;
  if p.id is null then
    insert into public.payments(appointment_id,patient_id,amount,payment_type,method) values (p_appointment_id,who,total,'service','bank_transfer') returning * into p;
  else
    update public.payments set amount=total where id=p.id;
  end if;
  update public.service_orders set payment_id=case when status in ('accepted','done') then p.id end
  where appointment_id=p_appointment_id and paid_at is null and (payment_id is null or payment_id=p.id);
end $$;

-- Bệnh nhân duyệt chi phí. Bác sĩ hoặc quầy lễ tân chọn hộ được cho người không dùng điện thoại (nhật ký ghi rõ ai chọn).
create or replace function public.app_decide_services(p_appointment_id bigint, p_accept bigint[], p_decline bigint[]) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid(); a public.appointments; n integer; want integer; doc_user uuid; who text; yes text; no text;
begin
  if me is null or not public.has_required_aal() then perform public.app_fail('FORBIDDEN'); end if;
  select * into a from public.appointments where id=p_appointment_id and (patient_id=me or doctor_id=public.current_doctor_id() or public.is_admin()) for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if a.status<>'confirmed' then perform public.app_fail('ACTION_NOT_ALLOWED'); end if;
  p_accept := coalesce(p_accept,'{}'); p_decline := coalesce(p_decline,'{}');
  want := (select count(distinct x) from unnest(p_accept||p_decline) x);
  if want=0 or p_accept && p_decline then perform public.app_fail('VALIDATION'); end if;
  -- Đổi ý từ đồng ý sang không vẫn được, miễn là chưa trả và chưa báo chuyển tiền.
  update public.service_orders o set status=case when o.id=any(p_accept) then 'accepted' else 'declined' end,decided_by=me,decided_at=now()
  where o.appointment_id=a.id and ((o.status='proposed' and o.id=any(p_accept||p_decline))
    or (o.status='accepted' and o.id=any(p_decline) and (o.paid_at is null or o.price=0)
        and not exists (select 1 from public.payments p where p.id=o.payment_id and p.reported_at is not null)));
  get diagnostics n = row_count;
  if n<>want then perform public.app_fail('STATE_CHANGED'); end if;
  perform public.app_charge_services(a.id);
  if me=a.patient_id then
    select d.profile_id into doc_user from public.doctors d where d.id=a.doctor_id;
    select full_name into who from public.profiles where id=me;
    select string_agg(name,', ' order by id) filter (where id=any(p_accept)), string_agg(name,', ' order by id) filter (where id=any(p_decline)) into yes,no from public.service_orders where appointment_id=a.id;
    perform public.app_notify(doc_user,'service_order',who||' đã trả lời dịch vụ',concat_ws('. ','Đồng ý: '||yes,'Không làm: '||no)||'.','/doctor/appointment/'||a.id,'decide-'||a.id||'-'||extract(epoch from now())::bigint);
  end if;
end $$;

-- Đánh dấu đã làm / không làm được. Phải trả tiền trước khi làm, trừ cấp cứu (làm trước, thu sau).
create or replace function public.app_finish_service(p_order_id bigint, p_done boolean) returns void
language plpgsql security definer set search_path='' as $$
declare o public.service_orders; a public.appointments;
begin
  select * into o from public.service_orders where id=p_order_id;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  a := public.app_lock_receivable(o.appointment_id);
  select * into o from public.service_orders where id=p_order_id for update;
  if p_done is null then perform public.app_fail('VALIDATION'); end if;
  if o.status<>'accepted' or a.status<>'confirmed' then perform public.app_fail('STATE_CHANGED'); end if;
  if p_done then
    if o.paid_at is null and a.priority<>'emergency' then perform public.app_fail('PAYMENT_REQUIRED'); end if;
    update public.service_orders set status='done',done_at=now() where id=o.id;
    return;
  end if;
  update public.service_orders set status='cancelled' where id=o.id;
  if o.paid_at is not null and o.price>0 then
    update public.payments set refund_due=least(amount-refunded_amount,refund_due+o.price),refund_reason='service_not_done' where id=o.payment_id and status='paid';
    perform public.app_notify(a.patient_id,'payment','Sẽ hoàn tiền dịch vụ chưa làm',o.name||' không thực hiện được. Phòng khám sẽ hoàn '||public.app_vnd(o.price)||'.','/client/payments','undone-'||o.id);
  else
    perform public.app_charge_services(a.id);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 8f. BẢN ĐỒ TRONG BỆNH VIỆN (tòa nhà, tầng, phòng, lối đi, mã QR định vị)
-- Thay thế supabase/migrations/20261226_003 (file đó dùng mã kiểu TEXT cho chuyên khoa và thiếu phân quyền ở 7 bảng).
-- Bệnh nhân và bác sĩ chỉ thấy bản đã xuất bản. Bản đã xuất bản không sửa được, trừ việc đóng/mở lối đi.
-- ---------------------------------------------------------------------
create table if not exists public.indoor_buildings (
  id          text primary key default 'bld-' || gen_random_uuid()::text,
  branch_id   text not null references public.branches(id) on delete restrict,
  code        text not null check (length(trim(code)) between 1 and 40),
  name        text not null check (length(trim(name)) between 1 and 200),
  zone_name   text not null default '',
  description text not null default '',
  sort_order  integer not null default 1,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (branch_id, code),
  unique (id, branch_id)
);

create table if not exists public.indoor_floors (
  id                      text primary key default 'fl-' || gen_random_uuid()::text,
  branch_id               text not null,
  building_id             text not null,
  floor_number            integer not null check (floor_number between -20 and 200),
  name                    text not null check (length(trim(name)) between 1 and 200),
  width_meters            double precision not null check (width_meters > 0 and width_meters <= 2000),
  height_meters           double precision not null check (height_meters > 0 and height_meters <= 2000),
  reference_image_uri     text not null default '' check (length(reference_image_uri) <= 2000),
  reference_image_opacity double precision not null default 0.45 check (reference_image_opacity between 0 and 1),
  reference_scale         double precision not null default 1 check (reference_scale > 0),
  sort_order              integer not null default 1,
  is_active               boolean not null default true,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  foreign key (building_id, branch_id) references public.indoor_buildings(id, branch_id) on delete restrict
);
create index if not exists idx_indoor_floors_building on public.indoor_floors(building_id);
create index if not exists idx_indoor_floors_branch on public.indoor_floors(branch_id);

create table if not exists public.indoor_map_versions (
  id                text primary key default 'mv-' || gen_random_uuid()::text,
  branch_id         text not null references public.branches(id) on delete restrict,
  version_number    integer not null check (version_number >= 1),
  status            text not null default 'draft' check (status in ('draft','published','archived')),
  title             text not null,
  notes             text not null default '',
  parent_version_id text references public.indoor_map_versions(id) on delete set null,
  created_by        uuid references public.profiles(id) on delete set null,
  published_by      uuid references public.profiles(id) on delete set null,
  published_at      timestamptz,
  archived_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (branch_id, version_number)
);
create unique index if not exists uq_indoor_published on public.indoor_map_versions(branch_id) where status='published';

create table if not exists public.indoor_map_objects (
  id             text primary key,
  map_version_id text not null references public.indoor_map_versions(id) on delete cascade,
  branch_id      text not null references public.branches(id) on delete restrict,
  building_id    text not null references public.indoor_buildings(id) on delete restrict,
  floor_id       text not null references public.indoor_floors(id) on delete restrict,
  object_type    text not null,
  x              double precision not null,
  y              double precision not null,
  width          double precision not null check (width > 0),
  height         double precision not null check (height > 0),
  code           text not null default '',
  name           text not null default '',
  department     text not null default '',
  specialty_id   bigint references public.specialties(id) on delete set null,
  doctor_ids     uuid[] not null default '{}',
  service_tags   text[] not null default '{}',
  description    text not null default '',
  is_walkable    boolean not null default false,
  is_restricted  boolean not null default false,
  is_active      boolean not null default true,
  is_visible     boolean not null default true,
  entry_node_id  text,
  sort_order     integer not null default 1
);
create index if not exists idx_indoor_objects_version on public.indoor_map_objects(map_version_id);

create table if not exists public.indoor_nav_nodes (
  id                 text primary key,
  map_version_id     text not null references public.indoor_map_versions(id) on delete cascade,
  branch_id          text not null references public.branches(id) on delete restrict,
  building_id        text not null references public.indoor_buildings(id) on delete restrict,
  floor_id           text not null references public.indoor_floors(id) on delete restrict,
  x                  double precision not null,
  y                  double precision not null,
  node_type          text not null,
  label              text not null default '',
  room_id            text,
  connector_group_id text,
  is_public_start    boolean not null default false,
  is_active          boolean not null default true,
  unique (map_version_id, id)
);

create table if not exists public.indoor_nav_edges (
  id                    text primary key,
  map_version_id        text not null references public.indoor_map_versions(id) on delete cascade,
  branch_id             text not null references public.branches(id) on delete restrict,
  from_node_id          text not null,
  to_node_id            text not null,
  distance_meters       double precision not null check (distance_meters > 0),
  edge_type             text not null,
  is_bidirectional      boolean not null default true,
  is_open               boolean not null default true,
  closed_reason         text not null default '',
  wheelchair_accessible boolean not null default true,
  is_restricted         boolean not null default false,
  restriction_note      text not null default '',
  foreign key (map_version_id, from_node_id) references public.indoor_nav_nodes(map_version_id, id) on delete cascade,
  foreign key (map_version_id, to_node_id) references public.indoor_nav_nodes(map_version_id, id) on delete cascade
);
create index if not exists idx_indoor_edges_from on public.indoor_nav_edges(map_version_id, from_node_id);
create index if not exists idx_indoor_edges_to on public.indoor_nav_edges(map_version_id, to_node_id);

-- Mã QR giữ nguyên qua các phiên bản để bảng QR đã dán không phải in lại.
create table if not exists public.indoor_qr_locations (
  id             text not null,
  map_version_id text not null references public.indoor_map_versions(id) on delete cascade,
  branch_id      text not null references public.branches(id) on delete restrict,
  building_id    text not null references public.indoor_buildings(id) on delete restrict,
  floor_id       text not null references public.indoor_floors(id) on delete restrict,
  node_id        text not null,
  qr_code        text not null check (length(qr_code) <= 300),
  label          text not null check (length(trim(label)) between 1 and 200),
  location_hint  text not null default '',
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  primary key (map_version_id, id),
  foreign key (map_version_id, node_id) references public.indoor_nav_nodes(map_version_id, id) on delete cascade
);
create index if not exists idx_indoor_qr_code on public.indoor_qr_locations(qr_code);

create table if not exists public.indoor_map_change_history (
  id             bigint generated always as identity primary key,
  branch_id      text not null references public.branches(id) on delete restrict,
  map_version_id text references public.indoor_map_versions(id) on delete set null,
  action         text not null,
  actor_id       uuid references public.profiles(id) on delete set null,
  actor_name     text not null default '',
  summary        text not null default '',
  created_at     timestamptz not null default now()
);
create index if not exists idx_indoor_history_branch on public.indoor_map_change_history(branch_id, id desc);

do $$
declare t text;
begin
  foreach t in array array['indoor_buildings','indoor_floors','indoor_map_versions','indoor_map_objects','indoor_nav_nodes',
    'indoor_nav_edges','indoor_qr_locations','indoor_map_change_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists app_read on public.%I', t);
  end loop;
  -- Truy vấn con vẫn tuân theo RLS của indoor_map_versions, nên bản nháp và bản lưu trữ chỉ quản trị viên đọc được.
  foreach t in array array['indoor_map_objects','indoor_nav_nodes','indoor_nav_edges','indoor_qr_locations'] loop
    execute format('create policy app_read on public.%I for select to authenticated using (map_version_id in (select v.id from public.indoor_map_versions v))', t);
  end loop;
end $$;
create policy app_read on public.indoor_buildings for select to authenticated using (public.has_required_aal());
create policy app_read on public.indoor_floors for select to authenticated using (public.has_required_aal());
create policy app_read on public.indoor_map_versions for select to authenticated
  using (public.has_required_aal() and (status='published' or public.is_admin()));
create policy app_read on public.indoor_map_change_history for select to authenticated
  using (public.has_required_aal() and public.is_admin());

create or replace function public.app_indoor_log(p_branch_id text, p_version_id text, p_action text, p_summary text) returns void
language sql security definer set search_path='' as $$
  insert into public.indoor_map_change_history(branch_id,map_version_id,action,actor_id,actor_name,summary)
  values (p_branch_id,p_version_id,p_action,auth.uid(),coalesce((select full_name from public.profiles where id=auth.uid()),''),p_summary);
$$;

create or replace function public.app_admin_save_indoor_building(p_building jsonb) returns public.indoor_buildings
language plpgsql security definer set search_path='' as $$
declare b public.indoor_buildings; bid text := nullif(p_building->>'id','');
begin
  perform public.app_require_admin();
  if bid is null then
    if not exists (select 1 from public.branches where id=p_building->>'branch_id') then perform public.app_fail('NOT_FOUND'); end if;
    insert into public.indoor_buildings(branch_id,code,name,zone_name,description,sort_order,is_active)
    values (p_building->>'branch_id',upper(trim(p_building->>'code')),trim(p_building->>'name'),coalesce(trim(p_building->>'zone_name'),''),
      coalesce(trim(p_building->>'description'),''),
      coalesce((p_building->>'sort_order')::integer,(select count(*)+1 from public.indoor_buildings where branch_id=p_building->>'branch_id')),
      coalesce((p_building->>'is_active')::boolean,true)) returning * into b;
  else
    update public.indoor_buildings set code=upper(trim(p_building->>'code')),name=trim(p_building->>'name'),
      zone_name=coalesce(trim(p_building->>'zone_name'),zone_name),description=coalesce(trim(p_building->>'description'),description),
      sort_order=coalesce((p_building->>'sort_order')::integer,sort_order),is_active=coalesce((p_building->>'is_active')::boolean,is_active),
      updated_at=clock_timestamp()
    where id=bid and branch_id=p_building->>'branch_id' returning * into b;
    if not found then perform public.app_fail('NOT_FOUND'); end if;
  end if;
  perform public.app_indoor_log(b.branch_id,null,case when bid is null then 'create_building' else 'update_building' end,
    case when bid is null then 'Tạo' else 'Cập nhật' end||' tòa nhà '||b.name||' ('||b.code||')');
  return b;
exception
  when unique_violation then raise exception 'NAME_TAKEN' using errcode='P0001';
  when check_violation or not_null_violation or data_exception then raise exception 'VALIDATION' using errcode='P0001';
end $$;

create or replace function public.app_admin_save_indoor_floor(p_floor jsonb) returns public.indoor_floors
language plpgsql security definer set search_path='' as $$
declare f public.indoor_floors; building text; fid text := nullif(p_floor->>'id','');
begin
  perform public.app_require_admin();
  select name into building from public.indoor_buildings where id=p_floor->>'building_id' and branch_id=p_floor->>'branch_id';
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if fid is null then
    insert into public.indoor_floors(branch_id,building_id,floor_number,name,width_meters,height_meters,reference_image_uri,reference_image_opacity,reference_scale,sort_order,is_active)
    values (p_floor->>'branch_id',p_floor->>'building_id',(p_floor->>'floor_number')::integer,trim(p_floor->>'name'),
      (p_floor->>'width_meters')::double precision,(p_floor->>'height_meters')::double precision,coalesce(trim(p_floor->>'reference_image_uri'),''),
      coalesce((p_floor->>'reference_image_opacity')::double precision,0.45),coalesce((p_floor->>'reference_scale')::double precision,1),
      (p_floor->>'floor_number')::integer,coalesce((p_floor->>'is_active')::boolean,true)) returning * into f;
  else
    update public.indoor_floors set floor_number=(p_floor->>'floor_number')::integer,name=trim(p_floor->>'name'),
      width_meters=(p_floor->>'width_meters')::double precision,height_meters=(p_floor->>'height_meters')::double precision,
      reference_image_uri=coalesce(trim(p_floor->>'reference_image_uri'),reference_image_uri),
      reference_image_opacity=coalesce((p_floor->>'reference_image_opacity')::double precision,reference_image_opacity),
      reference_scale=coalesce((p_floor->>'reference_scale')::double precision,reference_scale),
      is_active=coalesce((p_floor->>'is_active')::boolean,is_active),updated_at=clock_timestamp()
    where id=fid and building_id=p_floor->>'building_id' returning * into f;
    if not found then perform public.app_fail('NOT_FOUND'); end if;
  end if;
  perform public.app_indoor_log(f.branch_id,null,case when fid is null then 'create_floor' else 'update_floor' end,
    case when fid is null then 'Tạo ' else 'Cập nhật ' end||f.name||' ('||building||')');
  return f;
exception
  when check_violation or not_null_violation or data_exception then raise exception 'VALIDATION' using errcode='P0001';
end $$;

-- Bản nháp mới: nhân bản từ p_source_id, nếu không có thì từ bản đang xuất bản, hoặc để trống khi p_empty.
create or replace function public.app_admin_create_indoor_draft(p_branch_id text, p_title text default '', p_notes text default '', p_source_id text default null, p_empty boolean default false)
returns text language plpgsql security definer set search_path='' as $$
declare v public.indoor_map_versions; src text; n integer;
begin
  perform public.app_require_admin();
  -- Hai quản trị viên bấm cùng lúc phải nhận hai số phiên bản khác nhau.
  perform 1 from public.branches where id=p_branch_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if not coalesce(p_empty,false) then
    select id into src from public.indoor_map_versions where branch_id=p_branch_id and (id=p_source_id or (p_source_id is null and status='published'));
    if src is null and p_source_id is not null then perform public.app_fail('NOT_FOUND'); end if;
  end if;
  select coalesce(max(version_number),0)+1 into n from public.indoor_map_versions where branch_id=p_branch_id;
  insert into public.indoor_map_versions(branch_id,version_number,title,notes,parent_version_id,created_by)
  values (p_branch_id,n,coalesce(nullif(trim(p_title),''),'Bản nháp v'||n),coalesce(trim(p_notes),''),src,auth.uid()) returning * into v;
  if src is not null then
    insert into public.indoor_nav_nodes(id,map_version_id,branch_id,building_id,floor_id,x,y,node_type,label,room_id,connector_group_id,is_public_start,is_active)
    select 'n-'||md5(v.id||o.id),v.id,branch_id,building_id,floor_id,x,y,node_type,label,
      (select 'obj-'||md5(v.id||r.id) from public.indoor_map_objects r where r.id=o.room_id and r.map_version_id=src),connector_group_id,is_public_start,is_active
    from public.indoor_nav_nodes o where map_version_id=src;
    insert into public.indoor_map_objects(id,map_version_id,branch_id,building_id,floor_id,object_type,x,y,width,height,code,name,department,specialty_id,
      doctor_ids,service_tags,description,is_walkable,is_restricted,is_active,is_visible,entry_node_id,sort_order)
    select 'obj-'||md5(v.id||o.id),v.id,branch_id,building_id,floor_id,object_type,x,y,width,height,code,name,department,specialty_id,
      doctor_ids,service_tags,description,is_walkable,is_restricted,is_active,is_visible,
      (select 'n-'||md5(v.id||r.id) from public.indoor_nav_nodes r where r.id=o.entry_node_id and r.map_version_id=src),sort_order
    from public.indoor_map_objects o where map_version_id=src;
    insert into public.indoor_nav_edges(id,map_version_id,branch_id,from_node_id,to_node_id,distance_meters,edge_type,is_bidirectional,is_open,closed_reason,
      wheelchair_accessible,is_restricted,restriction_note)
    select 'e-'||md5(v.id||o.id),v.id,branch_id,'n-'||md5(v.id||from_node_id),'n-'||md5(v.id||to_node_id),distance_meters,edge_type,is_bidirectional,is_open,
      closed_reason,wheelchair_accessible,is_restricted,restriction_note
    from public.indoor_nav_edges o where map_version_id=src;
    insert into public.indoor_qr_locations(id,map_version_id,branch_id,building_id,floor_id,node_id,qr_code,label,location_hint,is_active,created_at)
    select id,v.id,branch_id,building_id,floor_id,'n-'||md5(v.id||node_id),qr_code,label,location_hint,is_active,created_at
    from public.indoor_qr_locations o where map_version_id=src;
  end if;
  perform public.app_indoor_log(p_branch_id,v.id,'create_draft','Tạo bản nháp v'||n);
  return v.id;
end $$;

-- Lưu toàn bộ phòng, điểm và lối đi của một bản nháp. Mã QR của điểm còn tồn tại được giữ nguyên.
create or replace function public.app_admin_save_indoor_draft(p_version_id text, p_expected_updated_at timestamptz, p_objects jsonb, p_nodes jsonb, p_edges jsonb, p_title text default null, p_notes text default null)
returns void language plpgsql security definer set search_path='' as $$
declare v public.indoor_map_versions; n integer; part jsonb;
begin
  perform public.app_require_admin();
  select * into v from public.indoor_map_versions where id=p_version_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if v.status<>'draft' then perform public.app_fail('INDOOR_VERSION_LOCKED'); end if;
  if p_expected_updated_at is not null and v.updated_at<>p_expected_updated_at then perform public.app_fail('CONFLICT'); end if;
  foreach part in array array[p_objects,p_nodes,p_edges] loop
    if jsonb_typeof(part) is distinct from 'array' or jsonb_array_length(part)>5000 then perform public.app_fail('VALIDATION'); end if;
  end loop;

  delete from public.indoor_nav_edges where map_version_id=v.id;
  delete from public.indoor_map_objects where map_version_id=v.id;
  delete from public.indoor_nav_nodes where map_version_id=v.id and id not in (select e->>'id' from jsonb_array_elements(p_nodes) e where e->>'id' is not null);

  -- Tầng phải thuộc đúng chi nhánh; dòng nào không khớp thì không được ghi và bị phát hiện khi đếm.
  insert into public.indoor_nav_nodes(id,map_version_id,branch_id,building_id,floor_id,x,y,node_type,label,room_id,connector_group_id,is_public_start,is_active)
  select r.id,v.id,v.branch_id,f.building_id,f.id,r.x,r.y,r.node_type,r.label,r.room_id,r.connector_group_id,r.is_public_start,r.is_active
  from jsonb_populate_recordset(null::public.indoor_nav_nodes,p_nodes) r join public.indoor_floors f on f.id=r.floor_id and f.branch_id=v.branch_id
  on conflict (id) do update set building_id=excluded.building_id,floor_id=excluded.floor_id,x=excluded.x,y=excluded.y,node_type=excluded.node_type,label=excluded.label,
    room_id=excluded.room_id,connector_group_id=excluded.connector_group_id,is_public_start=excluded.is_public_start,is_active=excluded.is_active
  where indoor_nav_nodes.map_version_id=v.id;
  get diagnostics n = row_count;
  if n<>jsonb_array_length(p_nodes) then perform public.app_fail('VALIDATION'); end if;
  update public.indoor_qr_locations q set building_id=d.building_id,floor_id=d.floor_id from public.indoor_nav_nodes d
  where q.map_version_id=v.id and d.map_version_id=v.id and d.id=q.node_id and q.floor_id<>d.floor_id;

  insert into public.indoor_map_objects(id,map_version_id,branch_id,building_id,floor_id,object_type,x,y,width,height,code,name,department,specialty_id,
    doctor_ids,service_tags,description,is_walkable,is_restricted,is_active,is_visible,entry_node_id,sort_order)
  select r.id,v.id,v.branch_id,f.building_id,f.id,r.object_type,r.x,r.y,r.width,r.height,r.code,r.name,r.department,r.specialty_id,
    r.doctor_ids,r.service_tags,r.description,r.is_walkable,r.is_restricted,r.is_active,r.is_visible,r.entry_node_id,r.sort_order
  from jsonb_populate_recordset(null::public.indoor_map_objects,p_objects) r join public.indoor_floors f on f.id=r.floor_id and f.branch_id=v.branch_id;
  get diagnostics n = row_count;
  if n<>jsonb_array_length(p_objects) then perform public.app_fail('VALIDATION'); end if;

  insert into public.indoor_nav_edges(id,map_version_id,branch_id,from_node_id,to_node_id,distance_meters,edge_type,is_bidirectional,is_open,closed_reason,
    wheelchair_accessible,is_restricted,restriction_note)
  select r.id,v.id,v.branch_id,r.from_node_id,r.to_node_id,r.distance_meters,r.edge_type,r.is_bidirectional,r.is_open,r.closed_reason,
    r.wheelchair_accessible,r.is_restricted,r.restriction_note
  from jsonb_populate_recordset(null::public.indoor_nav_edges,p_edges) r;

  update public.indoor_map_versions set title=coalesce(nullif(trim(p_title),''),title),notes=coalesce(trim(p_notes),notes),updated_at=clock_timestamp() where id=v.id;
  perform public.app_indoor_log(v.branch_id,v.id,'save_draft','Lưu bản nháp v'||v.version_number);
exception
  when unique_violation or check_violation or not_null_violation or foreign_key_violation or cardinality_violation or data_exception then
    raise exception 'VALIDATION' using errcode='P0001';
end $$;

-- Xuất bản một bản nháp, hoặc khôi phục một bản đã lưu trữ. App kiểm tra đường đi (src/core/domain/indoor-validation.ts) trước khi gọi;
-- p_expected_updated_at bảo đảm nội dung được xuất bản đúng là nội dung vừa kiểm tra.
create or replace function public.app_admin_publish_indoor_map(p_version_id text, p_expected_updated_at timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare v public.indoor_map_versions; restore boolean; label text;
begin
  perform public.app_require_admin();
  perform 1 from public.branches b join public.indoor_map_versions m on m.branch_id=b.id where m.id=p_version_id for update of b;
  select * into v from public.indoor_map_versions where id=p_version_id for update;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if v.status='published' then perform public.app_fail('INDOOR_VERSION_LOCKED'); end if;
  if p_expected_updated_at is null or v.updated_at<>p_expected_updated_at then perform public.app_fail('CONFLICT'); end if;
  if not exists (select 1 from public.indoor_nav_edges where map_version_id=v.id)
     or not exists (select 1 from public.indoor_nav_nodes where map_version_id=v.id and node_type='entrance' and is_active) then perform public.app_fail('INDOOR_MAP_INVALID'); end if;
  restore := v.status='archived';
  update public.indoor_map_versions set status='archived',archived_at=now(),updated_at=clock_timestamp() where branch_id=v.branch_id and status='published';
  update public.indoor_map_versions set status='published',archived_at=null,published_by=auth.uid(),published_at=now(),updated_at=clock_timestamp() where id=v.id;
  label := case when restore then 'Khôi phục sơ đồ về phiên bản v' else 'Xuất bản sơ đồ v' end||v.version_number;
  perform public.app_indoor_log(v.branch_id,v.id,case when restore then 'rollback_map' else 'publish_map' end,label);
  perform public.app_audit('admin',case when restore then 'rollback_indoor_map' else 'publish_indoor_map' end,'indoor_map_version',v.id,
    jsonb_build_object('status',v.status),jsonb_build_object('branch_id',v.branch_id,'version_number',v.version_number),label);
end $$;

-- Đóng/mở lối đi có hiệu lực ngay với bệnh nhân đang xem bản đồ (updated_at của phiên bản đổi nên máy của họ tự tải lại).
create or replace function public.app_admin_set_indoor_edge(p_edge_id text, p_open boolean, p_reason text default '') returns public.indoor_nav_edges
language plpgsql security definer set search_path='' as $$
declare e public.indoor_nav_edges; why text := coalesce(nullif(trim(p_reason),''),'Đang sửa chữa / tạm đóng');
begin
  perform public.app_require_admin();
  if p_open is null or length(why)>500 then perform public.app_fail('VALIDATION'); end if;
  update public.indoor_nav_edges set is_open=p_open,closed_reason=case when p_open then '' else why end where id=p_edge_id returning * into e;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  update public.indoor_map_versions set updated_at=clock_timestamp() where id=e.map_version_id;
  perform public.app_indoor_log(e.branch_id,e.map_version_id,'toggle_edge_status',case when p_open then 'Mở lại đoạn đường '||e.id else 'Đóng đoạn đường '||e.id||': '||why end);
  perform public.app_audit('admin','update_indoor_edge_status','indoor_nav_edge',e.id,null,jsonb_build_object('is_open',p_open,'closed_reason',e.closed_reason),
    case when p_open then 'Mở lại lối đi' else why end);
  return e;
end $$;

-- p_code do app tạo (có mã kiểm tra): CC-INDOOR:<chi nhánh>:<mã điểm>:<mã kiểm tra>.
create or replace function public.app_admin_create_indoor_qr(p_version_id text, p_node_id text, p_qr_id text, p_code text, p_label text, p_hint text default '') returns public.indoor_qr_locations
language plpgsql security definer set search_path='' as $$
declare d public.indoor_nav_nodes; q public.indoor_qr_locations;
begin
  perform public.app_require_admin();
  select * into d from public.indoor_nav_nodes where id=p_node_id and map_version_id=p_version_id;
  if not found then perform public.app_fail('NOT_FOUND'); end if;
  if nullif(trim(p_qr_id),'') is null or p_qr_id ~ ':' or not starts_with(coalesce(p_code,''),'CC-INDOOR:'||d.branch_id||':'||p_qr_id||':') then perform public.app_fail('VALIDATION'); end if;
  insert into public.indoor_qr_locations(id,map_version_id,branch_id,building_id,floor_id,node_id,qr_code,label,location_hint)
  values (p_qr_id,p_version_id,d.branch_id,d.building_id,d.floor_id,d.id,p_code,trim(p_label),coalesce(trim(p_hint),'')) returning * into q;
  -- Máy của bệnh nhân đang mở bản đồ tải lại khi updated_at của bản đã xuất bản thay đổi.
  update public.indoor_map_versions set updated_at=clock_timestamp() where id=p_version_id and status='published';
  perform public.app_indoor_log(d.branch_id,p_version_id,'create_qr','Tạo mã QR "'||q.label||'"');
  return q;
exception
  when unique_violation or check_violation or not_null_violation then raise exception 'VALIDATION' using errcode='P0001';
end $$;

-- Mã QR không có trên bản đồ hiện hành: có phải là bảng QR của bản đồ cũ không? (người dùng không đọc được bản cũ)
create or replace function public.app_indoor_qr_is_old(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
  select public.has_required_aal() and exists (select 1 from public.indoor_qr_locations q join public.indoor_map_versions v on v.id=q.map_version_id where q.qr_code=p_code and v.status='archived');
$$;

-- ---------------------------------------------------------------------
-- 9. QUYỀN GỌI HÀM: Supabase mặc định cho anon gọi hàm mới, nên thu hồi hết rồi chỉ cấp hàm dành cho app.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and p.proname like 'app\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('app_book_appointment','app_cancel_my_appointment','app_my_deposit_requirement','app_update_reminder','app_create_travel_reminder',
      'app_mark_notifications_read','app_add_slots','app_delete_slots','app_create_prescription','app_change_prescription','app_create_follow_up',
      'app_admin_create_absence','app_admin_reopen_absence','app_admin_bulk_reschedule','app_admin_save_branch',
      'app_admin_update_no_show_policy','app_admin_set_deposit_flag','app_admin_set_walkin_email',
      'app_reschedule_my_appointment','app_my_queue','app_check_in','app_set_priority','app_await_results',
      'app_release_expired_holds','app_pay_fee','app_report_transfer','app_set_refund_account','app_admin_receive_payment','app_admin_reject_transfer',
<<<<<<< HEAD
      'app_admin_collect_fee','app_admin_refund','app_admin_save_service','app_admin_save_payment_settings','app_admin_set_auto_confirm','app_admin_resolve_bank_transaction','app_admin_bank_sync_start','app_order_services','app_decide_services','app_finish_service',
      'app_admin_save_indoor_building','app_admin_check_building_dependencies','app_admin_delete_building',
      'app_admin_save_indoor_floor','app_admin_check_floor_dependencies','app_admin_delete_floor',
      'app_admin_create_indoor_draft','app_admin_save_indoor_draft','app_admin_publish_indoor_map',
      'app_admin_unpublish_indoor_map','app_admin_delete_indoor_version',
      'app_admin_set_indoor_edge','app_admin_create_indoor_qr','app_admin_deactivate_indoor_qr','app_indoor_qr_is_old',
      'app_admin_create_location_qr','app_admin_update_location_qr','app_admin_revoke_location_qr',
      'app_admin_replace_location_qr','app_admin_reactivate_location_qr',
      'app_doctor_create_room_qr','app_doctor_revoke_my_qr','app_verify_location_qr',
      'app_admin_save_doctor_assignment','app_admin_delete_doctor_assignment','app_doctor_change_my_room',
      'app_admin_check_branch_dependencies','app_admin_set_branch_status','app_admin_delete_branch',
      'app_admin_restore_branch_history','app_admin_update_gps_settings',
      'app_consume_ai_quota','app_save_ai_exchange') then
=======
      'app_admin_collect_fee','app_admin_refund','app_admin_save_service','app_admin_save_payment_settings',
      'app_admin_set_auto_confirm','app_admin_resolve_bank_transaction','app_admin_bank_sync_start','app_order_services',
      'app_decide_services','app_finish_service','app_admin_save_indoor_building','app_admin_save_indoor_floor',
      'app_admin_create_indoor_draft','app_admin_save_indoor_draft','app_admin_publish_indoor_map','app_admin_set_indoor_edge',
      'app_admin_create_indoor_qr','app_indoor_qr_is_old','app_admin_check_building_dependencies','app_admin_delete_building',
      'app_admin_check_floor_dependencies','app_admin_delete_floor','app_admin_unpublish_indoor_map','app_admin_delete_indoor_version',
      'app_admin_deactivate_indoor_qr','app_admin_create_location_qr','app_admin_update_location_qr','app_admin_revoke_location_qr',
      'app_admin_replace_location_qr','app_admin_reactivate_location_qr','app_doctor_create_room_qr','app_doctor_revoke_my_qr',
      'app_verify_location_qr','app_admin_save_doctor_assignment','app_admin_delete_doctor_assignment','app_doctor_change_my_room',
      'app_admin_check_branch_dependencies','app_admin_set_branch_status','app_admin_delete_branch','app_admin_restore_branch_history',
      'app_admin_update_gps_settings','app_admin_save_branch_room') then
>>>>>>> ae8d728 (merge: update master into nguyenvanhoang)
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
-- Chỉ hàm sepay-webhook và sepay-sync (chạy trên máy chủ Supabase) báo được tiền vào.
grant execute on function public.app_bank_transaction(text,jsonb), public.app_bank_sync(text,jsonb) to service_role;

-- Cập nhật tức thời trên các máy (vẫn tuân theo RLS ở trên).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['appointments','notifications','branches','payments','service_orders','indoor_map_versions','bank_transactions'] loop
      if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 10. DỮ LIỆU NỀN (chỉ thêm khi còn trống)
-- ---------------------------------------------------------------------
insert into public.no_show_policies(id) values ('default') on conflict do nothing;
insert into public.payment_settings(id) values ('default') on conflict do nothing;
update public.appointments a set fee_vnd=d.consultation_fee from public.doctors d where d.id=a.doctor_id and a.fee_vnd is null;
insert into public.branches(id,name,address,city,district,latitude,longitude)
select 'b1','ClinicCare Quận 1 (Trụ sở chính)','125 Nguyễn Trãi, Phường Bến Thành, Quận 1, TP. Hồ Chí Minh','TP. Hồ Chí Minh','Quận 1',10.7719,106.6938
where not exists (select 1 from public.branches);
update public.doctors set branch_id=(select id from public.branches where is_active order by created_at,id limit 1) where branch_id is null;
update public.time_slots s set branch_id=d.branch_id from public.doctors d where d.id=s.doctor_id and s.branch_id is null;

-- ---------------------------------------------------------------------
-- 11. ẢNH ĐẠI DIỆN (kho ảnh "avatars")
-- Ai có đường dẫn ảnh thì xem được, nhưng tên ảnh là chuỗi ngẫu nhiên và không liệt kê được.
-- Mỗi người chỉ thêm/xoá ảnh trong thư mục mang mã tài khoản của mình.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('avatars','avatars',true,1048576,array['image/jpeg'])
  on conflict (id) do update set public=true, file_size_limit=1048576, allowed_mime_types=array['image/jpeg'];
  drop policy if exists "avatars: own read" on storage.objects;
  drop policy if exists "avatars: own insert" on storage.objects;
  drop policy if exists "avatars: own delete" on storage.objects;
  create policy "avatars: own read" on storage.objects for select to authenticated
    using (public.has_required_aal() and bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
  create policy "avatars: own insert" on storage.objects for insert to authenticated
    with check (public.has_required_aal() and bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
  create policy "avatars: own delete" on storage.objects for delete to authenticated
    using (public.has_required_aal() and bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
end $$;

notify pgrst, 'reload schema';
commit;
