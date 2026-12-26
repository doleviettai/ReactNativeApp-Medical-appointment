-- Cấp quyền quản trị viên đầu tiên. Chỉ chạy được trong SQL Editor của Supabase.
-- 1. Đăng ký một tài khoản trong app bằng email của người quản trị.
-- 2. Thay địa chỉ email ở dòng dưới rồi bấm Run.
-- Các bác sĩ và quản trị viên tiếp theo được cấp quyền ngay trong app: Quản lý > Tài khoản và vai trò.
do $$
declare
  admin_email text := 'diph.try@example.com';
begin
  update public.profiles set role = 'admin' where lower(email) = lower(trim(admin_email));
  if not found then
    raise exception 'Chưa có tài khoản nào dùng email %. Hãy đăng ký trong app trước.', admin_email;
  end if;
end $$;
