-- =============================================================================
-- Cantor (lead) por música no setlist e tons por cantor
--  - setlist_items.singer_member_id: quem canta o lead naquela música do culto
--    (opcional; fica em branco ao adicionar).
--  - song_singer_keys: tom cadastrado manualmente para um cantor numa música
--    (mesmo antes de cantar num culto); junto do histórico de setlist_items,
--    permite sugerir o tom automaticamente ao escolher quem canta.
-- =============================================================================

alter table public.setlist_items
  add column singer_member_id uuid;

alter table public.setlist_items
  add constraint setlist_items_singer_fkey
  foreign key (singer_member_id, church_id)
  references public.ministry_members (id, church_id)
  on delete set null (singer_member_id);

create index setlist_items_song_singer_idx
  on public.setlist_items (song_id, singer_member_id)
  where singer_member_id is not null;

-- Atualiza o gatilho existente para também validar que o cantor é do mesmo ministério
create or replace function public.setlist_item_same_ministry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.setlists s
    join public.events e on e.id = s.event_id
    join public.songs so on so.ministry_id = e.ministry_id
    where s.id = new.setlist_id and so.id = new.song_id
  ) then
    raise exception 'A música não é do repertório deste ministério' using errcode = '22023';
  end if;

  if new.singer_member_id is not null and not exists (
    select 1
    from public.setlists s
    join public.events e on e.id = s.event_id
    join public.ministry_members mm on mm.id = new.singer_member_id
    where s.id = new.setlist_id and mm.ministry_id = e.ministry_id
  ) then
    raise exception 'O cantor não pertence a este ministério' using errcode = '22023';
  end if;

  return new;
end;
$$;

-- Tons cadastrados por cantor na página da música
create table public.song_singer_keys (
  id                 uuid primary key default gen_random_uuid(),
  church_id          uuid not null,
  song_id            uuid not null,
  ministry_member_id uuid not null,
  key                text not null check (key ~ '^[A-G](#|b)?m?$'),
  updated_at         timestamptz not null default now(),
  foreign key (song_id, church_id) references public.songs (id, church_id) on delete cascade,
  foreign key (ministry_member_id, church_id) references public.ministry_members (id, church_id) on delete cascade,
  unique (song_id, ministry_member_id)
);
create index song_singer_keys_song_idx on public.song_singer_keys (song_id);
create index song_singer_keys_church_idx on public.song_singer_keys (church_id);

-- Música e cantor têm de pertencer ao mesmo ministério
create or replace function public.song_singer_key_same_ministry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.songs s
    join public.ministry_members mm on mm.ministry_id = s.ministry_id
    where s.id = new.song_id and mm.id = new.ministry_member_id
  ) then
    raise exception 'O cantor não pertence ao ministério desta música' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.song_singer_key_same_ministry() from public, anon, authenticated;

create trigger song_singer_keys_same_ministry
  before insert or update on public.song_singer_keys
  for each row execute function public.song_singer_key_same_ministry();

-- Quem pode editar tons por cantor na música: líder, quem edita músicas ou quem edita setlists
create or replace function public.can_edit_song_singer_key(p_song_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.songs s
    where s.id = p_song_id
      and (
        public.has_ministry_permission(s.ministry_id, 'songs')
        or public.has_ministry_permission(s.ministry_id, 'setlists')
      )
  );
$$;
revoke execute on function public.can_edit_song_singer_key(uuid) from public, anon;
grant execute on function public.can_edit_song_singer_key(uuid) to authenticated;

alter table public.song_singer_keys enable row level security;

create policy song_singer_keys_select on public.song_singer_keys
  for select to authenticated using (public.is_church_member(church_id));

create policy song_singer_keys_insert on public.song_singer_keys
  for insert to authenticated with check (public.can_edit_song_singer_key(song_id));

create policy song_singer_keys_update on public.song_singer_keys
  for update to authenticated
  using (public.can_edit_song_singer_key(song_id))
  with check (public.can_edit_song_singer_key(song_id));

create policy song_singer_keys_delete on public.song_singer_keys
  for delete to authenticated using (public.can_edit_song_singer_key(song_id));
