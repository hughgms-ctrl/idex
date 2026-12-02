-- =============================================================================
-- Conversas: enquetes
--
-- Qualquer participante da conversa pode criar uma enquete (pergunta + 2 a 10
-- opções, escolha única ou múltipla). A enquete vira uma mensagem no chat
-- (`chat_messages.body = '📊 ' || question`, assim a prévia da lista e o aviso
-- no celular já funcionam).
--
-- Gravação só por RPC `security definer`:
--   * `create_chat_poll` — cria a mensagem, a enquete e as opções de uma vez
--   * `vote_chat_poll`   — marca/desmarca o voto (em escolha única, troca)
--   * `close_chat_poll`  — encerra a enquete (quem criou ou o líder no grupo/culto)
-- Apagar a enquete continua pela `delete_chat_message` (quem criou ou líder).
-- =============================================================================

create table public.chat_polls (
  id              uuid primary key default gen_random_uuid(),
  church_id       uuid not null,
  conversation_id uuid not null,
  message_id      uuid not null unique references public.chat_messages (id) on delete cascade,
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  question        text not null check (length(trim(question)) between 1 and 200),
  allow_multiple  boolean not null default false,
  closed_at       timestamptz,
  created_at      timestamptz not null default now(),
  foreign key (conversation_id, church_id) references public.chat_conversations (id, church_id) on delete cascade,
  unique (id, church_id, conversation_id)
);
create index chat_polls_conversation_idx on public.chat_polls (conversation_id, created_at desc);

create table public.chat_poll_options (
  id              uuid primary key default gen_random_uuid(),
  poll_id         uuid not null,
  church_id       uuid not null,
  conversation_id uuid not null,
  position        smallint not null check (position between 0 and 11),
  label           text not null check (length(trim(label)) between 1 and 100),
  foreign key (poll_id, church_id, conversation_id) references public.chat_polls (id, church_id, conversation_id) on delete cascade,
  unique (poll_id, position),
  unique (id, poll_id)
);
create index chat_poll_options_poll_idx on public.chat_poll_options (poll_id, position);

create table public.chat_poll_votes (
  poll_id         uuid not null,
  option_id       uuid not null,
  church_id       uuid not null,
  conversation_id uuid not null,
  profile_id      uuid not null references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (poll_id, option_id, profile_id),
  foreign key (poll_id, church_id, conversation_id) references public.chat_polls (id, church_id, conversation_id) on delete cascade,
  foreign key (option_id, poll_id) references public.chat_poll_options (id, poll_id) on delete cascade
);
create index chat_poll_votes_conversation_idx on public.chat_poll_votes (conversation_id, poll_id);

-- -----------------------------------------------------------------------------
-- RPCs
-- -----------------------------------------------------------------------------

create or replace function public.create_chat_poll(
  p_conversation_id uuid,
  p_question        text,
  p_options         text[],
  p_allow_multiple  boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_church_id  uuid;
  v_question   text;
  v_options    text[];
  v_message_id uuid;
  v_poll_id    uuid;
begin
  if v_uid is null or not public.can_send_to_conversation(p_conversation_id) then
    raise exception 'Sem permissão para enviar nesta conversa' using errcode = '42501';
  end if;

  v_question := trim(coalesce(p_question, ''));
  if length(v_question) < 1 or length(v_question) > 200 then
    raise exception 'Escreva a pergunta da enquete (até 200 caracteres)' using errcode = '22023';
  end if;

  select array_agg(lbl order by ord)
  into v_options
  from (
    select trim(opt) as lbl, ord
    from unnest(coalesce(p_options, '{}')) with ordinality as t(opt, ord)
    where length(trim(coalesce(opt, ''))) > 0
  ) s;

  if coalesce(array_length(v_options, 1), 0) < 2 then
    raise exception 'Coloque pelo menos 2 opções' using errcode = '22023';
  end if;
  if array_length(v_options, 1) > 12 then
    raise exception 'No máximo 12 opções por enquete' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_options) o where length(o) > 100) then
    raise exception 'Cada opção pode ter até 100 caracteres' using errcode = '22023';
  end if;
  if (select count(distinct lower(o)) from unnest(v_options) o) < array_length(v_options, 1) then
    raise exception 'Não repita opções na mesma enquete' using errcode = '22023';
  end if;

  select c.church_id into v_church_id
  from public.chat_conversations c
  where c.id = p_conversation_id;

  insert into public.chat_messages (church_id, conversation_id, sender_id, body)
  values (v_church_id, p_conversation_id, v_uid, '📊 ' || v_question)
  returning id into v_message_id;

  insert into public.chat_polls (church_id, conversation_id, message_id, created_by, question, allow_multiple)
  values (v_church_id, p_conversation_id, v_message_id, v_uid, v_question, coalesce(p_allow_multiple, false))
  returning id into v_poll_id;

  insert into public.chat_poll_options (poll_id, church_id, conversation_id, position, label)
  select v_poll_id, v_church_id, p_conversation_id, (ord - 1)::smallint, lbl
  from unnest(v_options) with ordinality as t(lbl, ord);

  return v_message_id;
