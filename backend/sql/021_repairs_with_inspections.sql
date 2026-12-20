-- Run after 020_repair_management.sql.
begin;

drop function if exists public.report_property_repair(uuid, uuid, uuid, text, text, text, text);

create unique index if not exists inspections_id_property_idx on public.inspections (id, property_id);
alter table public.repairs
  alter column inspection_id set not null,
  drop constraint if exists repairs_inspection_property_fkey,
  add constraint repairs_inspection_property_fkey
    foreign key (inspection_id, property_id) references public.inspections (id, property_id);

create or replace function public.register_property_inspection(p_property_id uuid, p_request_id uuid,
  p_inspection_date date, p_technical_condition text, p_observations text, p_repair jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_inspector_id uuid := auth.uid();
  v_inspection public.inspections;
  v_repair record;
  v_title text := nullif(btrim(p_repair ->> 'title'), '');
  v_description text := nullif(btrim(p_repair ->> 'description'), '');
  v_priority text := p_repair ->> 'priority';
  v_estimated_cost text := p_repair ->> 'estimated_cost';
  v_result jsonb;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'inspector' then raise insufficient_privilege; end if;
  if p_property_id is null or p_request_id is null or p_inspection_date is null or not isfinite(p_inspection_date)
    or p_technical_condition is null or p_technical_condition not in ('good', 'fair', 'poor') then
    raise invalid_parameter_value;
  end if;
  if p_repair is not null then
    if jsonb_typeof(p_repair) <> 'object' then raise invalid_parameter_value; end if;
    if p_repair - array['title', 'description', 'priority', 'estimated_cost'] <> '{}'::jsonb
      or jsonb_typeof(p_repair -> 'title') is distinct from 'string' or v_title is null or length(v_title) > 200
      or jsonb_typeof(p_repair -> 'description') is distinct from 'string' or v_description is null or length(v_description) > 10000
      or v_priority is null or v_priority not in ('low', 'medium', 'high')
      or (v_estimated_cost is not null and (jsonb_typeof(p_repair -> 'estimated_cost') <> 'string'
        or v_estimated_cost !~ '^[0-9]{1,30}([.][0-9]{1,2})?$')) then
      raise invalid_parameter_value;
    end if;
  end if;

  insert into public.inspections (id, property_id, inspector_id, inspection_date, technical_condition, observations, created_at, updated_at)
    values (p_request_id, p_property_id, v_inspector_id, p_inspection_date, p_technical_condition, p_observations, now(), now())
    on conflict (id) do nothing returning * into v_inspection;
  if found then
    if p_repair is not null then
      insert into public.repairs (id, property_id, inspection_id, title, description, priority, status, estimated_cost, actual_cost, created_at, resolved_at)
        values (p_request_id, p_property_id, v_inspection.id, v_title, v_description, v_priority, 'pending', v_estimated_cost::numeric, null, now(), null)
        returning repairs as repair, xmin::text as version into v_repair;
      if (v_repair.repair).estimated_cost is distinct from v_estimated_cost::numeric then raise numeric_value_out_of_range; end if;
    end if;
  else
    select * into v_inspection from public.inspections where id = p_request_id;
    if not found or v_inspection.property_id is distinct from p_property_id
      or v_inspection.inspector_id is distinct from v_inspector_id
      or v_inspection.inspection_date is distinct from p_inspection_date
      or v_inspection.technical_condition is distinct from p_technical_condition
      or v_inspection.observations is distinct from p_observations then
      raise unique_violation;
    end if;
    -- Both rows share the request ID, so a replay cannot attach a repair to an old inspection.
    select r as repair, r.xmin::text as version into v_repair from public.repairs r
      where r.id = p_request_id and r.inspection_id = v_inspection.id and r.property_id = p_property_id;
    if found is distinct from (p_repair is not null)
      or (p_repair is not null and ((v_repair.repair).title is distinct from v_title
        or (v_repair.repair).description is distinct from v_description
        or (v_repair.repair).priority is distinct from v_priority
        or (v_repair.repair).estimated_cost is distinct from v_estimated_cost::numeric)) then
      raise unique_violation;
    end if;
  end if;

  v_result := jsonb_build_object('inspection', jsonb_build_object(
    'id', v_inspection.id, 'property_id', v_inspection.property_id, 'inspector_id', v_inspection.inspector_id,
    'inspection_date', v_inspection.inspection_date, 'technical_condition', v_inspection.technical_condition,
    'observations', v_inspection.observations, 'created_at', v_inspection.created_at, 'updated_at', v_inspection.updated_at
  ));
  if p_repair is not null then
    v_result := v_result || jsonb_build_object('repair', property_manager_private.repair_data(v_repair.repair, v_repair.version));
  end if;
  return v_result;
end;
$$;
revoke all on function public.register_property_inspection(uuid, uuid, date, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.register_property_inspection(uuid, uuid, date, text, text, jsonb) to authenticated;

create index if not exists repairs_open_property_idx on public.repairs (property_id)
  where status in ('pending', 'in_progress');

create or replace function public.property_map_locations(p_after uuid)
returns table (id uuid, county_code varchar, uat_code varchar, latitude double precision, longitude double precision, needs_repairs boolean)
language sql stable set search_path = '' as $$
  select p.id, p.county_code, p.uat_code, p.latitude, p.longitude,
    exists (select 1 from public.repairs r where r.property_id = p.id and r.status in ('pending', 'in_progress'))
  from public.properties p
  where p_after is null or p.id > p_after
  order by p.id
  limit 500;
$$;
revoke all on function public.property_map_locations(uuid) from public, anon, authenticated;
grant execute on function public.property_map_locations(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
