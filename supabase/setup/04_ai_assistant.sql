-- Run after 01_original_schema.sql and 02_app_features.sql.
-- Only request counters are stored. No questions, chat history or medical content.
begin;

create table if not exists public.ai_assistant_quotas (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  minute_started_at timestamptz not null,
  minute_count integer not null check (minute_count between 1 and 6),
  day_started_at timestamptz not null,
  day_count integer not null check (day_count between 1 and 100)
);
alter table public.ai_assistant_quotas enable row level security;
revoke all on public.ai_assistant_quotas from public, anon, authenticated;

create or replace function public.app_consume_ai_quota()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  minute_start timestamptz := date_trunc('minute', now());
  day_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  consumed boolean := false;
begin
  if caller is null or not exists(select 1 from public.profiles where id=caller and role='patient') then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  insert into public.ai_assistant_quotas as q(user_id, minute_started_at, minute_count, day_started_at, day_count)
  values(caller, minute_start, 1, day_start, 1)
  on conflict(user_id) do update set
    minute_started_at=minute_start,
    minute_count=case when q.minute_started_at=minute_start then q.minute_count+1 else 1 end,
    day_started_at=day_start,
    day_count=case when q.day_started_at=day_start then q.day_count+1 else 1 end
  where (q.minute_started_at<>minute_start or q.minute_count<6)
    and (q.day_started_at<>day_start or q.day_count<100)
  returning true into consumed;
  return coalesce(consumed, false);
end $$;

revoke all on function public.app_consume_ai_quota() from public, anon;
grant execute on function public.app_consume_ai_quota() to authenticated;
commit;