end;
$$;
revoke execute on function public.create_chat_poll(uuid, text, text[], boolean) from public, anon;
grant execute on function public.create_chat_poll(uuid, text, text[], boolean) to authenticated;

create or replace function public.vote_chat_poll(p_poll_id uuid, p_option_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_poll public.chat_polls%rowtype;
begin
  if v_uid is null then
    raise exception 'Faça login para votar' using errcode = '42501';
  end if;

  select * into v_poll from public.chat_polls where id = p_poll_id;
  if not found or not public.can_access_conversation(v_poll.conversation_id) then
    raise exception 'Enquete não encontrada' using errcode = 'P0002';
  end if;

  if not public.can_send_to_conversation(v_poll.conversation_id) then
    raise exception 'Esta conversa está arquivada' using errcode = '42501';
  end if;

  if v_poll.closed_at is not null then
    raise exception 'Esta enquete já foi encerrada' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.chat_messages m
    where m.id = v_poll.message_id and m.deleted_at is null
  ) then
    raise exception 'Enquete não encontrada' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.chat_poll_options o
    where o.id = p_option_id and o.poll_id = p_poll_id
  ) then
    raise exception 'Opção inválida' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.chat_poll_votes v
    where v.poll_id = p_poll_id and v.option_id = p_option_id and v.profile_id = v_uid
  ) then
    delete from public.chat_poll_votes
    where poll_id = p_poll_id and option_id = p_option_id and profile_id = v_uid;
    return false;
  end if;

  if not v_poll.allow_multiple then
    delete from public.chat_poll_votes
    where poll_id = p_poll_id and profile_id = v_uid;
  end if;

  insert into public.chat_poll_votes (poll_id, option_id, church_id, conversation_id, profile_id)
  values (p_poll_id, p_option_id, v_poll.church_id, v_poll.conversation_id, v_uid)
  on conflict do nothing;

  return true;
end;
$$;
revoke execute on function public.vote_chat_poll(uuid, uuid) from public, anon;
grant execute on function public.vote_chat_poll(uuid, uuid) to authenticated;

create or replace function public.close_chat_poll(p_poll_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_poll public.chat_polls%rowtype;
begin
  select * into v_poll from public.chat_polls where id = p_poll_id;
  if not found or not public.can_access_conversation(v_poll.conversation_id) then
    raise exception 'Enquete não encontrada' using errcode = 'P0002';
  end if;

  if v_poll.created_by is distinct from (select auth.uid())
     and not public.can_moderate_conversation(v_poll.conversation_id) then
    raise exception 'Só quem criou a enquete (ou o líder) pode encerrar' using errcode = '42501';
  end if;

  update public.chat_polls
    set closed_at = now()
    where id = p_poll_id and closed_at is null;
end;
$$;
revoke execute on function public.close_chat_poll(uuid) from public, anon;
grant execute on function public.close_chat_poll(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- RLS e Realtime
-- -----------------------------------------------------------------------------
alter table public.chat_polls enable row level security;
alter table public.chat_poll_options enable row level security;
alter table public.chat_poll_votes enable row level security;

create policy chat_polls_select on public.chat_polls
  for select to authenticated using (public.can_access_conversation(conversation_id));
create policy chat_poll_options_select on public.chat_poll_options
  for select to authenticated using (public.can_access_conversation(conversation_id));
create policy chat_poll_votes_select on public.chat_poll_votes
  for select to authenticated using (public.can_access_conversation(conversation_id));

revoke insert, update, delete on public.chat_polls, public.chat_poll_options, public.chat_poll_votes
  from anon, authenticated;

-- replica identity full: DELETE de voto chega ao Realtime filtrado por conversation_id
alter table public.chat_poll_votes replica identity full;
alter publication supabase_realtime add table public.chat_polls;
alter publication supabase_realtime add table public.chat_poll_votes;
