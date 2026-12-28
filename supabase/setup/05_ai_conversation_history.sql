-- Add persistent, account-private AI conversations. Run after 04_ai_assistant.sql.
-- Only SELECT and DELETE are exposed; writes go through the atomic, idempotent RPC below.
begin;

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  client_key text not null check (length(client_key) between 1 and 128),
  title text not null check (length(title) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, client_key)
);
create index if not exists ai_conversations_owner_updated on public.ai_conversations(user_id, updated_at desc, id desc);

create table if not exists public.ai_conversation_exchanges (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  request_key text not null check (length(request_key) between 1 and 128),
  question text not null check (length(trim(question)) between 1 and 1200),
  reply jsonb not null check (jsonb_typeof(reply)='object'),
  created_at timestamptz not null default now(),
  unique(conversation_id, request_key)
);
create index if not exists ai_exchanges_conversation_order on public.ai_conversation_exchanges(conversation_id, id desc);

alter table public.ai_conversations enable row level security;
alter table public.ai_conversation_exchanges enable row level security;
revoke all on public.ai_conversations, public.ai_conversation_exchanges from public, anon, authenticated;
grant select, delete on public.ai_conversations to authenticated;
grant select on public.ai_conversation_exchanges to authenticated;

drop policy if exists ai_conversations_read_own on public.ai_conversations;
create policy ai_conversations_read_own on public.ai_conversations for select to authenticated
  using (user_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='patient'));
drop policy if exists ai_conversations_delete_own on public.ai_conversations;
create policy ai_conversations_delete_own on public.ai_conversations for delete to authenticated
  using (user_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='patient'));
drop policy if exists ai_exchanges_read_own on public.ai_conversation_exchanges;
create policy ai_exchanges_read_own on public.ai_conversation_exchanges for select to authenticated
  using (exists(select 1 from public.ai_conversations c where c.id=conversation_id and c.user_id=(select auth.uid())));

create or replace function public.app_save_ai_exchange(p_conversation_key text, p_request_key text, p_question text, p_reply jsonb)
returns public.ai_conversations language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  conversation public.ai_conversations;
  saved public.ai_conversation_exchanges;
begin
  if caller is null or not exists(select 1 from public.profiles where id=caller and role='patient') then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if p_conversation_key is null or length(p_conversation_key) not between 1 and 128
    or p_request_key is null or length(p_request_key) not between 1 and 128
    or p_question is null or length(trim(p_question)) not between 1 and 1200
    or p_reply is null or jsonb_typeof(p_reply)<>'object' or octet_length(p_reply::text)>65536
    or not (p_reply ?& array['text','kind','engine','actions','medicines','specialties','doctors'])
    or jsonb_typeof(p_reply->'text')<>'string' or length(trim(p_reply->>'text')) not between 1 and 12000
    or coalesce(p_reply->>'kind','') not in ('answer','refusal','medical_boundary')
    or coalesce(p_reply->>'engine','') not in ('gemini','rules') then
    raise exception 'VALIDATION' using errcode='22023';
  end if;
  if jsonb_typeof(p_reply->'actions')<>'array' or jsonb_typeof(p_reply->'medicines')<>'array'
    or jsonb_typeof(p_reply->'specialties')<>'array' or jsonb_typeof(p_reply->'doctors')<>'array' then
    raise exception 'VALIDATION' using errcode='22023';
  end if;
  if jsonb_array_length(p_reply->'actions')>8 or jsonb_array_length(p_reply->'medicines')>4
    or jsonb_array_length(p_reply->'specialties')>4 or jsonb_array_length(p_reply->'doctors')>4 then
    raise exception 'VALIDATION' using errcode='22023';
  end if;

  insert into public.ai_conversations(user_id, client_key, title)
  values(caller, p_conversation_key, left(trim(p_question),80))
  on conflict(user_id,client_key) do nothing;
  select * into conversation from public.ai_conversations
    where user_id=caller and client_key=p_conversation_key for update;
  -- Retrying after a lost HTTP response must not duplicate the saved pair or call Gemini again.
  select * into saved from public.ai_conversation_exchanges
    where conversation_id=conversation.id and request_key=p_request_key;
  if found then
    if saved.question<>trim(p_question) or saved.reply<>p_reply then
      raise exception 'CONFLICT' using errcode='40001';
    end if;
    return conversation;
  end if;
  insert into public.ai_conversation_exchanges(conversation_id,request_key,question,reply)
    values(conversation.id,p_request_key,trim(p_question),p_reply);
  update public.ai_conversations set updated_at=clock_timestamp() where id=conversation.id returning * into conversation;
  return conversation;
end $$;
revoke all on function public.app_save_ai_exchange(text,text,text,jsonb) from public, anon;
grant execute on function public.app_save_ai_exchange(text,text,text,jsonb) to authenticated;
commit;
