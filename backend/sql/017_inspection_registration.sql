-- T17: run in Supabase SQL Editor as the database owner after 008_property_access.sql.
begin;

alter table public.inspections enable row level security;
grant insert, select on public.inspections to authenticated;

drop policy if exists t17_inspections_create on public.inspections;
create policy t17_inspections_create on public.inspections for insert to authenticated
  with check (
    (select property_manager_private.t8_current_role()) = 'inspector'
    and inspector_id = (select auth.uid())
  );

-- PostgREST needs SELECT access for INSERT RETURNING and for retries.
drop policy if exists t17_inspections_owner_read on public.inspections;
create policy t17_inspections_owner_read on public.inspections for select to authenticated
  using (
    (select property_manager_private.t8_current_role()) = 'inspector'
    and inspector_id = (select auth.uid())
  );

commit;
