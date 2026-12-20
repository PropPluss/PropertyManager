-- T16. Extend the map projection after 021_repairs_with_inspections.sql.
begin;

create index if not exists inspections_property_latest_idx
  on public.inspections (property_id, inspection_date desc, created_at desc nulls last, id desc);

-- Inspectors can read the same latest-inspection summary as in the portfolio.
-- The role check gates the definer query, which returns only map fields.
create or replace function public.property_map_filter_locations(p_after uuid)
returns table (id uuid, county_code varchar, uat_code varchar, latitude double precision, longitude double precision,
  needs_repairs boolean, property_type varchar, technical_condition text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(property_manager_private.t8_current_role(), '') not in ('admin', 'inspector') then
    raise insufficient_privilege;
  end if;

  return query
    with locations as materialized (
      select * from public.property_map_locations(p_after)
    )
    select l.id, l.county_code, l.uat_code, l.latitude, l.longitude, l.needs_repairs, p.property_type,
      case when i.id is null then 'uninspected'
        when i.technical_condition in ('good', 'fair', 'poor') then i.technical_condition::text
        else 'unknown' end
    from locations l join public.properties p on p.id = l.id
    left join lateral (
      select entry.id, entry.technical_condition
      from public.inspections entry
      where entry.property_id = l.id and entry.inspection_date <= (current_timestamp at time zone 'Europe/Bucharest')::date
      order by entry.inspection_date desc, entry.created_at desc nulls last, entry.id desc
      limit 1
    ) i on true
    order by l.id;
end;
$$;
revoke all on function public.property_map_filter_locations(uuid) from public, anon, authenticated;
grant execute on function public.property_map_filter_locations(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
