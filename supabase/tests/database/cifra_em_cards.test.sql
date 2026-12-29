-- Cifra em cards — coluna aditiva `songs.cards_data` e permissões RLS.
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

select plan(5);

insert into auth.users (id, email) values
  ('c1000000-0000-4000-8000-000000000001', 'lider@cards.local'),
  ('c1000000-0000-4000-8000-000000000002', 'membro@cards.local');

select pg_temp.entrar_como('c1000000-0000-4000-8000-000000000001');
select public.create_church('Igreja Cards');
reset role;

create temporary table ids (k text primary key, v uuid) on commit drop;
grant select on ids to authenticated;
insert into ids select 'church', id from churches where name = 'Igreja Cards';
insert into ids select 'louvor', id from ministries where church_id = (select v from ids where k = 'church');
insert into church_members (church_id, user_id)
  values ((select v from ids where k = 'church'), 'c1000000-0000-4000-8000-000000000002');
insert into ministry_members (church_id, ministry_id, user_id)
  values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'c1000000-0000-4000-8000-000000000002');
insert into songs (church_id, ministry_id, title, original_key)
  values ((select v from ids where k = 'church'), (select v from ids where k = 'louvor'), 'Música Cards', 'G');
insert into ids select 'song', id from songs where title = 'Música Cards';

-- 1. Música sem cards começa com NULL
select is((select cards_data from songs where id = (select v from ids where k = 'song')), null, 'música nova tem cards_data nulo');

-- 2. Líder salva objeto JSON de cards
select pg_temp.entrar_como('c1000000-0000-4000-8000-000000000001');
select lives_ok(
  format($$update songs set cards_data = '{"original_key":"G","cards":[{"section":"Verso","lines":[{"measures":[[{"chord":"G","text":"Teste"}]]}]}]}'::jsonb where id = %L$$,
    (select v from ids where k = 'song')),
  'líder salva cards_data válido');

-- 3. JSON não-objeto (ex.: array) é recusado pelo check
select throws_ok(
  format($$update songs set cards_data = '[]'::jsonb where id = %L$$,
    (select v from ids where k = 'song')),
  '23514', null, 'cards_data fora de objeto JSON é recusado');
reset role;

-- 4. Membro comum lê os cards
select pg_temp.entrar_como('c1000000-0000-4000-8000-000000000002');
select is(
  (select cards_data->>'original_key' from songs where id = (select v from ids where k = 'song')),
  'G',
  'membro lê cards_data da música');

-- 5. Membro comum não altera cards_data
update songs set cards_data = null where id = (select v from ids where k = 'song');
reset role;
select is(
  (select cards_data->>'original_key' from songs where id = (select v from ids where k = 'song')),
  'G',
  'membro comum não consegue alterar cards_data');

select * from finish();
rollback;
