-- Self-contained transaction: synthetic profiles/conversations only, always rolled back.
-- Run after 05_ai_conversation_history.sql. Does not read or change real patient content.
begin;
create temporary table history_test_fixture as select
  gen_random_uuid() as patient_a, gen_random_uuid() as patient_b, gen_random_uuid() as doctor,
  jsonb_build_object('text','Demo reply','kind','answer','engine','gemini',
    'actions','[]'::jsonb,'medicines','[]'::jsonb,'specialties','[]'::jsonb,'doctors','[]'::jsonb) as reply;
grant select on history_test_fixture to authenticated;
insert into public.profiles(id,full_name,role)
  select patient_a,'AI history test A','patient'::public.user_role from history_test_fixture
  union all select patient_b,'AI history test B','patient'::public.user_role from history_test_fixture
  union all select doctor,'AI history test doctor','doctor'::public.user_role from history_test_fixture;

select set_config('request.jwt.claim.sub',patient_a::text,true) from history_test_fixture;
set local role authenticated;
do $$
declare first_save public.ai_conversations; second_save public.ai_conversations; count_rows integer;
begin
  first_save := public.app_save_ai_exchange('history-test','request-1','Question 1',(select reply from history_test_fixture));
  second_save := public.app_save_ai_exchange('history-test','request-1','Question 1',(select reply from history_test_fixture));
  if first_save.id<>second_save.id then raise exception 'FAIL: retry created another conversation'; end if;
  select count(*) into count_rows from public.ai_conversation_exchanges where conversation_id=first_save.id;
  if count_rows<>1 then raise exception 'FAIL: retry duplicated the exchange'; end if;
  perform public.app_save_ai_exchange('history-test','request-2','Question 2',reply) from history_test_fixture;
  select count(*) into count_rows from public.ai_conversation_exchanges where conversation_id=first_save.id;
  if count_rows<>2 then raise exception 'FAIL: next exchange was not appended'; end if;
  begin
    perform public.app_save_ai_exchange('history-test','request-1','Different question',reply) from history_test_fixture;
    raise exception 'FAIL: idempotency key accepted different content';
  exception when serialization_failure then null;
  end;
  begin
    perform public.app_save_ai_exchange('history-test','request-3',repeat('x',1201),reply) from history_test_fixture;
    raise exception 'FAIL: oversized question accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into public.ai_conversations(user_id,client_key,title) values(auth.uid(),'direct-insert','Forbidden');
    raise exception 'FAIL: direct insert accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ai_conversations set user_id=(select patient_b from history_test_fixture) where id=first_save.id;
    raise exception 'FAIL: ownership changed';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select set_config('request.jwt.claim.sub',patient_b::text,true) from history_test_fixture;
set local role authenticated;
do $$
declare count_rows integer; own public.ai_conversations;
begin
  select count(*) into count_rows from public.ai_conversations;
  if count_rows<>0 then raise exception 'FAIL: B can read A conversations'; end if;
  select count(*) into count_rows from public.ai_conversation_exchanges;
  if count_rows<>0 then raise exception 'FAIL: B can read A exchanges'; end if;
  delete from public.ai_conversations where user_id=(select patient_a from history_test_fixture);
  get diagnostics count_rows=row_count;
  if count_rows<>0 then raise exception 'FAIL: B deleted A conversation'; end if;
  own := public.app_save_ai_exchange('history-test','request-1','B question',(select reply from history_test_fixture));
  if own.user_id<>auth.uid() then raise exception 'FAIL: save crossed accounts'; end if;
  select count(*) into count_rows from public.ai_conversations;
  if count_rows<>1 then raise exception 'FAIL: B cannot read their own conversation'; end if;
end $$;

reset role;
select set_config('request.jwt.claim.sub',doctor::text,true) from history_test_fixture;
set local role authenticated;
do $$
declare count_rows integer;
begin
  select count(*) into count_rows from public.ai_conversations;
  if count_rows<>0 then raise exception 'FAIL: doctor can read history'; end if;
  select count(*) into count_rows from public.ai_conversation_exchanges;
  if count_rows<>0 then raise exception 'FAIL: doctor can read exchanges'; end if;
  begin
    perform public.app_save_ai_exchange('doctor-test','request-1','Doctor question',reply) from history_test_fixture;
    raise exception 'FAIL: doctor can save history';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select set_config('request.jwt.claim.sub','',true);
set local role anon;
do $$ begin
  begin
    perform 1 from public.ai_conversations;
    raise exception 'FAIL: anonymous read';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.ai_conversation_exchanges;
    raise exception 'FAIL: anonymous exchange read';
  exception when insufficient_privilege then null; end;
  begin
    perform public.app_save_ai_exchange('anon-test','request-1','Anon','{}'::jsonb);
    raise exception 'FAIL: anonymous save';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
select set_config('request.jwt.claim.sub',patient_a::text,true) from history_test_fixture;
set local role authenticated;
delete from public.ai_conversations where user_id=auth.uid();
reset role;
do $$ begin
  if exists(select 1 from public.ai_conversation_exchanges e join public.ai_conversations c on c.id=e.conversation_id
    where c.user_id=(select patient_a from history_test_fixture)) then raise exception 'FAIL: delete cascade'; end if;
  if exists(select 1 from public.ai_conversations where user_id=(select patient_a from history_test_fixture)) then
    raise exception 'FAIL: owner delete'; end if;
end $$;
select 'PASS: save, resume, append, idempotency, validation, account isolation, patient role, anonymous denial, delete' as ai_history_test;
rollback;
