-- =============================================================================
-- Correções: ensaios por grupo ao apagar grupo + justificativa pelo líder
--
-- 1) Apagar um grupo de ensaio (ex.: "Ensaio de vozes") definia
--    events.rehearsal_group_id = null nos ensaios passados (ON DELETE SET NULL).
--    Isso disparava events_copy_service_team -> sync_rehearsal_team, e sem grupo
--    rehearsal_takes_role() devolvia true para TODAS as funções, colocando a
--    banda inteira nos ensaios de vozes passados e gerando −20 ("Falta sem
--    aviso") no process_absences.
--    Agora:
--    - copy_service_team_to_rehearsal não roda em UPDATE quando
--      rehearsal_group_id vira null nem em ensaio que já começou;
--    - mirror_service_assignments não espelha para ensaio passado sem grupo
--      quando o ministério usa grupos de ensaio;
--    - limpeza única remove essas escalas indevidas (sem presença) e devolve os
--      pontos descontados em aberto ("Correção: fora deste ensaio").
--
-- 2) leader_register_justification:
--    - se já existe aviso aprovado (neste evento ou no evento junto) mas ainda
--      há desconto em aberto no extrato, devolve os pontos em vez de falhar com
--      "Já existe justificativa aprovada para este evento";
--    - permite ao líder registrar justificativa para si mesmo em eventos que já
--      começaram (já que "Avisar atraso ou falta" só funciona antes do início).
--    - limpeza única devolve descontos em aberto que já têm aviso aprovado.
-- =============================================================================

-- 1) Gatilhos de espelho culto -> ensaio --------------------------------------

create or replace function public.copy_service_team_to_rehearsal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.service_event_id is not null
     and (tg_op = 'INSERT'
          or (new.starts_at > now()
              and (old.service_event_id is distinct from new.service_event_id
                   or (old.rehearsal_group_id is distinct from new.rehearsal_group_id
                       and new.rehearsal_group_id is not null)))) then
    perform public.sync_rehearsal_team(new.id);
  end if;
  return null;
end;
$$;

create or replace function public.mirror_service_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.ministry_member_id = new.ministry_member_id
     and old.ministry_role_id is not distinct from new.ministry_role_id then
    if new.status = 'declined' and old.status <> 'declined' then
      delete from public.schedule_assignments
      where event_id in (select id from public.events where service_event_id = new.event_id)
        and ministry_member_id = new.ministry_member_id
        and ministry_role_id is not distinct from new.ministry_role_id;
    end if;
    return null;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    delete from public.schedule_assignments
    where event_id in (select id from public.events where service_event_id = old.event_id)
      and ministry_member_id = old.ministry_member_id
      and ministry_role_id is not distinct from old.ministry_role_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.status not in ('declined', 'benched') then
    insert into public.schedule_assignments (church_id, event_id, ministry_member_id, ministry_role_id)
    select new.church_id, r.id, new.ministry_member_id, new.ministry_role_id
    from public.events r
    where r.service_event_id = new.event_id
      and public.rehearsal_takes_role(r.id, new.ministry_role_id)
      and not (
        r.starts_at <= now()
        and r.rehearsal_group_id is null
        and exists (select 1 from public.rehearsal_groups g where g.ministry_id = r.ministry_id)
      )
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- 2) Devolução de descontos (review_justification + leader_register_justification)

