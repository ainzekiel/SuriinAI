begin;
-- Session removal is authoritative even when Auth does not store audit payloads.
-- One event per affected account per DELETE, including global sign-out.
create or replace function private.section4_session_end() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
 for actor in select distinct user_id from ended_sessions where user_id is not null loop
  insert into public.audit_logs(id,actor_id,action,target_type,target_id,details,outcome)
  values(gen_random_uuid()::text,actor,'LOGOUT','auth',actor::text,
   to_jsonb('Session ended (sign-out, revocation or cleanup)'::text),'success');
 end loop;
 return null;
end $$;
revoke all on function private.section4_session_end() from public,anon,authenticated;
drop trigger if exists section4_logout on auth.audit_log_entries;
drop trigger if exists section4_logout on auth.sessions;
create trigger section4_logout after delete on auth.sessions
 referencing old table as ended_sessions for each statement
 execute function private.section4_session_end();
commit;
