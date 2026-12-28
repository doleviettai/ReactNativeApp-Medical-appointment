-- Execute after setup files 04, 05, 06. Synthetic rows only; every test is rolled back.
begin;
do $$ begin
  if not has_function_privilege('authenticated','public.app_consume_ai_quota()','execute') then
    raise exception 'FAIL: patient role cannot execute quota RPC';
  end if;
  if not has_function_privilege('authenticated','public.app_save_ai_exchange(text,text,text,jsonb)','execute') then
    raise exception 'FAIL: patient role cannot execute history RPC';
  end if;
  if has_function_privilege('anon','public.app_consume_ai_quota()','execute')
    or has_function_privilege('anon','public.app_save_ai_exchange(text,text,text,jsonb)','execute') then
    raise exception 'FAIL: anonymous callers can execute AI RPCs';
  end if;
end $$;

create temporary table ai_rpc_fixture as select gen_random_uuid() as patient, gen_random_uuid() as doctor, gen_random_uuid() as admin;
grant select on ai_rpc_fixture to authenticated;
insert into public.profiles(id,full_name,role)
  select patient,'AI RPC test patient','patient'::public.user_role from ai_rpc_fixture
  union all select doctor,'AI RPC test doctor','doctor'::public.user_role from ai_rpc_fixture
  union all select admin,'AI RPC test admin','admin'::public.user_role from ai_rpc_fixture;

select set_config('request.jwt.claim.sub',patient::text,true) from ai_rpc_fixture;
select set_config('request.jwt.claims',jsonb_build_object('sub',patient,'role','authenticated','aal','aal1')::text,true) from ai_rpc_fixture;
set local role authenticated;
do $$
declare saved public.ai_conversations; i integer; boundary_test integer;
begin
  for i in 1..6 loop
    if not public.app_consume_ai_quota() then raise exception 'FAIL: valid patient denied quota'; end if;
  end loop;
  if public.app_consume_ai_quota() then raise exception 'FAIL: per-minute quota not enforced'; end if;
  saved := public.app_save_ai_exchange('rpc-test','question-1','Demo question',jsonb_build_object('text','Demo reply','kind','answer','engine','rules',
    'actions','[]'::jsonb,'medicines','[]'::jsonb,'specialties','[]'::jsonb,'doctors','[]'::jsonb));
  if saved.user_id<>auth.uid() then raise exception 'FAIL: saved history belongs to another account'; end if;
  begin
    select minute_count into boundary_test from public.ai_assistant_quotas where user_id=auth.uid();
    raise exception 'FAIL: direct quota table access is allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub',doctor::text,true) from ai_rpc_fixture;
select set_config('request.jwt.claims',jsonb_build_object('sub',doctor,'role','authenticated','aal','aal1')::text,true) from ai_rpc_fixture;
set local role authenticated;
do $$ begin
  begin perform public.app_consume_ai_quota(); raise exception 'FAIL: doctor accepted by quota';
    exception when insufficient_privilege then null; end;
  begin perform public.app_save_ai_exchange('doctor-test','question-1','Demo','{}'::jsonb); raise exception 'FAIL: doctor accepted by save';
    exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub',admin::text,true) from ai_rpc_fixture;
select set_config('request.jwt.claims',jsonb_build_object('sub',admin,'role','authenticated','aal','aal1')::text,true) from ai_rpc_fixture;
set local role authenticated;
do $$ begin
  begin perform public.app_consume_ai_quota(); raise exception 'FAIL: admin accepted by quota';
    exception when insufficient_privilege then null; end;
  begin perform public.app_save_ai_exchange('admin-test','question-1','Demo','{}'::jsonb); raise exception 'FAIL: admin accepted by save';
    exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$ begin
  begin perform public.app_consume_ai_quota(); raise exception 'FAIL: anon accepted by quota';
    exception when insufficient_privilege then null; end;
  begin perform public.app_save_ai_exchange('anon-test','question-1','Demo','{}'::jsonb); raise exception 'FAIL: anon accepted by save';
    exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: quota/history grants, patient allowed, doctor/admin/anon denied, quota enforced, no direct table access' as ai_rpc_test;
rollback;
