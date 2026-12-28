-- Repair AI RPC grants after an older 02_app_features.sql revoked all app_* functions.
-- No patient records, sessions, quotas or conversations are modified.
begin;
do $$ begin
  if to_regprocedure('public.app_consume_ai_quota()') is null
    or to_regprocedure('public.app_save_ai_exchange(text,text,text,jsonb)') is null then
    raise exception 'Run 04_ai_assistant.sql and 05_ai_conversation_history.sql first.';
  end if;
end $$;
revoke execute on function public.app_consume_ai_quota() from public, anon;
revoke execute on function public.app_save_ai_exchange(text,text,text,jsonb) from public, anon;
grant execute on function public.app_consume_ai_quota() to authenticated;
grant execute on function public.app_save_ai_exchange(text,text,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
