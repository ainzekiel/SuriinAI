-- Section 4. Run after the base schema and case review migrations.
begin;
-- Preserve attribution when an account is removed or has no profile yet.
alter table public.audit_logs drop constraint if exists audit_logs_actor_id_fkey;
alter table public.audit_logs add column if not exists outcome text;
alter table public.audit_logs enable row level security;
drop policy if exists audit_insert on public.audit_logs;
revoke all on public.audit_logs from public,anon,authenticated,service_role;
grant select on public.audit_logs to authenticated;
grant select,insert on public.audit_logs to service_role;
drop policy if exists audit_admin_only on public.audit_logs;
create policy audit_admin_only on public.audit_logs as restrictive for select to authenticated
 using (private.current_role()='admin');
create index if not exists audit_chronology on public.audit_logs(timestamp desc,id desc);

-- Keep free-text case explanations in the restricted workflow, outside audit payloads.
create table if not exists private.case_explanations(event_id text primary key, explanation text not null);
revoke all on private.case_explanations from public,anon,authenticated;
create or replace function private.audit_defaults() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 new.outcome:=coalesce(new.outcome,'success');
 if new.outcome not in ('success','failed','denied','pending','partial') then raise exception 'Invalid audit outcome'; end if;
 new.timestamp:=clock_timestamp();
 if new.actor_id is not null and new.action <> 'ACCOUNT_DELETED' then
   select u.role,a.email into new.actor_role,new.actor_email from auth.users a
   left join public.users u on u.id=a.id where a.id=new.actor_id;
   new.actor_role:=coalesce(new.actor_role,'user');
 end if;
 -- Decision snapshots may include evidence. Preserve only workflow linkage.
 if new.action like 'CASE_%' or new.action='RELEASE_ASSIGNMENT' then
   if new.data#>>'{metadata,reason}' is not null then
    insert into private.case_explanations values(new.id,new.data#>>'{metadata,reason}');
   end if;
   new.data:=jsonb_build_object('metadata',jsonb_strip_nulls(jsonb_build_object(
    'request_id',new.data#>>'{metadata,request_id}',
    'previous_owner',new.data#>>'{metadata,previous_owner}',
    'previous_status',new.data#>>'{metadata,previous_status}',
    'status',new.data#>>'{metadata,status}',
    'prior_decision',case when new.data#>>'{metadata,prior_decision,expert_verdict}' in ('Verified Safe','Confirmed Threat')
     then jsonb_build_object('expert_verdict',new.data#>>'{metadata,prior_decision,expert_verdict}') end)));
   new.details:=to_jsonb(replace(lower(new.action),'_',' '));
 end if;
 return new;
end $$;
drop trigger if exists zz_audit_defaults on public.audit_logs;
create trigger zz_audit_defaults before insert on public.audit_logs for each row execute function private.audit_defaults();

-- Legacy installations have different OUT columns. Rebuild both signatures
-- atomically, wrapper first, without cascading to unrelated dependencies.
drop function if exists public.my_case_requests();
drop function if exists private.my_case_requests();
create function private.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security definer set search_path='' as $$
 select req.target_id, case req.action when 'CASE_REQUEST' then 'Reopening' else 'Release' end,
        req.timestamp, case when decision_event.action is null then 'Pending'
          when decision_event.action in ('CASE_DECLINE','CASE_RELEASE_DECLINE') then 'Rejected' else 'Approved' end,
        coalesce((select explanation from private.case_explanations where event_id=req.id),req.data->'metadata'->>'reason'), coalesce((select explanation from private.case_explanations where event_id=decision_event.id),decision_event.data->'metadata'->>'reason')
 from public.audit_logs req
 left join public.audit_logs decision_event on decision_event.target_id=req.target_id
   and decision_event.data->'metadata'->>'request_id'=req.id
   and decision_event.action in ('CASE_REOPEN','CASE_DECLINE','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE')
 where private.current_role()='expert' and req.actor_id=auth.uid()
   and req.action in ('CASE_REQUEST','CASE_RELEASE_REQUEST')
 order by req.timestamp desc, req.id;
$$;

create function public.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security invoker set search_path='' as $$ select * from private.my_case_requests(); $$;
revoke all on function private.my_case_requests(),public.my_case_requests() from public,anon;
grant execute on function private.my_case_requests(),public.my_case_requests() to authenticated;

create or replace function private.record_activity(actor uuid, event text, module text, target text, result text default 'success')
returns void language plpgsql security definer set search_path='' as $$
declare eid text:=gen_random_uuid()::text;
begin
 insert into public.audit_logs(id,actor_id,actor_role,action,target_type,target_id,details,outcome)
 values(eid,actor,case when actor is null then 'system' else 'user' end,event,module,target,
 to_jsonb(initcap(replace(lower(event),'_',' ')) || ' (' || module || ')'),result);
 if event in ('ROLE_CHANGE','REACTIVATE_USER','SUSPEND_USER','PASSWORD_CHANGED','PASSWORD_RESET')
 and exists(select 1 from public.users where id::text=target) then
  insert into public.user_notifications(id,user_id,type,message,created_at,data)
  values(eid,target::uuid,'account_activity',case event
   when 'ROLE_CHANGE' then 'Your account role has changed.'
   when 'REACTIVATE_USER' then 'Your account was reactivated.'
   when 'SUSPEND_USER' then 'Your account was suspended.'
   else 'Your password was changed. Contact support if this was unexpected.' end,
   now(),jsonb_build_object('auditId',eid));
 end if;
end $$;

-- Only trusted workflows create inbox entries. Preserve recipients' read flags.
revoke insert on public.staff_notifications,public.user_notifications from anon,authenticated;
create or replace function private.activity_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 event text;
 target text;
 module text:=tg_table_name;
begin
 -- Only the service credential may forward a Flask-verified user.
 if current_setting('role',true)='service_role' then
  actor:=(nullif(current_setting('request.headers',true),'')::jsonb->>'x-suriin-actor')::uuid;
 end if;
 if tg_op='DELETE' then target:=old.id::text; else target:=new.id::text; end if;
 if tg_op='UPDATE' and old is not distinct from new then return null; end if;
 if module='system_logs' then
  if tg_op='INSERT' and new.data->>'type'='intelligence_scrape' then
   perform private.record_activity((new.data->>'actor_id')::uuid,'INTELLIGENCE_COLLECTION','intelligence',target,
    case new.data->>'status' when 'completed' then 'success' when 'partial' then 'partial' else 'failed' end);
  end if;
  return null;
 elsif module='users' then
  if tg_op='INSERT' then
   event:='ACCOUNT_CREATED';
   actor:=coalesce(actor,new.id);
  elsif tg_op='DELETE' then
   insert into public.audit_logs(id,actor_id,actor_role,action,target_type,target_id,details)
   values(gen_random_uuid()::text,coalesce(actor,old.id),coalesce((select role from public.users where id=actor),old.role),
     'ACCOUNT_DELETED','users',target,'"Account deleted"'::jsonb);
   return null;
  elsif new.role is distinct from old.role then
   event:='ROLE_CHANGE';
   if new.role in ('expert','admin') and current_setting('role',true)='service_role'
      and nullif(current_setting('request.headers',true),'')::jsonb->>'x-suriin-activation'='true' then
    event:=upper(new.role)||'_ACCOUNT_ACTIVATED';
   end if;
  elsif coalesce(new.data->>'suspended','false')<>coalesce(old.data->>'suspended','false') then
   event:=case when new.data->>'suspended'='true' then 'SUSPEND_USER' else 'REACTIVATE_USER' end;
  elsif new.name is distinct from old.name or new.email is distinct from old.email or
   (new.data - array['updatedAt','lastLogin','lastLoginAt','lastSeen']) is distinct from
   (old.data - array['updatedAt','lastLogin','lastLoginAt','lastSeen']) then event:='PROFILE_UPDATED';
  else return null; end if;
 elsif module='scam_reports' then
  module:='report';
  if tg_op='INSERT' then event:='REPORT_SUBMITTED';
  elsif tg_op='DELETE' then event:='REPORT_DELETED';
  elsif new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to
    and new.data->>'review_revision' is not distinct from old.data->>'review_revision' then
   if new.user_id is not null and coalesce(new.data->>'is_demo','false')<>'true' then
    insert into public.user_notifications(id,user_id,type,message,created_at,data)
    values(gen_random_uuid()::text,new.user_id,'status_update',
     'Your report has been assigned to a security analyst.',now(),jsonb_build_object('reportId',new.id));
   end if;
   if auth.uid() is not null then return null; end if;
   event:='CASE_ASSIGNMENT_CHANGED';
  elsif new.data->>'review_revision' is distinct from old.data->>'review_revision'
     or new.assigned_to is distinct from old.assigned_to or new.status is distinct from old.status then
   -- case_history and case_review_action already own authenticated transitions.
   if auth.uid() is not null then return null; end if;
   event:=case when new.assigned_to is distinct from old.assigned_to then 'CASE_ASSIGNMENT_CHANGED' else 'CASE_STATUS_CHANGED' end;
  elsif new.data->'expert_verdict' is distinct from old.data->'expert_verdict' or
    new.data->'expert_notes' is distinct from old.data->'expert_notes' then event:='REVIEW_REPORT';
  else event:='REPORT_UPDATED'; end if;
 else
  event:=upper(module)||'_'||tg_op;
 end if;
 perform private.record_activity(actor,event,module,target);
 return null;
end $$;
do $$ declare t text; begin
 foreach t in array array['users','scam_reports','blacklist','whitelist','system_config','system_logs'] loop
  execute format('drop trigger if exists section4_change on public.%I',t);
  execute format('create trigger section4_change after insert or update or delete on public.%I for each row execute function private.activity_change()',t);
 end loop;
end $$;

-- Supabase Auth owns these rows. No browser-provided metadata or credentials are copied.
create or replace function private.auth_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid; event text;
begin
 if tg_table_name='sessions' then
  perform private.record_activity(new.user_id,'LOGIN','auth',new.user_id::text);
  return null;
 end if;
 actor:=new.id;
 if tg_op='INSERT' then
  perform private.record_activity(actor,'REGISTRATION','auth',actor::text,
    case when new.email_confirmed_at is null then 'pending' else 'success' end);
 end if;
 if new.email_confirmed_at is not null and (tg_op='INSERT' or old.email_confirmed_at is null) then
  perform private.record_activity(actor,'EMAIL_VERIFIED','auth',actor::text);
 end if;
 if tg_op='UPDATE' then
  if new.recovery_sent_at is distinct from old.recovery_sent_at and new.recovery_sent_at is not null then
   perform private.record_activity(actor,'PASSWORD_RESET_REQUESTED','auth',actor::text,'pending');
  end if;
  if new.encrypted_password is distinct from old.encrypted_password then
   event:=case when old.recovery_sent_at is not null and old.recovery_sent_at>coalesce(old.last_sign_in_at,'-infinity')
     then 'PASSWORD_RESET' else 'PASSWORD_CHANGED' end;
   perform private.record_activity(actor,event,'auth',actor::text);
  end if;
 end if;
 return null;
end $$;
drop trigger if exists zz_section4_auth on auth.users;
create trigger zz_section4_auth after insert or update on auth.users for each row execute function private.auth_activity();
drop trigger if exists section4_session on auth.sessions;
create trigger section4_session after insert on auth.sessions for each row execute function private.auth_activity();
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
revoke all on function private.auth_activity(),private.activity_change(),private.audit_defaults(),private.record_activity(uuid,text,text,text,text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
