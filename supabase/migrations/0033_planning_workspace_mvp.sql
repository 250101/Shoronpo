-- Shoronpo - MVP operativo de Produccion/Planeacion para diciembre de 2026.
--
-- El motor de la preview trabaja sobre un documento completo en memoria. Para
-- poder usarlo ya, sin bloquear el futuro modelo normalizado, persistimos ese
-- documento por obrador con versionado optimista. No usa localStorage ni
-- expone escritura directa sobre la tabla: toda mutacion pasa por la RPC.

begin;

create table public.planning_workspaces (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete restrict,
  state jsonb not null,
  version bigint not null default 1 check (version > 0),
  updated_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint planning_workspaces_location_unique unique (location_id),
  constraint planning_workspaces_state_object check (jsonb_typeof(state) = 'object'),
  constraint planning_workspaces_state_size check (pg_column_size(state) <= 8388608)
);

comment on table public.planning_workspaces is
  'MVP diciembre 2026: documento operativo versionado de Produccion/Planeacion por obrador. Se normalizara por dominio sin cambiar la experiencia del usuario.';

create index idx_planning_workspaces_updated_at
  on public.planning_workspaces (updated_at desc);

alter table public.planning_workspaces enable row level security;

create policy planning_workspaces_select_authorized
  on public.planning_workspaces
  for select
  to authenticated
  using (
    public.is_active_user()
    and (not public.is_admin() or public.is_admin_aal2())
    and (
      public.is_admin_aal2()
      or public.has_role('DIRECCION')
      or (public.has_role('OBRADOR') and location_id in (select public.user_location_ids()))
    )
  );

-- No hay policies de INSERT/UPDATE/DELETE. El cliente solo puede leer y la
-- escritura atomica se realiza mediante save_planning_workspace().
revoke all on public.planning_workspaces from public, anon, authenticated;
grant select on public.planning_workspaces to authenticated;

create or replace function public.save_planning_workspace(
  p_location_id uuid,
  p_state jsonb,
  p_expected_version bigint default 0
) returns table(version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.planning_workspaces%rowtype;
  v_saved public.planning_workspaces%rowtype;
begin
  if auth.uid() is null then
    raise exception 'PLANNING_AUTH_REQUIRED';
  end if;

  if not public.is_active_user() then
    raise exception 'PLANNING_USER_INACTIVE';
  end if;

  if public.is_admin() and not public.is_admin_aal2() then
    raise exception 'PLANNING_MFA_REQUIRED';
  end if;

  if not (
    public.is_admin_aal2()
    or (
      public.has_role('OBRADOR')
      and p_location_id in (select public.user_location_ids())
    )
  ) then
    raise exception 'PLANNING_FORBIDDEN';
  end if;

  if p_state is null or jsonb_typeof(p_state) <> 'object' then
    raise exception 'PLANNING_INVALID_STATE';
  end if;
  if pg_column_size(p_state) > 8388608 then
    raise exception 'PLANNING_STATE_TOO_LARGE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('planning:' || p_location_id::text, 0));

  select * into v_existing
  from public.planning_workspaces w
  where w.location_id = p_location_id;

  if not found then
    if coalesce(p_expected_version, 0) <> 0 then
      raise exception 'PLANNING_VERSION_CONFLICT';
    end if;

    insert into public.planning_workspaces(location_id, state, version, updated_by)
    values(p_location_id, p_state, 1, auth.uid())
    returning * into v_saved;
  else
    if coalesce(p_expected_version, 0) <> v_existing.version then
      raise exception 'PLANNING_VERSION_CONFLICT';
    end if;

    update public.planning_workspaces
    set state = p_state,
        version = v_existing.version + 1,
        updated_by = auth.uid(),
        updated_at = now()
    where id = v_existing.id
    returning * into v_saved;
  end if;

  insert into public.audit_log(
    actor_id, action, entity, entity_id, location_id, metadata
  ) values (
    auth.uid(),
    case when v_existing.id is null then 'INSERT' else 'UPDATE' end,
    'planning_workspaces',
    v_saved.id::text,
    p_location_id,
    jsonb_build_object(
      'version', v_saved.version,
      'previous_version', case when v_existing.id is null then null else v_existing.version end,
      'state_bytes', pg_column_size(p_state)
    )
  );

  return query select v_saved.version, v_saved.updated_at;
end;
$$;

revoke all on function public.save_planning_workspace(uuid, jsonb, bigint)
  from public, anon;
grant execute on function public.save_planning_workspace(uuid, jsonb, bigint)
  to authenticated;

comment on function public.save_planning_workspace(uuid, jsonb, bigint) is
  'Guarda atomicamente el MVP de Planeacion con control optimista. Solo ADMINISTRADOR u OBRADOR asignado; DIRECCION conserva lectura.';

commit;