create or replace function public.review_justification(
  p_justification_id uuid,
  p_approve boolean,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_just     public.justifications%rowtype;
  v_refund   integer;
  v_cycle_id uuid;
  v_ev       public.events%rowtype;
begin
  select * into v_just from public.justifications where id = p_justification_id for update;
  if not found then
    raise exception 'Justificativa não encontrada' using errcode = 'P0002';
  end if;
  if not public.is_leader_of_member(v_just.ministry_member_id) then
    raise exception 'Só o líder do ministério decide' using errcode = '42501';
  end if;
  if v_just.status <> 'pending' then
    raise exception 'Esta justificativa já foi analisada' using errcode = '22023';
  end if;
  update public.justifications
  set status = case when p_approve then 'approved'::public.justification_status else 'rejected' end,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_note = p_note
  where id = p_justification_id;

  if not p_approve then
    return;
  end if;

  for v_ev in
    select x.* from public.events x
    where x.id = v_just.event_id or public.events_joint(x.id, v_just.event_id)
  loop
    -- quem saiu do culto por faltar ao ensaio volta (conforme a regra do líder)
    if v_ev.service_event_id is not null and exists (
      select 1 from public.ministry_settings s
      where s.ministry_id = v_ev.ministry_id
        and (v_just.kind = 'late' or s.rehearsal_excused_policy = 'can_play')
    ) and exists (
      select 1 from public.schedule_assignments sa
      where sa.event_id = v_ev.id and sa.ministry_member_id = v_just.ministry_member_id
    ) then
      perform public.apply_late_consequence(v_ev.id, v_just.ministry_member_id, 'none');
    end if;

    -- devolve o que já foi descontado por atraso/falta neste evento
    select -coalesce(sum(pl.delta), 0)::integer, max(pl.cycle_id::text)::uuid
      into v_refund, v_cycle_id
    from public.point_ledger pl
    where pl.event_id = v_ev.id
      and pl.ministry_member_id = v_just.ministry_member_id
      and (pl.reason in ('late', 'absence')
           or (pl.reason = 'adjustment' and (pl.note like 'Aviso aprovado%' or pl.note like 'Correção:%')));
    if v_refund > 0 and v_cycle_id is not null then
      insert into public.point_ledger (
        church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note, created_by
      ) values (
        v_ev.church_id, v_ev.ministry_id, v_cycle_id, v_just.ministry_member_id, v_refund,
        'adjustment', v_ev.id,
        'Aviso aprovado: ' || case when v_just.kind = 'late' then 'atraso' else 'falta' end || ' sem desconto',
        auth.uid()
      );
    end if;
  end loop;
end;
$$;

create or replace function public.leader_register_justification(
  p_event_id uuid,
  p_ministry_member_id uuid,
  p_kind public.justification_kind,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event    public.events%rowtype;
  v_just     public.justifications%rowtype;
  v_mm       public.ministry_members%rowtype;
  v_ev       public.events%rowtype;
  v_note     text;
  v_refund   integer;
  v_cycle_id uuid;
  v_refunded integer := 0;
begin
  if not public.is_leader_of_member(p_ministry_member_id) then
    raise exception 'Só o líder do ministério registra justificativa por outra pessoa'
      using errcode = '42501';
  end if;
  select * into v_mm from public.ministry_members where id = p_ministry_member_id;
  select * into v_event from public.events where id = p_event_id;
  if not found or v_event.ministry_id <> v_mm.ministry_id then
    raise exception 'Evento não encontrado neste ministério' using errcode = 'P0002';
  end if;
  -- antes do evento começar, o próprio líder usa "Avisar atraso ou falta";
  -- depois que já passou, esse botão não está mais disponível para ninguém
  if v_mm.user_id = auth.uid() and v_event.starts_at > now() then
    raise exception 'Para você mesmo, use "Avisar atraso ou falta"' using errcode = '22023';
  end if;

  v_note := 'Registrado pelo líder';

  -- aviso deste evento ou do evento junto (mesma chegada)
  v_just := public.covering_justification(p_event_id, p_ministry_member_id);

  if v_just.id is not null and v_just.status = 'approved' then
    -- já aprovado: devolve qualquer desconto que ainda tenha ficado em aberto
    for v_ev in
      select x.* from public.events x
      where x.id in (p_event_id, v_just.event_id)
         or public.events_joint(x.id, p_event_id)
         or public.events_joint(x.id, v_just.event_id)
    loop
      select -coalesce(sum(pl.delta), 0)::integer, max(pl.cycle_id::text)::uuid
        into v_refund, v_cycle_id
      from public.point_ledger pl
      where pl.event_id = v_ev.id
        and pl.ministry_member_id = p_ministry_member_id
        and (pl.reason in ('late', 'absence')
             or (pl.reason = 'adjustment' and (pl.note like 'Aviso aprovado%' or pl.note like 'Correção:%')));
      if v_refund > 0 and v_cycle_id is not null then
        insert into public.point_ledger (
          church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note, created_by
        ) values (
          v_ev.church_id, v_ev.ministry_id, v_cycle_id, p_ministry_member_id, v_refund,
          'adjustment', v_ev.id,
          'Aviso aprovado: ' || case when v_just.kind = 'late' then 'atraso' else 'falta' end || ' sem desconto',
          auth.uid()
        );
        v_refunded := v_refunded + v_refund;
      end if;
    end loop;
    if v_refunded > 0 then
      return v_just.id;
    end if;
    raise exception 'Já existe justificativa aprovada para este evento' using errcode = '22023';
  end if;

  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Escreva o motivo' using errcode = '22023';
  end if;

  if v_just.id is null then
    insert into public.justifications
      (church_id, event_id, ministry_member_id, kind, reason, status, created_by)
    values (v_event.church_id, p_event_id, p_ministry_member_id, p_kind, trim(p_reason),
            'pending', auth.uid())
    returning * into v_just;
  else
    perform 1 from public.justifications where id = v_just.id for update;
    v_note := case when v_just.status = 'rejected'
                   then 'Líder mudou de recusado para aprovado'
                   else 'Aprovado pelo líder' end;
    -- o líder pode corrigir tipo e motivo; o original fica no histórico
    update public.justifications
    set kind = p_kind, reason = trim(p_reason), status = 'pending',
        reviewed_by = null, reviewed_at = null, review_note = null
    where id = v_just.id;
  end if;

  perform public.review_justification(v_just.id, true, v_note);
  return v_just.id;
end;
$$;

-- 3) Limpeza única dos dados afetados em produção -----------------------------

do $$
declare
  v_rec      record;
  v_refund   integer;
  v_cycle_id uuid;
begin
  -- 3a) Remove escalas indevidas em ensaios (sem presença registrada):
  --   - criadas depois que o ensaio já tinha acabado em ensaio sem grupo
  --     (efeito do ON DELETE SET NULL disparando sync_rehearsal_team);
  --   - função fora do grupo atual do ensaio;
  --   - ensaio sem grupo cujo nome bate com um grupo atual e a função não é dele.
  create temp table _bogus_rehearsal_members (
    event_id           uuid not null,
    ministry_member_id uuid not null,
    church_id          uuid not null,
    ministry_id        uuid not null
  ) on commit drop;

  with bogus as (
    select sa.id, sa.event_id, sa.ministry_member_id, e.church_id, e.ministry_id
    from public.schedule_assignments sa
    join public.events e on e.id = sa.event_id
    where e.service_event_id is not null
      and not exists (
        select 1 from public.checkins c
        where c.event_id = e.id and c.ministry_member_id = sa.ministry_member_id
      )
      and (
        (e.rehearsal_group_id is null
         and sa.created_at > public.event_end(e.starts_at, e.ends_at))
        or (e.rehearsal_group_id is not null
            and sa.ministry_role_id is not null
            and not public.rehearsal_takes_role(e.id, sa.ministry_role_id))
        or (e.rehearsal_group_id is null
            and sa.ministry_role_id is not null
            and exists (
              select 1 from public.rehearsal_groups g
              where g.ministry_id = e.ministry_id
                and e.title like g.name || ' · %'
                and not (sa.ministry_role_id = any (g.role_ids))
            ))
      )
  ),
  del as (
    delete from public.schedule_assignments sa
    using bogus b
    where sa.id = b.id
    returning b.event_id, b.ministry_member_id, b.church_id, b.ministry_id
  )
  insert into _bogus_rehearsal_members (event_id, ministry_member_id, church_id, ministry_id)
  select distinct event_id, ministry_member_id, church_id, ministry_id
  from del;

  -- devolve descontos de "falta sem aviso" em aberto dessas escalas removidas
  -- (só quando a pessoa não ficou em nenhuma outra função naquele ensaio)
  for v_rec in
    select b.event_id, b.ministry_member_id, b.church_id, b.ministry_id
    from _bogus_rehearsal_members b
    where not exists (
      select 1 from public.schedule_assignments sa
      where sa.event_id = b.event_id and sa.ministry_member_id = b.ministry_member_id
    )
  loop
    select -coalesce(sum(pl.delta), 0)::integer, max(pl.cycle_id::text)::uuid
      into v_refund, v_cycle_id
    from public.point_ledger pl
    where pl.event_id = v_rec.event_id
      and pl.ministry_member_id = v_rec.ministry_member_id
      and (pl.reason = 'absence'
           or (pl.reason = 'adjustment' and (pl.note like 'Aviso aprovado%' or pl.note like 'Correção:%')));
    if v_refund > 0 and v_cycle_id is not null then
      insert into public.point_ledger (
        church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note
      ) values (
        v_rec.church_id, v_rec.ministry_id, v_cycle_id, v_rec.ministry_member_id,
        v_refund, 'adjustment', v_rec.event_id, 'Correção: fora deste ensaio'
      );
    end if;
  end loop;

  -- 3b) Devolve descontos em aberto que já tinham aviso aprovado (neste evento ou no evento junto)
  for v_rec in
    select distinct j.ministry_member_id, j.kind, e.id as event_id, e.church_id, e.ministry_id
    from public.justifications j
    join public.events e on e.id = j.event_id or public.events_joint(e.id, j.event_id)
    where j.status = 'approved'
  loop
    select -coalesce(sum(pl.delta), 0)::integer, max(pl.cycle_id::text)::uuid
      into v_refund, v_cycle_id
    from public.point_ledger pl
    where pl.event_id = v_rec.event_id
      and pl.ministry_member_id = v_rec.ministry_member_id
      and (pl.reason in ('late', 'absence')
           or (pl.reason = 'adjustment' and (pl.note like 'Aviso aprovado%' or pl.note like 'Correção:%')));
    if v_refund > 0 and v_cycle_id is not null then
      insert into public.point_ledger (
        church_id, ministry_id, cycle_id, ministry_member_id, delta, reason, event_id, note
      ) values (
        v_rec.church_id, v_rec.ministry_id, v_cycle_id, v_rec.ministry_member_id,
        v_refund, 'adjustment', v_rec.event_id,
        'Aviso aprovado: ' || case when v_rec.kind = 'late' then 'atraso' else 'falta' end || ' sem desconto'
      );
    end if;
  end loop;

  -- 3c) Cancela avisos de eventos futuros enviados antes da última remarcação
  --     (e não reconfirmados depois dela), para não valerem no novo dia/horário.
  delete from public.justifications j
  using public.events e
  where e.id = j.event_id
    and e.starts_at > now()
    and e.rescheduled_at is not null
    and j.status in ('pending', 'approved')
    and coalesce(j.reconfirmed_at, j.created_at) < e.rescheduled_at;
end;
$$;

-- 4) Remarcar evento futuro cancela avisos feitos para o horário antigo -------
create or replace function public.events_cancel_justifications_on_reschedule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.starts_at is distinct from old.starts_at and new.starts_at > now() then
    delete from public.justifications
    where event_id = new.id
      and status in ('pending', 'approved');
  end if;
  return null;
end;
$$;
revoke execute on function public.events_cancel_justifications_on_reschedule() from public, anon, authenticated;
create trigger events_cancel_justifications_on_reschedule
  after update of starts_at on public.events
  for each row execute function public.events_cancel_justifications_on_reschedule();

