-- T18 and T19. Run after 008_property_access.sql and 017_inspection_registration.sql.
begin;

revoke update on public.inspections from public, anon, authenticated;
grant update (technical_condition, observations, updated_at) on public.inspections to authenticated;

drop policy if exists t18_inspections_owner_update on public.inspections;
create policy t18_inspections_owner_update on public.inspections for update to authenticated
  using ((select property_manager_private.t8_current_role()) = 'inspector' and inspector_id = (select auth.uid()))
  with check ((select property_manager_private.t8_current_role()) = 'inspector' and inspector_id = (select auth.uid()));

create or replace function public.property_inspection_history(p_property_id uuid, p_offset integer)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select (
    select coalesce(jsonb_agg(to_jsonb(entry) order by entry.inspection_date desc nulls last,
      entry.created_at desc nulls last, entry.id desc), '[]'::jsonb)
    from (
      select i.id, i.inspector_id, i.inspection_date, i.technical_condition, i.observations, i.created_at, i.updated_at,
        nullif(btrim(u.raw_user_meta_data ->> 'display_name'), '') as inspector_name
      from public.inspections as i
      left join auth.users as u on u.id = i.inspector_id
      where i.property_id = p.id
      order by i.inspection_date desc nulls last, i.created_at desc nulls last, i.id desc
      limit 21 offset greatest(p_offset, 0)
    ) as entry
  )
  from public.properties as p
  where p.id = p_property_id
    and (select property_manager_private.t8_current_role()) in ('admin', 'inspector');
$$;

revoke all on function public.property_inspection_history(uuid, integer) from public, anon, authenticated;
grant execute on function public.property_inspection_history(uuid, integer) to authenticated;

commit;
