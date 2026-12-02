-- Conversas: enquetes (criar, votar escolha única/múltipla, encerrar, apagar e RLS).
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

select plan(27);

insert into auth.users (id, email) values
  ('e0100000-0000-4000-8000-000000000001', 'lider@enq.local'),
  ('e0100000-0000-4000-8000-000000000002', 'ana@enq.local'),
  ('e0100000-0000-4000-8000-000000000003', 'beto@enq.local'),
  ('e0100000-0000-4000-8000-000000000004', 'fora@enq.local');
update profiles set full_name = 'Ana Lima' where id = 'e0100000-0000-4000-8000-000000000002';
update profiles set full_name = 'Beto Souza' where id = 'e0100000-0000-4000-8000-000000000003';

select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000001');
select public.create_church('Igreja Enq');
reset role;
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000004');
select public.create_church('Outra igreja Enq');
reset role;

create temporary table ids (k text primary key, v uuid) on commit drop;
grant select on ids to authenticated;
insert into ids select 'church', id from churches where name = 'Igreja Enq';
insert into ids select 'louvor', id from ministries where church_id = (select v from ids where k = 'church');
insert into church_members (church_id, user_id) values
  ((select v from ids where k = 'church'), 'e0100000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), 'e0100000-0000-4000-8000-000000000003');
insert into ministry_members (church_id, ministry_id, user_id) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'e0100000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'e0100000-0000-4000-8000-000000000003');

insert into events (church_id, ministry_id, kind, title, starts_at, ends_at)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'service', 'Culto passado Enq',
  now() - interval '3 days', now() - interval '3 days' + interval '2 hours');

insert into ids select 'grupo', id from chat_conversations where kind = 'ministry' and ministry_id = (select v from ids where k = 'louvor');
insert into ids select 'conv_passado', c.id from chat_conversations c join events e on e.id = c.event_id where e.title = 'Culto passado Enq';

-- Validações ao criar
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000002');
select throws_ok(
  format($$select public.create_chat_poll(%L, '   ', array['Sim', 'Não'])$$, (select v from ids where k = 'grupo')),
  '22023', null, 'recusa pergunta vazia');
select throws_ok(
  format($$select public.create_chat_poll(%L, 'Qual dia?', array['Quinta', '   '])$$, (select v from ids where k = 'grupo')),
  '22023', null, 'recusa menos de 2 opções válidas');
select throws_ok(
  format($$select public.create_chat_poll(%L, 'Muitas', array['1','2','3','4','5','6','7','8','9','10','11','12','13'])$$, (select v from ids where k = 'grupo')),
  '22023', null, 'recusa mais de 12 opções');
select throws_ok(
  format($$select public.create_chat_poll(%L, 'Repetida', array['Sim', 'sim'])$$, (select v from ids where k = 'grupo')),
  '22023', null, 'recusa opções repetidas');
select throws_ok(
  format($$select public.create_chat_poll(%L, 'Passou?', array['Sim', 'Não'])$$, (select v from ids where k = 'conv_passado')),
  '42501', null, 'não cria enquete em conversa de culto arquivada');

-- Ana cria enquete de escolha única no grupo
select lives_ok(
  format($$select public.create_chat_poll(%L, '  Horário do ensaio?  ', array['19h', '', '20h'], false)$$, (select v from ids where k = 'grupo')),
  'integrante cria enquete no grupo');
reset role;

insert into ids select 'poll1', id from chat_polls where conversation_id = (select v from ids where k = 'grupo') and question = 'Horário do ensaio?';
insert into ids select 'msg1', message_id from chat_polls where id = (select v from ids where k = 'poll1');
insert into ids select 'opt1_a', id from chat_poll_options where poll_id = (select v from ids where k = 'poll1') and position = 0;
insert into ids select 'opt1_b', id from chat_poll_options where poll_id = (select v from ids where k = 'poll1') and position = 1;

select is((select body from chat_messages where id = (select v from ids where k = 'msg1')),
  '📊 Horário do ensaio?', 'mensagem da enquete traz o título com ícone');
select is((select count(*)::int from chat_poll_options where poll_id = (select v from ids where k = 'poll1')),
  2, 'opções vazias são ignoradas na criação');

-- Prévia da lista de conversas
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000003');
select is((select last_body from public.my_conversations((select v from ids where k = 'church')) where id = (select v from ids where k = 'grupo')),
  '📊 Horário do ensaio?', 'prévia da conversa mostra a enquete');

