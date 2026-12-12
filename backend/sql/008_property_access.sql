-- T8: run in Supabase SQL Editor as the project database owner.
-- Adds access policies and a private permission helper. No table columns,
-- foreign keys, or application records are changed.
begin;

create schema if not exists property_manager_private;
revoke all on schema property_manager_private from public, anon;
grant usage on schema property_manager_private to authenticated;

-- Read current account metadata instead of stale claims in an existing JWT.
-- The caller cannot choose another user's ID or read the auth.users table.
create or replace function property_manager_private.t8_current_role()
returns text
language sql stable security definer
set search_path = ''
as $$
  select u.raw_app_meta_data ->> 'role'
  from auth.users as u
  where u.id = (select auth.uid())
    and coalesce(u.raw_app_meta_data ->> 'account_disabled', 'false') <> 'true'
    and coalesce(u.raw_app_meta_data ->> 'must_change_password', 'false') <> 'true'
    and (u.banned_until is null or u.banned_until <= now());
$$;

revoke all on function property_manager_private.t8_current_role() from public, anon;
grant execute on function property_manager_private.t8_current_role() to authenticated;

-- TRUNCATE bypasses row policies and is never needed by application users.
revoke truncate on public.properties, public.inspections, public.repairs, public.rents
  from public, anon, authenticated;
grant select, insert, update, delete on public.properties to authenticated;
grant select on public.inspections, public.repairs, public.rents to authenticated;

drop policy if exists t8_properties_read on public.properties;
create policy t8_properties_read on public.properties for select to authenticated
  using ((select property_manager_private.t8_current_role()) in ('admin', 'inspector'));

drop policy if exists t8_properties_create on public.properties;
create policy t8_properties_create on public.properties for insert to authenticated
  with check ((select property_manager_private.t8_current_role()) = 'admin');

drop policy if exists t8_properties_update on public.properties;
create policy t8_properties_update on public.properties for update to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin')
  with check ((select property_manager_private.t8_current_role()) = 'admin');

drop policy if exists t8_properties_delete on public.properties;
create policy t8_properties_delete on public.properties for delete to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin');

-- Administrators must see all related records to check for existing history.
-- Inspection/repair/rent write policies belong to their respective tasks.
drop policy if exists t8_inspections_admin_read on public.inspections;
create policy t8_inspections_admin_read on public.inspections for select to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin');

drop policy if exists t8_repairs_admin_read on public.repairs;
create policy t8_repairs_admin_read on public.repairs for select to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin');

drop policy if exists t8_rents_admin_read on public.rents;
create policy t8_rents_admin_read on public.rents for select to authenticated
  using ((select property_manager_private.t8_current_role()) = 'admin');

commit;

select true as t8_access_configured;
