-- T20 and T21. Run after 008_property_access.sql and the inspection migrations.
begin;

alter table public.repairs enable row level security;
revoke insert, update, delete, truncate on public.repairs from public, anon, authenticated;
revoke insert (id, property_id, inspection_id, title, description, status, priority, estimated_cost, actual_cost, created_at, resolved_at),
  update (id, property_id, inspection_id, title, description, status, priority, estimated_cost, actual_cost, created_at, resolved_at)
  on public.repairs from public, anon, authenticated;
revoke select on public.repairs from public, anon;
revoke select (id, property_id, inspection_id, title, description, status, priority, estimated_cost, actual_cost, created_at, resolved_at)
  on public.repairs from public, anon;
grant select on public.repairs to authenticated;

drop policy if exists t20_repairs_read_guard on public.repairs;
create policy t20_repairs_read_guard on public.repairs as restrictive for select to authenticated
  using ((select property_manager_private.t8_current_role()) in ('admin', 'inspector'));
drop policy if exists t20_repairs_read on public.repairs;
create policy t20_repairs_read on public.repairs for select to authenticated
  using ((select property_manager_private.t8_current_role()) in ('admin', 'inspector'));

-- Numeric costs are serialized as strings. xmin is the database row version used for concurrent edits.
create or replace function property_manager_private.repair_data(r public.repairs, p_version text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'property_id', r.property_id, 'inspection_id', r.inspection_id,
    'inspection_date', (select i.inspection_date from public.inspections i
      where i.id = r.inspection_id and i.property_id = r.property_id),
    'title', r.title, 'description', r.description, 'status', r.status, 'priority', r.priority,
    'estimated_cost', r.estimated_cost::text, 'actual_cost', r.actual_cost::text,
    'created_at', r.created_at, 'resolved_at', r.resolved_at, 'version', p_version
  );
$$;
revoke all on function property_manager_private.repair_data(public.repairs, text) from public, anon, authenticated;

create or replace function public.property_repairs(p_property_id uuid, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := (select property_manager_private.t8_current_role());
  v_rows jsonb;
  v_counts jsonb;
begin
  if v_role is null or v_role not in ('admin', 'inspector') then raise insufficient_privilege; end if;
  if p_offset is null or p_offset < 0 or p_offset > 19999960 then raise invalid_parameter_value; end if;
  if not exists (select 1 from public.properties where id = p_property_id) then return null; end if;
  select coalesce(jsonb_agg(entry.data order by entry.created_at desc nulls last, entry.id desc), '[]'::jsonb) into v_rows
  from (select property_manager_private.repair_data(r, r.xmin::text) as data, r.created_at, r.id
    from public.repairs r where r.property_id = p_property_id
    order by r.created_at desc nulls last, r.id desc limit 21 offset p_offset) entry;
  select jsonb_build_object('pending', count(*) filter (where status = 'pending'),
    'in_progress', count(*) filter (where status = 'in_progress'), 'resolved', count(*) filter (where status = 'resolved'),
    'unknown', count(*) filter (where status is null or status not in ('pending', 'in_progress', 'resolved'))) into v_counts
  from public.repairs where property_id = p_property_id;
  return jsonb_build_object('repairs', v_rows, 'counts', v_counts);
end;
$$;

create or replace function public.report_property_repair(p_property_id uuid, p_request_id uuid, p_inspection_id uuid,
  p_title text, p_description text, p_priority text, p_estimated_cost text)
returns jsonb language plpgsql volatile security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_row record;
  v_inserted boolean;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'inspector' then raise insufficient_privilege; end if;
  if p_request_id is null or p_property_id is null or p_title is null or length(btrim(p_title)) not between 1 and 200
    or p_description is null or length(btrim(p_description)) not between 1 and 10000
    or p_priority is null or p_priority not in ('low', 'medium', 'high')
    or (p_estimated_cost is not null and p_estimated_cost !~ '^[0-9]{1,30}([.][0-9]{1,2})?$') then
    raise invalid_parameter_value;
  end if;
  perform 1 from public.properties where id = p_property_id for key share;
  if not found then raise no_data_found; end if;
  if p_inspection_id is not null then
    perform 1 from public.inspections where id = p_inspection_id and property_id = p_property_id for share;
    if not found then raise invalid_parameter_value using message = 'Inspection does not belong to this property.'; end if;
  end if;

  insert into public.repairs (id, property_id, inspection_id, title, description, priority, status, estimated_cost, actual_cost, created_at, resolved_at)
    values (p_request_id, p_property_id, p_inspection_id, btrim(p_title), btrim(p_description), p_priority,
      'pending', p_estimated_cost::numeric, null, now(), null)
    on conflict (id) do nothing;
  v_inserted := found;
  select r as repair, r.xmin::text as version into v_row from public.repairs r where id = p_request_id;
  if not found or (v_row.repair).property_id is distinct from p_property_id
    or (v_row.repair).inspection_id is distinct from p_inspection_id or (v_row.repair).title is distinct from btrim(p_title)
    or (v_row.repair).description is distinct from btrim(p_description) or (v_row.repair).priority is distinct from p_priority then
    raise unique_violation;
  end if;
  if (v_row.repair).estimated_cost is distinct from p_estimated_cost::numeric then
    if v_inserted then raise numeric_value_out_of_range; else raise unique_violation; end if;
  end if;
  return property_manager_private.repair_data(v_row.repair, v_row.version);
end;
$$;

create or replace function public.update_property_repair(p_property_id uuid, p_repair_id uuid,
  p_version text, p_status text, p_actual_cost text, p_set_cost boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_row record;
  v_status text;
  v_cost numeric;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'admin' then raise insufficient_privilege; end if;
  if p_version is null or p_version !~ '^[0-9]{1,10}$' or p_set_cost is null
    or (p_status is not null and p_status not in ('pending', 'in_progress', 'resolved'))
    or (p_actual_cost is not null and (not p_set_cost or p_actual_cost !~ '^[0-9]{1,30}([.][0-9]{1,2})?$'))
    or (p_status is null and not p_set_cost) then raise invalid_parameter_value; end if;

  select r as repair, r.xmin::text as version into v_row from public.repairs r
    where id = p_repair_id and property_id = p_property_id for update;
  if not found then raise no_data_found; end if;
  v_status := coalesce(p_status, (v_row.repair).status);
  v_cost := case when p_set_cost then p_actual_cost::numeric else (v_row.repair).actual_cost end;
  if v_status is not distinct from (v_row.repair).status and v_cost is not distinct from (v_row.repair).actual_cost then
    return property_manager_private.repair_data(v_row.repair, v_row.version);
  end if;
  if v_row.version <> p_version then raise serialization_failure using message = 'Repair was modified.'; end if;

  update public.repairs set status = v_status, actual_cost = v_cost,
    resolved_at = case when v_status is not distinct from status then resolved_at
      when v_status = 'resolved' then now() else null end
    where id = p_repair_id and property_id = p_property_id;
  select r as repair, r.xmin::text as version into v_row from public.repairs r where id = p_repair_id and property_id = p_property_id;
  if (v_row.repair).actual_cost is distinct from v_cost then raise numeric_value_out_of_range; end if;
  return property_manager_private.repair_data(v_row.repair, v_row.version);
end;
$$;

revoke all on function public.property_repairs(uuid, integer), public.report_property_repair(uuid, uuid, uuid, text, text, text, text),
  public.update_property_repair(uuid, uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.property_repairs(uuid, integer), public.report_property_repair(uuid, uuid, uuid, text, text, text, text),
  public.update_property_repair(uuid, uuid, text, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
