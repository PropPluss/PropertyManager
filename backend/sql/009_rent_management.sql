-- T9. Run in Supabase SQL Editor as the database owner after 008_property_access.sql.
-- Adds guarded functions and rent permissions; does not change tables or existing rows.
begin;

do $$
begin
  if to_regprocedure('property_manager_private.t8_current_role()') is null then
    raise exception 'Run 008_property_access.sql before this script.';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.rents'::regclass) then
    raise exception 'RLS must already be enabled on public.rents. Review its configuration first.';
  end if;
end;
$$;

-- History is append-only through the guarded recording function, including for admins.
revoke insert, update, delete, truncate on public.rents from public, anon, authenticated;
revoke insert (id, property_id, amount, currency, effective_from, created_at),
  update (id, property_id, amount, currency, effective_from, created_at)
  on public.rents from public, anon, authenticated;
revoke select on public.rents from public, anon;
revoke select (id, property_id, amount, currency, effective_from, created_at)
  on public.rents from public, anon;
grant select on public.rents to authenticated;

-- Restrictive: another permissive read policy cannot expose rents to inspectors.
drop policy if exists t9_rents_admin_read_guard on public.rents;
create policy t9_rents_admin_read_guard on public.rents as restrictive
  for select to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin');

-- Shared with the future portfolio dashboard. Amount remains numeric for exact SQL sums.
create or replace function property_manager_private.current_rent_rows(
  p_as_of date, p_property_id uuid default null
)
returns table (id uuid, property_id uuid, amount numeric, currency varchar,
  effective_from date, created_at timestamp)
language sql stable set search_path = ''
as $$
  select distinct on (r.property_id)
    r.id, r.property_id, r.amount, r.currency, r.effective_from, r.created_at
  from public.rents r
  where r.effective_from <= p_as_of
    and (p_property_id is null or r.property_id = p_property_id)
  order by r.property_id, r.effective_from desc, r.created_at desc, r.id desc;
$$;
revoke all on function property_manager_private.current_rent_rows(date, uuid)
  from public, anon, authenticated;

create or replace function public.property_rent_history(p_property_id uuid, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_as_of date := (current_timestamp at time zone 'Europe/Bucharest')::date;
  v_rows jsonb;
  v_current jsonb;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'admin' then
    raise insufficient_privilege using message = 'Rent access denied.';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 19999960 then
    raise invalid_parameter_value using message = 'Invalid history offset.';
  end if;
  if not exists (select 1 from public.properties p where p.id = p_property_id) then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(entry) order by entry.effective_from desc,
    entry.created_at desc, entry.id desc), '[]'::jsonb) into v_rows
  from (
    select r.id, r.property_id, r.amount::text as amount, r.currency, r.effective_from, r.created_at
    from public.rents r where r.property_id = p_property_id
    order by r.effective_from desc, r.created_at desc, r.id desc
    limit 21 offset p_offset
  ) entry;

  select to_jsonb(entry) into v_current from (
    select r.id, r.property_id, r.amount::text as amount, r.currency, r.effective_from, r.created_at
    from property_manager_private.current_rent_rows(v_as_of, p_property_id) r
  ) entry;
  return jsonb_build_object('rents', v_rows, 'currentRent', v_current, 'asOfDate', v_as_of);
end;
$$;
revoke all on function public.property_rent_history(uuid, integer) from public, anon, authenticated;
grant execute on function public.property_rent_history(uuid, integer) to authenticated;

create or replace function public.record_property_rent(
  p_property_id uuid, p_request_id uuid, p_amount text, p_currency text, p_effective_from date
)
returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  v_rent public.rents%rowtype;
  v_snapshot jsonb;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'admin' then
    raise insufficient_privilege using message = 'Rent recording denied.';
  end if;
  if p_request_id is null or p_property_id is null or p_amount is null
    or p_amount !~ '^[0-9]{1,30}([.][0-9]{1,2})?$'
    or p_currency is null or p_currency not in ('RON', 'EUR')
    or p_effective_from is null or p_effective_from < date '0001-01-01'
    or p_effective_from > date '9999-12-31' then
    raise invalid_parameter_value using message = 'Invalid rent values.';
  end if;

  -- Keep the parent alive until this transaction ends; the existing FK preserves history.
  perform 1 from public.properties p where p.id = p_property_id for key share;
  if not found then
    raise no_data_found using message = 'Property not found.';
  end if;

  insert into public.rents (id, property_id, amount, currency, effective_from)
  values (p_request_id, p_property_id, p_amount::numeric, p_currency, p_effective_from)
  on conflict (id) do nothing returning * into v_rent;
  if found then
    -- Existing numeric typmods/triggers must not silently round or redirect a value.
    if v_rent.amount is distinct from p_amount::numeric then
      raise numeric_value_out_of_range using message = 'The stored amount would lose precision.';
    end if;
    if v_rent.id is distinct from p_request_id or v_rent.property_id is distinct from p_property_id
      or v_rent.currency is distinct from p_currency or v_rent.effective_from is distinct from p_effective_from then
      raise invalid_parameter_value using message = 'The database changed the requested rent values.';
    end if;
  else
    -- A separate statement also sees a concurrent insertion after ON CONFLICT waited.
    select * into v_rent from public.rents where id = p_request_id;
    if not found or v_rent.property_id <> p_property_id or v_rent.amount <> p_amount::numeric
      or v_rent.currency <> p_currency or v_rent.effective_from <> p_effective_from then
      raise unique_violation using message = 'Rent request conflicts with an existing record.';
    end if;
  end if;

  v_snapshot := public.property_rent_history(p_property_id, 0);
  return jsonb_build_object('rent', jsonb_build_object(
    'id', v_rent.id, 'property_id', v_rent.property_id, 'amount', v_rent.amount::text,
    'currency', v_rent.currency, 'effective_from', v_rent.effective_from, 'created_at', v_rent.created_at
  ), 'currentRent', v_snapshot -> 'currentRent', 'asOfDate', v_snapshot -> 'asOfDate');
end;
$$;
revoke all on function public.record_property_rent(uuid, uuid, text, text, date)
  from public, anon, authenticated;
grant execute on function public.record_property_rent(uuid, uuid, text, text, date) to authenticated;

notify pgrst, 'reload schema';
commit;
select true as t9_access_configured;