-- Escrita direta bloqueada
select throws_ok(
  format($$insert into chat_poll_votes (poll_id, option_id, church_id, conversation_id, profile_id) values (%L, %L, %L, %L, %L)$$,
    (select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_a'),
    (select v from ids where k = 'church'), (select v from ids where k = 'grupo'),
    'e0100000-0000-4000-8000-000000000003'),
  '42501', null, 'cliente não grava direto em chat_poll_votes');

-- Escolha única: votar, trocar e desmarcar
select is(public.vote_chat_poll((select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_a')),
  true, 'Beto vota na opção A');
select is(public.vote_chat_poll((select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_b')),
  true, 'Beto troca para a opção B');
select is((select count(*)::int from chat_poll_votes where poll_id = (select v from ids where k = 'poll1') and profile_id = 'e0100000-0000-4000-8000-000000000003'),
  1, 'escolha única mantém apenas 1 voto por pessoa');
select is((select option_id from chat_poll_votes where poll_id = (select v from ids where k = 'poll1') and profile_id = 'e0100000-0000-4000-8000-000000000003'),
  (select v from ids where k = 'opt1_b'), 'voto ficou na opção B');
select is(public.vote_chat_poll((select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_b')),
  false, 'clicar na mesma opção desmarca o voto');
select is((select count(*)::int from chat_poll_votes where poll_id = (select v from ids where k = 'poll1') and profile_id = 'e0100000-0000-4000-8000-000000000003'),
  0, 'voto removido ao desmarcar');

-- Beto não criou a enquete e não é líder: não pode encerrar
select throws_ok(
  format($$select public.close_chat_poll(%L)$$, (select v from ids where k = 'poll1')),
  '42501', null, 'quem não criou (nem é líder) não encerra a enquete');
reset role;

-- Pessoa de outra igreja não vê nem vota
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000004');
select is((select count(*)::int from chat_polls where id = (select v from ids where k = 'poll1')),
  0, 'pessoa de outra igreja não vê a enquete');
select throws_ok(
  format($$select public.vote_chat_poll(%L, %L)$$, (select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_a')),
  'P0002', null, 'pessoa de outra igreja não vota');
select throws_ok(
  format($$select public.create_chat_poll(%L, 'Intruso', array['A', 'B'])$$, (select v from ids where k = 'grupo')),
  '42501', null, 'pessoa de outra igreja não cria enquete');
reset role;

-- Líder encerra a enquete da Ana; depois ninguém vota
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000001');
select lives_ok(
  format($$select public.close_chat_poll(%L)$$, (select v from ids where k = 'poll1')),
  'líder pode encerrar enquete no grupo');
reset role;
select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000002');
select throws_ok(
  format($$select public.vote_chat_poll(%L, %L)$$, (select v from ids where k = 'poll1'), (select v from ids where k = 'opt1_a')),
  '22023', null, 'não vota em enquete encerrada');

-- Escolha múltipla
select lives_ok(
  format($$select public.create_chat_poll(%L, 'Quais músicas?', array['A', 'B', 'C'], true)$$, (select v from ids where k = 'grupo')),
  'cria enquete de múltipla escolha');
reset role;

insert into ids select 'poll2', id from chat_polls where conversation_id = (select v from ids where k = 'grupo') and question = 'Quais músicas?';
insert into ids select 'msg2', message_id from chat_polls where id = (select v from ids where k = 'poll2');
insert into ids select 'opt2_a', id from chat_poll_options where poll_id = (select v from ids where k = 'poll2') and position = 0;
insert into ids select 'opt2_b', id from chat_poll_options where poll_id = (select v from ids where k = 'poll2') and position = 1;

select pg_temp.entrar_como('e0100000-0000-4000-8000-000000000002');
select is(public.vote_chat_poll((select v from ids where k = 'poll2'), (select v from ids where k = 'opt2_a')), true, 'múltipla: marca A');
select is(public.vote_chat_poll((select v from ids where k = 'poll2'), (select v from ids where k = 'opt2_b')), true, 'múltipla: marca B também');
select is((select count(*)::int from chat_poll_votes where poll_id = (select v from ids where k = 'poll2') and profile_id = 'e0100000-0000-4000-8000-000000000002'),
  2, 'múltipla mantém os 2 votos');

-- Apagar a mensagem impede novos votos
select public.delete_chat_message((select v from ids where k = 'msg2'));
select throws_ok(
  format($$select public.vote_chat_poll(%L, %L)$$, (select v from ids where k = 'poll2'), (select v from ids where k = 'opt2_a')),
  'P0002', null, 'não vota em enquete apagada');
reset role;

select * from finish();
rollback;
