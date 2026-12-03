-- Regressão: apagar grupo de ensaio não escala banda em ensaios passados;
-- líder pode justificar o próprio evento passado; justificativa já aprovada
-- ainda devolve desconto em aberto.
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

select plan(8);

insert into auth.users (id, email) values
  ('c9000000-0000-4000-8000-000000000001', 'lider@reg.local'),
  ('c9000000-0000-4000-8000-000000000002', 'banda@reg.local'),
  ('c9000000-0000-4000-8000-000000000003', 'vocal@reg.local');

select pg_temp.entrar_como('c9000000-0000-4000-8000-000000000001');
select public.create_church('Igreja Reg');
reset role;

create temporary table ids (k text primary key, v uuid) on commit drop;
grant select on ids to authenticated;
insert into ids select 'church', id from churches where name = 'Igreja Reg';
insert into ids select 'louvor', id from ministries where church_id = (select v from ids where k = 'church');
insert into ids select 'lider', id from ministry_members where user_id = 'c9000000-0000-4000-8000-000000000001';

insert into ministry_roles (church_id, ministry_id, name) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'Bateria Reg'),
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'Vocal Reg');
insert into ids select 'r_banda', id from ministry_roles where name = 'Bateria Reg';
insert into ids select 'r_vocal', id from ministry_roles where name = 'Vocal Reg';

insert into church_members (church_id, user_id) values
  ((select v from ids where k = 'church'), 'c9000000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), 'c9000000-0000-4000-8000-000000000003');
insert into ministry_members (church_id, ministry_id, user_id) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'c9000000-0000-4000-8000-000000000002'),
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'c9000000-0000-4000-8000-000000000003');
insert into ids select 'banda', id from ministry_members where user_id = 'c9000000-0000-4000-8000-000000000002';
insert into ids select 'vocal', id from ministry_members where user_id = 'c9000000-0000-4000-8000-000000000003';

insert into rehearsal_groups (church_id, ministry_id, name, role_ids) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'Ensaio da banda', array[(select v from ids where k = 'r_banda')]::uuid[]),
  ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'Ensaio de vozes', array[(select v from ids where k = 'r_vocal')]::uuid[]);
insert into ids select 'g_vozes', id from rehearsal_groups where name = 'Ensaio de vozes';

-- Culto passado com banda e vocal; ensaio de vozes passado (só vocal)
insert into events (church_id, ministry_id, kind, title, starts_at, arrive_at, ends_at)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'service', 'Culto Reg',
        now() - interval '5 days', now() - interval '5 days' - interval '1 hour', now() - interval '5 days' + interval '2 hours');
insert into ids select 'culto', id from events where title = 'Culto Reg';
insert into schedule_assignments (church_id, event_id, ministry_member_id, ministry_role_id) values
  ((select v from ids where k = 'church'), (select v from ids where k = 'culto'), (select v from ids where k = 'banda'), (select v from ids where k = 'r_banda')),
  ((select v from ids where k = 'church'), (select v from ids where k = 'culto'), (select v from ids where k = 'vocal'), (select v from ids where k = 'r_vocal'));

insert into events (church_id, ministry_id, kind, title, starts_at, arrive_at, ends_at, service_event_id, rehearsal_group_id)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'rehearsal', 'Ensaio de vozes · Culto Reg',
        now() - interval '5 days' - interval '1 hour', now() - interval '5 days' - interval '1 hour', now() - interval '5 days',
        (select v from ids where k = 'culto'), (select v from ids where k = 'g_vozes'));
insert into ids select 'vozes', id from events where title = 'Ensaio de vozes · Culto Reg';

-- 1) Apagar o grupo "Ensaio de vozes" NÃO pode colocar a banda no ensaio passado
select pg_temp.entrar_como('c9000000-0000-4000-8000-000000000001');
delete from rehearsal_groups where id = (select v from ids where k = 'g_vozes');
reset role;

