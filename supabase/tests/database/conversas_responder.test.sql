-- Conversas: responder mensagem (reply_to_id) e notificação para quem escreveu.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.entrar_como(p_uid uuid)
returns void
language plpgsql
as $fn$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$fn$;

select plan(9);

insert into auth.users (id, email) values
  ('f0200000-0000-4000-8000-000000000001', 'lider@resp.local'),
  ('f0200000-0000-4000-8000-000000000002', 'ana@resp.local'),
  ('f0200000-0000-4000-8000-000000000003', 'beto@resp.local');
update profiles set full_name = 'Ana Lima' where id = 'f0200000-0000-4000-8000-000000000002';
update profiles set full_name = 'Beto Souza' where id = 'f0200000-0000-4000-8000-000000000003';

select pg_temp.entrar_como('f0200000-0000-4000-8000-000000000001');
select public.create_church('Igreja Resp');
reset role;

create temporary table ids (k text primary key, v uuid) on commit drop;
grant select on ids to authenticated;
insert into ids select 'church', id from churches where name = 'Igreja Resp';
insert into ids select 'louvor', id from ministries where church_id = (select v from ids where k = 'church');
insert into church_members (church_id, user_id) values
  ((select v from ids where k = 'church'), 'f0200000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), 'f0200000-0000-4000-8000-000000000003');
insert into ministry_members (church_id, ministry_id, user_id) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'f0200000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'f0200000-0000-4000-8000-000000000003');

insert into ids select 'grupo', id from chat_conversations where kind = 'ministry' and ministry_id = (select v from ids where k = 'louvor');

-- Push subscription ativa para Ana (com o grupo silenciado e já lido há 1h)
insert into push_subscriptions (profile_id, endpoint, p256dh, auth)
values ('f0200000-0000-4000-8000-000000000002', 'https://push.local/ana', 'k1', 'a1');

-- Ana abre conversa direta com Beto e envia uma mensagem em cada conversa
select pg_temp.entrar_como('f0200000-0000-4000-8000-000000000002');
insert into ids select 'direta', public.open_direct_conversation((select v from ids where k = 'church'), 'f0200000-0000-4000-8000-000000000003');
insert into chat_messages (church_id, conversation_id, body)
values ((select v from ids where k = 'church'), (select v from ids where k = 'grupo'), 'Alguém leva o cabo P10?');
insert into chat_messages (church_id, conversation_id, body)
values ((select v from ids where k = 'church'), (select v from ids where k = 'grupo'), 'Vou apagar esta');
insert into chat_messages (church_id, conversation_id, body)
values ((select v from ids where k = 'church'), (select v from ids where k = 'direta'), 'Segredo direto');
reset role;

insert into ids select 'msg_ana', id from chat_messages where body = 'Alguém leva o cabo P10?';
insert into ids select 'msg_apagada', id from chat_messages where body = 'Vou apagar esta';
insert into ids select 'msg_direta', id from chat_messages where body = 'Segredo direto';

select pg_temp.entrar_como('f0200000-0000-4000-8000-000000000002');
select public.delete_chat_message((select v from ids where k = 'msg_apagada'));
select public.set_conversation_muted((select v from ids where k = 'grupo'), true);
reset role;

-- Simula que Ana saiu do chat há 10 min e foi notificada há 2 min
update chat_reads
set last_read_at = now() - interval '10 minutes',
    last_notified_at = now() - interval '2 minutes'
where profile_id = 'f0200000-0000-4000-8000-000000000002';

-- Validações de reply_to_id
select pg_temp.entrar_como('f0200000-0000-4000-8000-000000000003');
select throws_ok(
  format($$insert into chat_messages (church_id, conversation_id, body, reply_to_id) values (%L, %L, 'Cruzado', %L)$$,
    (select v from ids where k = 'church'), (select v from ids where k = 'grupo'), (select v from ids where k = 'msg_direta')),
  '22023', null, 'não responde mensagem de outra conversa');
select throws_ok(
  format($$insert into chat_messages (church_id, conversation_id, body, reply_to_id) values (%L, %L, 'Apagada', %L)$$,
    (select v from ids where k = 'church'), (select v from ids where k = 'grupo'), (select v from ids where k = 'msg_apagada')),
  '22023', null, 'não responde mensagem apagada');

-- Beto responde a mensagem da Ana no grupo (mesmo silenciado)
select lives_ok(
  format($$insert into chat_messages (church_id, conversation_id, body, reply_to_id) values (%L, %L, 'Eu levo dois!', %L)$$,
    (select v from ids where k = 'church'), (select v from ids where k = 'grupo'), (select v from ids where k = 'msg_ana')),
  'participante responde mensagem no grupo');

-- Beto responde a mensagem direta da Ana
select lives_ok(
  format($$insert into chat_messages (church_id, conversation_id, body, reply_to_id) values (%L, %L, 'Combinado em segredo', %L)$$,
    (select v from ids where k = 'church'), (select v from ids where k = 'direta'), (select v from ids where k = 'msg_direta')),
  'participante responde mensagem direta');
reset role;

insert into ids select 'resp_grupo', id from chat_messages where body = 'Eu levo dois!';
insert into ids select 'resp_direta', id from chat_messages where body = 'Combinado em segredo';

select is((select reply_to_id from chat_messages where id = (select v from ids where k = 'resp_grupo')),
  (select v from ids where k = 'msg_ana'), 'reply_to_id gravado na resposta');

select is(
  (select payload->>'title' from notification_queue where dedupe_key = 'chat:' || (select v from ids where k = 'resp_grupo') || ':f0200000-0000-4000-8000-000000000002'),
  'Beto respondeu você · Louvor',
  'notifica quem escreveu a mensagem no grupo mesmo com conversa silenciada');

select is(
  (select payload->>'body' from notification_queue where dedupe_key = 'chat:' || (select v from ids where k = 'resp_grupo') || ':f0200000-0000-4000-8000-000000000002'),
  'Eu levo dois!',
  'corpo do aviso no grupo traz a resposta');

select is(
  (select payload->>'title' from notification_queue where dedupe_key = 'chat:' || (select v from ids where k = 'resp_direta') || ':f0200000-0000-4000-8000-000000000002'),
  'Beto respondeu você',
  'notifica quem escreveu na conversa direta');

select is(
  (select payload->>'body' from notification_queue where dedupe_key = 'chat:' || (select v from ids where k = 'resp_direta') || ':f0200000-0000-4000-8000-000000000002'),
  'Nova resposta',
  'conversa direta não expõe o texto da resposta na fila');

select * from finish();
rollback;
