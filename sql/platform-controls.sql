-- Enforce platform switches at the database boundary as well as in Flask.
begin;
create or replace function private.platform_available() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select data->>'maintenanceMode' from public.system_config where id='global_settings'),'false') <> 'true'
 or private.current_role()='admin'
$$;
revoke all on function private.platform_available() from public;
grant execute on function private.platform_available() to authenticated;
create or replace function private.guard_registration() returns trigger
language plpgsql security definer set search_path='' as $$
declare config jsonb;
begin
 select data into config from public.system_config where id='global_settings';
 -- Service-role provisioning is trusted; user-editable metadata cannot bypass this guard.
 if coalesce(auth.jwt()->>'role','') <> 'service_role' and
   (config->>'acceptNewRegistrations'='false' or config->>'maintenanceMode'='true') then
   raise exception 'New registrations are temporarily unavailable';
 end if;
 return new;
end $$;
revoke all on function private.guard_registration() from public;
drop trigger if exists platform_registration_guard on auth.users;
create trigger platform_registration_guard before insert on auth.users for each row execute function private.guard_registration();
do $$ declare t text; begin
 foreach t in array array['scam_reports','user_notifications','staff_notifications'] loop
  execute format('drop policy if exists platform_maintenance on public.%I',t);
  execute format('create policy platform_maintenance on public.%I as restrictive for all to authenticated using(private.platform_available()) with check(private.platform_available())',t);
 end loop;
end $$;
create or replace function private.validate_platform_config() returns trigger
language plpgsql set search_path='' as $$
declare k text;
begin
 if new.id='global_settings' then
  foreach k in array array['maintenanceMode','acceptNewRegistrations'] loop
   if new.data ? k and jsonb_typeof(new.data->k)<>'boolean' then raise exception 'Invalid platform switch'; end if;
  end loop;
  if new.data ? 'aiConfidenceThreshold' then
   if jsonb_typeof(new.data->'aiConfidenceThreshold')<>'number' then raise exception 'Invalid AI threshold'; end if;
   if (new.data->>'aiConfidenceThreshold')::numeric not between 0 and 100 then raise exception 'Invalid AI threshold'; end if;
  end if;
 end if;
 return new;
end $$;
revoke all on function private.validate_platform_config() from public;
drop trigger if exists validate_platform_config on public.system_config;
create trigger validate_platform_config before insert or update on public.system_config for each row execute function private.validate_platform_config();
create or replace function private.guard_platform_writes() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not coalesce(private.platform_available(),false) then
  raise exception 'Platform maintenance in progress';
 end if;
 return new;
end $$;
revoke all on function private.guard_platform_writes() from public;
drop trigger if exists platform_report_writes on public.scam_reports;
create trigger platform_report_writes before insert or update on public.scam_reports for each row execute function private.guard_platform_writes();
commit;
