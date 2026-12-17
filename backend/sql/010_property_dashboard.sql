-- T10. Run as the database owner after 008/009 and the existing inspection setup.
-- Adds read-only functions; does not change table structures or application records.
begin;

do $$
begin
  if to_regprocedure('property_manager_private.current_rent_rows(date,uuid)') is null then
    raise exception 'Run 009_rent_management.sql before this script.';
  end if;
end;
$$;

create or replace function property_manager_private.canonical_admin_code(p_code text)
returns text language sql immutable set search_path = ''
as $$
  select case when btrim(p_code) ~ '^[0-9]+$'
    then coalesce(nullif(ltrim(btrim(p_code), '0'), ''), '0')
    else btrim(p_code) end;
$$;
revoke all on function property_manager_private.canonical_admin_code(text) from public, anon, authenticated;

create or replace function public.property_portfolio(p_page integer default 1, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_role text := (select property_manager_private.t8_current_role());
  v_date date := (current_timestamp at time zone 'Europe/Bucharest')::date;
  v_q text;
  v_county text;
  v_uat text;
  v_type text;
  v_sort text;
  v_result jsonb;
begin
  if v_role is null or v_role not in ('admin', 'inspector') then
    raise insufficient_privilege using message = 'Portfolio access denied.';
  end if;
  if p_page is null or p_page < 1 or p_page > 999999
    or p_filters is null or jsonb_typeof(p_filters) <> 'object' then
    raise invalid_parameter_value using message = 'Invalid portfolio parameters.';
  end if;
  if exists (select 1 from jsonb_each(p_filters) f
    where f.key not in ('q','county_code','uat_code','property_type','sort') or jsonb_typeof(f.value) <> 'string') then
    raise invalid_parameter_value using message = 'Invalid portfolio filters.';
  end if;

  v_q := btrim(coalesce(p_filters ->> 'q', ''));
  v_county := property_manager_private.canonical_admin_code(coalesce(p_filters ->> 'county_code', ''));
  v_uat := property_manager_private.canonical_admin_code(coalesce(p_filters ->> 'uat_code', ''));
  v_type := btrim(coalesce(p_filters ->> 'property_type', ''));
  v_sort := coalesce(nullif(btrim(p_filters ->> 'sort'), ''), 'created_desc');
  if length(v_q) > 200 or length(v_county) > 64 or length(v_uat) > 64 or length(v_type) > 256
    or v_sort not in ('created_desc','name_asc') or (v_uat <> '' and v_county = '') then
    raise invalid_parameter_value using message = 'Invalid portfolio filter values.';
  end if;

  with base as materialized (
    select p.*, property_manager_private.canonical_admin_code(p.county_code) as county_key,
      property_manager_private.canonical_admin_code(p.uat_code) as uat_key
    from public.properties p
  ), filtered as materialized (
    select * from base p where
      (v_q = '' or strpos(lower(p.name || ' ' || p.address), lower(v_q)) > 0)
      and (v_county = '' or p.county_key = v_county)
      and (v_uat = '' or p.uat_key = v_uat)
      and (v_type = '' or p.property_type = v_type)
  ), latest_inspections as (
    select distinct on (i.property_id) i.id, i.property_id, i.inspection_date, i.technical_condition
    from public.inspections i join filtered p on p.id = i.property_id
    where i.inspection_date <= v_date
    order by i.property_id, i.inspection_date desc, i.created_at desc nulls last, i.id desc
  ), current_rents as materialized (
    select r.* from property_manager_private.current_rent_rows(v_date) r
    join filtered p on p.id = r.property_id where v_role = 'admin'
  ), enriched as materialized (
    select p.*, case when i.id is null then 'uninspected'
      when i.technical_condition in ('good','fair','poor') then i.technical_condition else 'unknown' end as condition,
      i.inspection_date as last_inspection_date,
      r.id as rent_id, r.amount as rent_amount, r.currency as rent_currency,
      r.effective_from as rent_date, r.created_at as rent_created
    from filtered p left join latest_inspections i on i.property_id = p.id
      left join current_rents r on r.property_id = p.id
  ), stats as (
    select count(*)::integer as total, sum(surface_area)::text as surface,
      count(surface_area)::integer as known_surface, count(rent_id)::integer as known_rents,
      jsonb_build_object(
        'good', count(*) filter (where condition = 'good'),
        'fair', count(*) filter (where condition = 'fair'),
        'poor', count(*) filter (where condition = 'poor'),
        'uninspected', count(*) filter (where condition = 'uninspected'),
        'unknown', count(*) filter (where condition = 'unknown')
      ) as conditions
    from enriched
  ), paging as (
    select least(p_page, greatest(1, (s.total + 19) / 20)) as page from stats s
  ), page_rows as (
    select * from enriched p order by
      case when v_sort = 'name_asc' then lower(p.name) end asc,
      case when v_sort = 'created_desc' then p.created_at end desc, p.id asc
    limit 20 offset (select (page - 1) * 20 from paging)
  )
  select jsonb_build_object(
    'properties', (select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', p.id, 'name', p.name, 'address', p.address, 'county_code', p.county_code,
        'uat_code', p.uat_code, 'latitude', p.latitude, 'longitude', p.longitude,
        'property_type', p.property_type, 'surface_area', p.surface_area::text,
        'construction_year', p.construction_year, 'purchase_date', p.purchase_date,
        'purchase_price', p.purchase_price::text, 'description', p.description,
        'created_at', p.created_at, 'updated_at', p.updated_at,
        'technicalCondition', p.condition, 'lastInspectionDate', p.last_inspection_date
      ) || case when v_role = 'admin' then jsonb_build_object('currentRent',
        case when p.rent_id is null then null else jsonb_build_object(
          'id', p.rent_id, 'property_id', p.id, 'amount', p.rent_amount::text,
          'currency', p.rent_currency, 'effective_from', p.rent_date, 'created_at', p.rent_created
        ) end) else '{}'::jsonb end
      order by case when v_sort = 'name_asc' then lower(p.name) end asc,
        case when v_sort = 'created_desc' then p.created_at end desc, p.id asc
    ), '[]'::jsonb) from page_rows p),
    'page', pg.page, 'hasMore', pg.page * 20 < s.total, 'total', s.total,
    'asOfDate', v_date, 'portfolioAvailable', true,
    'appliedFilters', jsonb_build_object('q',v_q,'county_code',v_county,'uat_code',v_uat,'property_type',v_type,'sort',v_sort),
    'summary', jsonb_build_object(
      'propertyCount', s.total, 'surfaceArea', s.surface,
      'propertiesWithSurface', s.known_surface, 'propertiesWithoutSurface', s.total - s.known_surface,
      'technicalConditionCounts', s.conditions, 'repairs', jsonb_build_object('available',false),
      'byCounty', (select coalesce(jsonb_agg(to_jsonb(g) order by g.code),'[]'::jsonb)
        from (select county_key as code, count(*)::integer as "propertyCount" from enriched group by county_key) g),
      'byUat', (select coalesce(jsonb_agg(to_jsonb(g) order by g."countyCode",g.code),'[]'::jsonb)
        from (select county_key as "countyCode", uat_key as code, count(*)::integer as "propertyCount"
          from enriched group by county_key,uat_key) g),
      'byType', (select coalesce(jsonb_agg(to_jsonb(g) order by g.type),'[]'::jsonb)
        from (select property_type as type, count(*)::integer as "propertyCount" from enriched group by property_type) g)
    ) || case when v_role = 'admin' then jsonb_build_object(
      'propertiesWithCurrentRent', s.known_rents, 'propertiesWithoutCurrentRent', s.total - s.known_rents,
      'currentRentTotals', (select coalesce(jsonb_agg(to_jsonb(g) order by g.currency),'[]'::jsonb)
        from (select rent_currency as currency, sum(rent_amount)::text as amount, count(*)::integer as "propertyCount"
          from enriched where rent_id is not null group by rent_currency) g)
    ) else '{}'::jsonb end,
    'filterOptions', jsonb_build_object(
      'propertyTypes', (select coalesce(jsonb_agg(g.property_type order by g.property_type),'[]'::jsonb)
        from (select distinct property_type from base) g),
      'countyCodes', (select coalesce(jsonb_agg(g.county_key order by g.county_key),'[]'::jsonb)
        from (select distinct county_key from base) g),
      'uatCodes', (select coalesce(jsonb_agg(to_jsonb(g) order by g."countyCode",g.code),'[]'::jsonb)
        from (select distinct county_key as "countyCode",uat_key as code from base) g)
    )
  ) into v_result from stats s cross join paging pg;
  return v_result;
end;
$$;
revoke all on function public.property_portfolio(integer,jsonb) from public, anon, authenticated;
grant execute on function public.property_portfolio(integer,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
select true as t10_dashboard_configured;
