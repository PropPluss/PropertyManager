-- Run after 021_repairs_with_inspections.sql.
begin;

create or replace function public.delete_property_with_history(p_property_id uuid, p_version text)
returns uuid language plpgsql volatile security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_version public.properties.updated_at%type;
  v_expected public.properties.updated_at%type;
  v_deleted uuid;
begin
  if (select property_manager_private.t8_current_role()) is distinct from 'admin' then raise insufficient_privilege; end if;
  if p_property_id is null or p_version is null then raise invalid_parameter_value; end if;
  v_expected := p_version;

  -- Referencing inserts must take a key-share lock on the property.
  select updated_at into v_version from public.properties where id = p_property_id for update;
  if not found then raise no_data_found; end if;
  if v_version is distinct from v_expected then raise serialization_failure using message = 'Property was modified.'; end if;

  delete from public.repairs where property_id = p_property_id;
  delete from public.inspections where property_id = p_property_id;
  delete from public.rents where property_id = p_property_id;
  delete from public.properties where id = p_property_id returning id into strict v_deleted;
  return v_deleted;
end;
$$;

revoke all on function public.delete_property_with_history(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_property_with_history(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