select is(
  (select count(*)::int from schedule_assignments
   where event_id = (select v from ids where k = 'vozes')
     and ministry_member_id = (select v from ids where k = 'banda')),
  0,
  'apagar grupo não escala a banda no ensaio de vozes passado'
);

-- 2) Líder pode justificar o próprio evento que já passou
insert into point_ledger (church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'),
        public.cycle_for_event((select v from ids where k = 'culto')),
        (select v from ids where k = 'lider'), -20, 'absence', (select v from ids where k = 'culto'), 'Falta sem aviso');

select pg_temp.entrar_como('c9000000-0000-4000-8000-000000000001');
select lives_ok(
  format($$select public.leader_register_justification(%L, %L, 'absence', 'Viagem')$$,
    (select v from ids where k = 'culto'), (select v from ids where k = 'lider')),
  'líder pode justificar o próprio evento passado'
);
reset role;

select is(
  (select coalesce(sum(delta), 0)::int from point_ledger
   where ministry_member_id = (select v from ids where k = 'lider')
     and event_id = (select v from ids where k = 'culto')),
  0,
  'pontos do próprio líder são devolvidos'
);

-- 3) Aviso já aprovado no culto junto, mas desconto em aberto no ensaio:
--    leader_register_justification devolve os pontos em vez de dar erro
insert into justifications (church_id, event_id, ministry_member_id, kind, reason, status)
values ((select v from ids where k = 'church'), (select v from ids where k = 'culto'),
        (select v from ids where k = 'vocal'), 'absence', 'Doente', 'approved');
insert into point_ledger (church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'),
        public.cycle_for_event((select v from ids where k = 'vozes')),
        (select v from ids where k = 'vocal'), -20, 'absence', (select v from ids where k = 'vozes'), 'Falta sem aviso');

select pg_temp.entrar_como('c9000000-0000-4000-8000-000000000001');
select lives_ok(
  format($$select public.leader_register_justification(%L, %L, 'absence', 'Doente')$$,
    (select v from ids where k = 'vozes'), (select v from ids where k = 'vocal')),
  'aviso já aprovado no evento junto ainda devolve desconto em aberto'
);
select is(
  (select coalesce(sum(delta), 0)::int from point_ledger
   where ministry_member_id = (select v from ids where k = 'vocal')
     and event_id = (select v from ids where k = 'vozes')),
  0,
  'desconto em aberto no ensaio foi devolvido'
);
select throws_ok(
  format($$select public.leader_register_justification(%L, %L, 'absence', 'Doente')$$,
    (select v from ids where k = 'vozes'), (select v from ids where k = 'vocal')),
  '22023', null,
  'sem desconto em aberto, mantém o bloqueio de duplicata'
);
reset role;

-- 4) Remarcar evento futuro cancela aviso pendente ou aprovado do horário antigo
insert into events (church_id, ministry_id, kind, title, starts_at)
values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'rehearsal', 'Ensaio Remarcado',
        now() + interval '1 day');
insert into ids select 'remarcado', id from events where title = 'Ensaio Remarcado';
insert into justifications (church_id, event_id, ministry_member_id, kind, reason, status)
values ((select v from ids where k = 'church'), (select v from ids where k = 'remarcado'),
        (select v from ids where k = 'vocal'), 'absence', 'Não posso hoje', 'approved');

select pg_temp.entrar_como('c9000000-0000-4000-8000-000000000001');
update events set starts_at = now() + interval '2 days'
where id = (select v from ids where k = 'remarcado');
reset role;

select is(
  (select count(*)::int from justifications where event_id = (select v from ids where k = 'remarcado')),
  0,
  'remarcar evento futuro cancela justificativa do horário antigo'
);
select is(
  (select count(*)::int from justification_log
   where event_id = (select v from ids where k = 'remarcado') and action = 'cancelled'),
  1,
  'cancelamento por remarcação fica registrado no histórico'
);

select * from finish();
rollback;
