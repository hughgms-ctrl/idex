-- =============================================================================
-- Conversas: responder mensagem (citar) e avisar quem escreveu
--
-- `chat_messages.reply_to_id` aponta para outra mensagem da mesma conversa
-- (conferido no servidor em `chat_messages_check_extras`).
-- Ao responder uma mensagem, quem a escreveu recebe notificação no celular
-- mesmo com a conversa silenciada e sem a espera de 10 minutos (mesma regra
-- das menções). Em conversa direta o corpo do aviso continua genérico.
-- =============================================================================

alter table public.chat_messages
  add column reply_to_id uuid references public.chat_messages (id) on delete set null;

create index chat_messages_reply_to_idx
  on public.chat_messages (reply_to_id)
  where reply_to_id is not null;

grant insert (reply_to_id) on public.chat_messages to authenticated;

-- Confere menções, foto e mensagem respondida no servidor.
create or replace function public.chat_messages_check_extras()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  select c.kind into v_kind from public.chat_conversations c where c.id = new.conversation_id;
  -- @all só em grupo/culto
  new.mention_all := coalesce(new.mention_all, false) and v_kind in ('ministry', 'event');
  -- só quem participa da conversa (e não a própria pessoa)
  new.mentions := coalesce((
    select array_agg(distinct m.profile_id)
    from public.chat_conversation_members(new.conversation_id) m
    where m.profile_id = any (coalesce(new.mentions, '{}'))
      and m.profile_id is distinct from new.sender_id
  ), '{}');

  if new.image_path is not null then
    if new.image_path not like new.church_id || '/' || new.conversation_id || '/%'
       or new.image_path like '%..%' then
      raise exception 'Foto inválida' using errcode = '22023';
    end if;
    if new.image_width is not null and new.image_width not between 1 and 20000 then
      new.image_width := null;
    end if;
    if new.image_height is not null and new.image_height not between 1 and 20000 then
      new.image_height := null;
    end if;
  else
    new.image_width := null;
    new.image_height := null;
  end if;

  if new.reply_to_id is not null then
    if not exists (
      select 1 from public.chat_messages m
      where m.id = new.reply_to_id
        and m.conversation_id = new.conversation_id
        and m.deleted_at is null
    ) then
      raise exception 'Mensagem respondida inválida' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;
revoke execute on function public.chat_messages_check_extras() from public, anon, authenticated;

-- Depois de cada mensagem: atualiza a conversa, marca como lida para quem
-- enviou e avisa no celular. Quem teve a mensagem respondida ou foi citado
-- (@Nome / @all) é avisado mesmo com a conversa silenciada e sem espera de 10 min.
create or replace function public.chat_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv            public.chat_conversations%rowtype;
  v_sender          text;
  v_where           text;
  v_title           text;
  v_body            text;
  v_text            text;
  v_reply_to_sender uuid;
  v_any             boolean := false;
  v_mention         boolean;
  v_reply           boolean;
  r                 record;
begin
  select * into v_conv from public.chat_conversations where id = new.conversation_id;
  update public.chat_conversations set last_message_at = new.created_at where id = new.conversation_id;

  if new.sender_id is not null then
    insert into public.chat_reads (conversation_id, church_id, profile_id, last_read_at)
    values (new.conversation_id, new.church_id, new.sender_id, new.created_at)
    on conflict (conversation_id, profile_id) do update set last_read_at = excluded.last_read_at;
  end if;

  if new.reply_to_id is not null then
    select m.sender_id into v_reply_to_sender
    from public.chat_messages m
    where m.id = new.reply_to_id;
  end if;

  select coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'Alguém') into v_sender
  from public.profiles p where p.id = new.sender_id;
  v_sender := coalesce(v_sender, 'Alguém');
  v_where := case v_conv.kind
    when 'ministry' then (select m.name from public.ministries m where m.id = v_conv.ministry_id)
    when 'event' then (
      select e.title || ' ' || to_char(e.starts_at at time zone 'America/Sao_Paulo', 'DD/MM')
      from public.events e where e.id = v_conv.event_id)
  end;

  v_text := case
    when new.body = '' then '📷 Foto'
    when new.image_path is not null then '📷 ' || new.body
    else new.body
  end;
  if length(v_text) > 140 then v_text := left(v_text, 139) || '…'; end if;

  for r in
    select m.profile_id, cr.last_read_at, cr.last_notified_at, coalesce(cr.muted, false) as muted
    from public.chat_conversation_members(new.conversation_id) m
    left join public.chat_reads cr on cr.conversation_id = new.conversation_id and cr.profile_id = m.profile_id
    where m.profile_id is distinct from new.sender_id
      and exists (select 1 from public.push_subscriptions ps where ps.profile_id = m.profile_id)
  loop
    -- está com a conversa aberta
    continue when r.last_read_at > now() - interval '1 minute';
    v_reply := v_reply_to_sender is not null and r.profile_id = v_reply_to_sender;
    v_mention := new.mention_all or r.profile_id = any (new.mentions);
    if not v_reply and not v_mention then
      continue when r.muted;
      -- já foi avisado desta leva de mensagens há pouco
      continue when r.last_notified_at is not null
        and r.last_notified_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
        and r.last_notified_at > now() - interval '10 minutes';
    end if;

    if v_reply then
      v_title := v_sender || ' respondeu você' || coalesce(' · ' || v_where, '');
      v_body := case when v_conv.kind = 'direct' then 'Nova resposta' else v_text end;
    elsif v_mention then
      v_title := v_sender || case when new.mention_all then ' chamou todos' else ' mencionou você' end
        || coalesce(' · ' || v_where, '');
      v_body := case when v_conv.kind = 'direct' then 'Nova mensagem' else v_text end;
    elsif v_conv.kind = 'direct' then
      v_title := v_sender;
      v_body := 'Nova mensagem';
    else
      v_title := v_sender || coalesce(' · ' || v_where, '');
      v_body := v_text;
    end if;

    perform public.enqueue_notification(
      new.church_id, r.profile_id, 'announcement',
      'chat:' || new.id || ':' || r.profile_id,
      jsonb_build_object(
        'title', v_title, 'body', v_body,
        'path', '/conversas/' || new.conversation_id, 'pushOnly', true
      )
    );
    insert into public.chat_reads (conversation_id, church_id, profile_id, last_notified_at)
    values (new.conversation_id, new.church_id, r.profile_id, now())
    on conflict (conversation_id, profile_id) do update set last_notified_at = excluded.last_notified_at;
    v_any := true;
  end loop;

  if v_any then
    perform public.dispatch_notifications_http();
  end if;
  return new;
end;
$$;
revoke execute on function public.chat_messages_after_insert() from public, anon, authenticated;
