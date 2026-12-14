-- SuriinAI: run once in a fresh Supabase project SQL Editor.
-- Original document fields are retained in data; UUID columns are mapped references.
begin;
create table public.users (
 id uuid primary key references auth.users(id) on delete cascade,
 firebase_uid text unique, firestore_id text unique, email text, name text,
 role text not null default 'user' check (role in ('user','expert','admin')),
 data jsonb not null default '{}'::jsonb
);
create table public.firebase_uid_map (
 firebase_uid text primary key, supabase_uid uuid not null unique references auth.users(id) on delete cascade
);
create table public.firestore_documents (
 path text primary key, collection_path text not null, firestore_id text not null,
 data jsonb not null
);
create table public.scam_reports (
 id text primary key, user_id uuid references public.users(id),
 assigned_to uuid references public.users(id), url text,
 risk_score double precision check (risk_score between 0 and 1),
 status text check (status in ('pending','reviewing','confirmed','dismissed','Pending','Under Investigation','Resolved','Dismissed')),
 created_at timestamptz, data jsonb not null default '{}'::jsonb
);
create table public.audit_logs (
 id text primary key, actor_id uuid references public.users(id),
 actor_email text, actor_role text, action text, target_id text, target_type text,
 timestamp timestamptz, details jsonb, data jsonb not null default '{}'::jsonb
);
create table public.settings (
 id text primary key, user_id uuid not null unique references public.users(id),
 data jsonb not null default '{}'::jsonb
);
create table public.user_notifications (
 id text primary key, user_id uuid not null references public.users(id),
 type text not null, message text not null, created_at timestamptz not null,
 is_read boolean not null default false, data jsonb not null default '{}'::jsonb
);
create table public.staff_notifications (
 id text primary key, target_role text not null check (target_role in ('admin','expert')),
 type text not null, message text not null, created_at timestamptz not null,
 is_read boolean not null default false, data jsonb not null default '{}'::jsonb
);
create table public.sec_whitelist (id text primary key, data jsonb not null default '{}'::jsonb);
create table public.blacklists (id text primary key, data jsonb not null default '{}'::jsonb);
create table public.sec_watchlist (id text primary key, data jsonb not null default '{}'::jsonb);
create table public.notifications (id text primary key, data jsonb not null default '{}'::jsonb);
create table public.system_config (id text primary key, data jsonb not null default '{}'::jsonb);
create table public.system_logs (id text primary key, data jsonb not null default '{}'::jsonb);

-- A locked-down helper avoids recursive users-table RLS and metadata role spoofing.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
create function private.current_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.users where id = (select auth.uid()) $$;
revoke all on function private.current_role() from public;
grant execute on function private.current_role() to authenticated;

-- Profile trigger always creates an ordinary user, ignoring user-controlled role metadata.
create function private.create_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$ begin
 insert into public.users(id,email,name) values
 (new.id,new.email,coalesce(new.raw_user_meta_data->>'displayName',new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'));
 return new;
end $$;
revoke all on function private.create_profile() from public;
create trigger create_suriin_profile after insert on auth.users
for each row execute function private.create_profile();

-- Prevent owners from promoting themselves, including via arbitrary profile updates.
create function private.guard_profile() returns trigger
language plpgsql set search_path = ''
as $$ begin
 if current_user in ('anon','authenticated') and private.current_role() is distinct from 'admin'
    and (new.role is distinct from old.role or new.id is distinct from old.id
         or new.firebase_uid is distinct from old.firebase_uid
         or new.firestore_id is distinct from old.firestore_id) then
   raise exception 'Only administrators can change roles or identity mappings';
 end if;
 return new;
end $$;
create trigger guard_profile before update on public.users
for each row execute function private.guard_profile();
alter table public.users enable row level security;
revoke all on public.users from anon, authenticated;
grant all on public.users to service_role;
alter table public.firebase_uid_map enable row level security;
revoke all on public.firebase_uid_map from anon, authenticated;
grant all on public.firebase_uid_map to service_role;
alter table public.firestore_documents enable row level security;
revoke all on public.firestore_documents from anon, authenticated;
grant all on public.firestore_documents to service_role;
alter table public.scam_reports enable row level security;
revoke all on public.scam_reports from anon, authenticated;
grant all on public.scam_reports to service_role;
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from anon, authenticated;
grant all on public.audit_logs to service_role;
alter table public.settings enable row level security;
revoke all on public.settings from anon, authenticated;
grant all on public.settings to service_role;
alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from anon, authenticated;
grant all on public.user_notifications to service_role;
alter table public.staff_notifications enable row level security;
revoke all on public.staff_notifications from anon, authenticated;
grant all on public.staff_notifications to service_role;
alter table public.sec_whitelist enable row level security;
revoke all on public.sec_whitelist from anon, authenticated;
grant all on public.sec_whitelist to service_role;
alter table public.blacklists enable row level security;
revoke all on public.blacklists from anon, authenticated;
grant all on public.blacklists to service_role;
alter table public.sec_watchlist enable row level security;
revoke all on public.sec_watchlist from anon, authenticated;
grant all on public.sec_watchlist to service_role;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant all on public.notifications to service_role;
alter table public.system_config enable row level security;
revoke all on public.system_config from anon, authenticated;
grant all on public.system_config to service_role;
alter table public.system_logs enable row level security;
revoke all on public.system_logs from anon, authenticated;
grant all on public.system_logs to service_role;

grant select,update on public.users to authenticated;
create policy users_read on public.users for select to authenticated
 using (id = (select auth.uid()) or private.current_role() in ('expert','admin'));
create policy users_update on public.users for update to authenticated
 using (id = (select auth.uid()) or private.current_role() = 'admin')
 with check (id = (select auth.uid()) or private.current_role() = 'admin');
-- Profile creation/deletion occurs through Auth; role assignment is admin/service only.
grant select,insert,update,delete on public.scam_reports to authenticated;
create policy reports_read on public.scam_reports for select to authenticated
 using (user_id = (select auth.uid()) or assigned_to = (select auth.uid()) or private.current_role() in ('expert','admin'));
create policy reports_insert on public.scam_reports for insert to authenticated
 with check (user_id = (select auth.uid()) and url is not null and risk_score is not null and status is not null and created_at is not null);
create policy reports_update on public.scam_reports for update to authenticated
 using (user_id = (select auth.uid()) or private.current_role() = 'expert' or assigned_to = (select auth.uid()))
 with check (user_id = (select auth.uid()) or private.current_role() = 'expert' or assigned_to = (select auth.uid()));
create policy reports_delete on public.scam_reports for delete to authenticated using (user_id = (select auth.uid()));
-- Keep ownership and assignments stable for clients. Trusted backend assigns experts.
create function private.guard_report() returns trigger language plpgsql set search_path = ''
as $$ begin
 if current_user in ('anon','authenticated') and
 (new.user_id is distinct from old.user_id or new.assigned_to is distinct from old.assigned_to) then
 raise exception 'Ownership and assignment changes require the trusted backend';
 end if;
 return new;
end $$;
create trigger guard_report before update on public.scam_reports for each row execute function private.guard_report();
grant select,insert,update,delete on public.settings to authenticated;
create policy settings_owner on public.settings for all to authenticated
 using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select,insert on public.audit_logs to authenticated;
create policy audit_read on public.audit_logs for select to authenticated using (private.current_role() = 'admin');
create policy audit_insert on public.audit_logs for insert to authenticated
 with check (actor_id = (select auth.uid()) and actor_role = private.current_role()
 and actor_email = (select auth.jwt()->>'email') and timestamp is not null
 and action is not null and target_id is not null and target_type is not null and details is not null);
grant select,insert on public.user_notifications to authenticated;
grant update(is_read) on public.user_notifications to authenticated;
create policy user_notifications_read on public.user_notifications for select to authenticated using (user_id = (select auth.uid()));
create policy user_notifications_insert on public.user_notifications for insert to authenticated with check (private.current_role() in ('expert','admin'));
create policy user_notifications_update on public.user_notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select,insert on public.staff_notifications to authenticated;
grant update(is_read) on public.staff_notifications to authenticated;
create policy staff_read on public.staff_notifications for select to authenticated using (target_role = private.current_role() or private.current_role() = 'admin');
create policy staff_insert on public.staff_notifications for insert to authenticated with check (private.current_role() = 'admin');
create policy staff_update on public.staff_notifications for update to authenticated using (target_role = private.current_role() or private.current_role() = 'admin') with check (target_role = private.current_role() or private.current_role() = 'admin');
grant select on public.sec_whitelist to anon, authenticated;
grant insert,update,delete on public.sec_whitelist to authenticated;
create policy public_read on public.sec_whitelist for select to anon, authenticated using (true);
create policy admin_insert on public.sec_whitelist for insert to authenticated with check (private.current_role() = 'admin');
create policy admin_update on public.sec_whitelist for update to authenticated using (private.current_role() = 'admin') with check (private.current_role() = 'admin');
create policy admin_delete on public.sec_whitelist for delete to authenticated using (private.current_role() = 'admin');
grant select on public.blacklists to anon, authenticated;
grant insert,update,delete on public.blacklists to authenticated;
create policy public_read on public.blacklists for select to anon, authenticated using (true);
create policy admin_insert on public.blacklists for insert to authenticated with check (private.current_role() = 'admin');
create policy admin_update on public.blacklists for update to authenticated using (private.current_role() = 'admin') with check (private.current_role() = 'admin');
create policy admin_delete on public.blacklists for delete to authenticated using (private.current_role() = 'admin');

grant select on public.notifications to authenticated;
create policy legacy_read on public.notifications for select to authenticated using (true);
grant select,insert,update,delete on public.system_config to authenticated;
create policy config_admin on public.system_config for all to authenticated using (private.current_role() = 'admin') with check (private.current_role() = 'admin');
grant select on public.sec_watchlist to authenticated;
create policy watchlist_admin on public.sec_watchlist for select to authenticated using (private.current_role() = 'admin');
-- system_logs, UID mappings and document archives have no client policies.
create index reports_owner_idx on public.scam_reports(user_id);
create index reports_assignee_idx on public.scam_reports(assigned_to);
create index notifications_owner_idx on public.user_notifications(user_id);
commit;


-- Apply after the original migration schema, or use the complete schema.sql.
-- Consolidation is transactional; source payloads are archived before table removal.
begin;
create table if not exists public.blacklist (id text primary key, data jsonb not null default '{}'::jsonb);
alter table public.blacklist add column if not exists domain text;
alter table public.blacklist add column if not exists company_name text;
alter table public.blacklist add column if not exists entity_name text;
alter table public.blacklist add column if not exists category text;
alter table public.blacklist add column if not exists source_url text;
alter table public.blacklist add column if not exists date_cached timestamptz;
alter table public.sec_whitelist add column if not exists domain text;
alter table public.sec_whitelist add column if not exists entity_name text;

do $$ declare t text; r record; payload jsonb; target_id text; begin
 foreach t in array array['blacklists','sec_blacklist','sec_watchlist'] loop
  if to_regclass('public.' || t) is not null then
   for r in execute format('select id::text as id, to_jsonb(x) as row from public.%I x', t) loop
    payload := coalesce(r.row->'data','{}'::jsonb) || (r.row - 'id' - 'data');
    insert into public.firestore_documents(path,collection_path,firestore_id,data)
      values ('sql-consolidation/'||t||'/'||r.id,t,r.id,payload) on conflict(path) do nothing;
    target_id := r.id;
    if exists(select 1 from public.blacklist where id = target_id and data is distinct from payload) then
      target_id := t || ':' || r.id;
    end if;
    insert into public.blacklist(id,data) values(target_id,payload || jsonb_build_object('source_table',t)) on conflict(id) do nothing;
   end loop;
   execute format('drop table public.%I', t);
  end if;
 end loop;
 -- Settings are stored in users.data; legacy notifications have no runtime consumers.
 foreach t in array array['settings','notifications'] loop
  if to_regclass('public.' || t) is not null then
   execute format('insert into public.firestore_documents(path,collection_path,firestore_id,data)
     select %L || id::text,%L,id::text,data from public.%I on conflict(path) do nothing', 'sql-consolidation/'||t||'/',t,t);
   execute format('drop table public.%I', t);
  end if;
 end loop;
end $$;

alter table public.blacklist enable row level security;
revoke all on public.blacklist from anon,authenticated;
grant all on public.blacklist to service_role;
grant select on public.blacklist to anon,authenticated;
grant insert,update,delete on public.blacklist to authenticated;
drop policy if exists blacklist_public_read on public.blacklist;
drop policy if exists blacklist_admin_write on public.blacklist;
create policy blacklist_public_read on public.blacklist for select to anon,authenticated using (true);
create policy blacklist_admin_write on public.blacklist for all to authenticated
 using (private.current_role()='admin') with check (private.current_role()='admin');

-- Migration JSON fields and typed SQL columns stay synchronized on atomic patches.
create or replace function private.sync_record() returns trigger
language plpgsql set search_path='' as $$
declare base jsonb; patch jsonb; begin
 base:=case when tg_op='UPDATE' then old.data else '{}'::jsonb end;
 select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into patch
 from jsonb_each(new.data) where base->key is distinct from value;
 if tg_table_name='users' then
  if patch ? 'displayName' then new.name:=patch->>'displayName'; end if;
  if patch ? 'role' then new.role:=patch->>'role'; new.data:=new.data-'role'; end if;
 elsif tg_table_name='scam_reports' then
  if patch ? 'user_id' and (tg_op='UPDATE' or new.user_id is null) then new.user_id:=nullif(patch->>'user_id','')::uuid; end if;
  if patch ? 'assigned_to' and (tg_op='UPDATE' or new.assigned_to is null) then new.assigned_to:=nullif(patch->>'assigned_to','')::uuid; end if;
  if patch ? 'url' then new.url:=patch->>'url'; end if;
  if patch ? 'risk_score' then new.risk_score:=(patch->>'risk_score')::float8; end if;
  if patch ? 'status' then new.status:=patch->>'status'; end if;
  if patch ? 'created_at' and jsonb_typeof(patch->'created_at')='string' then new.created_at:=(patch->>'created_at')::timestamptz; end if;
 elsif tg_table_name='blacklist' then
  new.domain:=nullif(lower(coalesce(new.data->>'domain',new.domain)),'');
  new.company_name:=coalesce(new.data->>'company_name',new.company_name);
  new.entity_name:=coalesce(new.data->>'entity_name',new.entity_name);
  new.category:=coalesce(new.data->>'category',new.category);
  new.source_url:=coalesce(new.data->>'source_url',new.source_url);
  if jsonb_typeof(new.data->'date_cached')='string' then new.date_cached:=(new.data->>'date_cached')::timestamptz;
  elsif new.data->'date_cached'->>'_type'='timestamp' then new.date_cached:=(new.data->'date_cached'->>'iso')::timestamptz; end if;
 elsif tg_table_name='sec_whitelist' then
  new.domain:=nullif(lower(coalesce(new.data->>'domain',new.data->>'official_domain',new.domain)),'');
  new.entity_name:=coalesce(new.data->>'entity_name',new.entity_name);
 elsif tg_table_name='audit_logs' then
  if patch ? 'actorId' and (tg_op='UPDATE' or new.actor_id is null) then new.actor_id:=(patch->>'actorId')::uuid; end if;
  if patch ? 'actorEmail' then new.actor_email:=patch->>'actorEmail'; end if;
  if patch ? 'actorRole' then new.actor_role:=patch->>'actorRole'; end if;
  if patch ? 'action' then new.action:=patch->>'action'; end if;
  if patch ? 'targetId' then new.target_id:=patch->>'targetId'; end if;
  if patch ? 'targetType' then new.target_type:=patch->>'targetType'; end if;
  if patch ? 'details' then new.details:=patch->'details'; end if;
  if jsonb_typeof(patch->'timestamp')='string' then new.timestamp:=(patch->>'timestamp')::timestamptz; end if;
 end if;
 return new;
end $$;

do $$ declare t text; begin
 foreach t in array array['users','scam_reports','blacklist','sec_whitelist','audit_logs'] loop
  execute format('drop trigger if exists a_sync_record on public.%I',t);
  execute format('create trigger a_sync_record before insert or update on public.%I for each row execute function private.sync_record()',t);
 end loop;
end $$;
-- Backfill indexed lookup fields; preserve original user UID JSON until explicitly patched.
update public.blacklist set data=data;
update public.sec_whitelist set data=data;
create index if not exists blacklist_domain_idx on public.blacklist(domain);
create index if not exists blacklist_company_idx on public.blacklist(company_name);
create index if not exists whitelist_domain_idx on public.sec_whitelist(domain);
create index if not exists whitelist_entity_page_idx on public.sec_whitelist(entity_name,id);
create index if not exists reports_created_page_idx on public.scam_reports(created_at desc,id desc);
create index if not exists reports_owner_page_idx on public.scam_reports(user_id,created_at desc,id desc);

create or replace function public.suriin_patch_record(p_table text,p_id text,p_patch jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare output jsonb; begin
 if p_table not in ('users','scam_reports','blacklist','sec_whitelist','audit_logs','system_config','system_logs') then raise exception 'Unsupported patch table'; end if;
 if jsonb_typeof(p_patch)<>'object' then raise exception 'Patch must be an object'; end if;
 execute format('update public.%I set data=data || $1 where id::text=$2 returning to_jsonb(%I)',p_table,p_table)
 into output using p_patch,p_id;
 if output is null then raise exception 'Record not found or access denied'; end if;
 return output;
end $$;
revoke all on function public.suriin_patch_record(text,text,jsonb) from public;
grant execute on function public.suriin_patch_record(text,text,jsonb) to authenticated,service_role;

-- Atomic compare-and-set: row locks prevent two experts claiming one report.
create or replace function public.claim_scam_report(p_report_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; caller uuid:=auth.uid(); begin
 if caller is null or private.current_role()<>'expert' then raise exception 'Expert access required'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Report not found'; end if;
 if r.assigned_to is not null and r.assigned_to<>caller then raise exception 'LOCKED'; end if;
 if r.status in ('Reviewed','Resolved','Dismissed','resolved','reviewed','dismissed') then raise exception 'Case already closed'; end if;
 update public.scam_reports set assigned_to=caller,status='Under Investigation',
 data=data || jsonb_build_object('assigned_to',caller,'assigned_email',auth.jwt()->>'email','status','Under Investigation','claimedAt',now())
 where id=p_report_id returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function public.claim_scam_report(text) from public;
grant execute on function public.claim_scam_report(text) to authenticated;

-- Runtime report statuses, including the UI's unassigned/reviewed states.
alter table public.scam_reports drop constraint if exists scam_reports_status_check;
alter table public.scam_reports add constraint scam_reports_status_check check
 (status in ('pending','reviewing','confirmed','dismissed','Pending','Under Investigation','Resolved','Dismissed','Unassigned','Reviewed','unassigned','resolved','reviewed','Under Review','Reviewing','Investigating'));

-- Old Firebase references in JSON must not overwrite mapped typed UUIDs on updates.
-- Auth deletion retains anonymized intelligence and clears expert references atomically.
alter table public.scam_reports drop constraint if exists scam_reports_user_id_fkey;
alter table public.scam_reports add constraint scam_reports_user_id_fkey foreign key(user_id) references public.users(id) on delete set null;
alter table public.scam_reports drop constraint if exists scam_reports_assigned_to_fkey;
alter table public.scam_reports add constraint scam_reports_assigned_to_fkey foreign key(assigned_to) references public.users(id) on delete set null;
alter table public.audit_logs drop constraint if exists audit_logs_actor_id_fkey;
alter table public.audit_logs add constraint audit_logs_actor_id_fkey foreign key(actor_id) references public.users(id) on delete set null;
alter table public.user_notifications drop constraint if exists user_notifications_user_id_fkey;
alter table public.user_notifications add constraint user_notifications_user_id_fkey foreign key(user_id) references public.users(id) on delete cascade;

do $$ declare t text; begin
 foreach t in array array['scam_reports','user_notifications','staff_notifications','audit_logs'] loop
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
   execute format('alter publication supabase_realtime add table public.%I',t);
  end if;
 end loop;
end $$;
-- Runtime safety, legacy reference backfill and aggregate queries.
create or replace function private.guard_profile() returns trigger
language plpgsql set search_path='' as $$ begin
 if current_user in ('anon','authenticated') and private.current_role() is distinct from 'admin'
 and (new.role is distinct from old.role or new.id is distinct from old.id
 or new.firebase_uid is distinct from old.firebase_uid or new.firestore_id is distinct from old.firestore_id
 or coalesce((new.data->>'suspended')::boolean,false) is distinct from coalesce((old.data->>'suspended')::boolean,false)) then
 raise exception 'Only administrators can change roles, suspension or identity mappings';
 end if;
 return new;
end $$;

do $$ declare key text; begin
 foreach key in array array['reviewedBy','updated_by','updatedBy'] loop
  update public.scam_reports r set data=jsonb_set(r.data,array[key],to_jsonb(m.supabase_uid::text))
  from public.firebase_uid_map m where r.data->>key=m.firebase_uid;
 end loop;
 update public.scam_reports r set data=jsonb_set(r.data,'{resolutionHistory}',(
  select jsonb_agg(e.value ||
    case when expert.supabase_uid is null then '{}'::jsonb else jsonb_build_object('expertId',expert.supabase_uid) end ||
    case when assignee.supabase_uid is null then '{}'::jsonb else jsonb_build_object('assigned_to',assignee.supabase_uid) end order by e.ordinality)
  from jsonb_array_elements(r.data->'resolutionHistory') with ordinality e(value,ordinality)
  left join public.firebase_uid_map expert on expert.firebase_uid=e.value->>'expertId'
  left join public.firebase_uid_map assignee on assignee.firebase_uid=e.value->>'assigned_to'
 )) where jsonb_typeof(r.data->'resolutionHistory')='array' and jsonb_array_length(r.data->'resolutionHistory')>0;
end $$;

-- SECURITY INVOKER: counts inherit the caller's report/profile RLS.
create or replace function public.suriin_dashboard_stats(p_day_start timestamptz default date_trunc('day',now()))
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'total',count(*),
  'pending',count(*) filter(where status in ('Unassigned','Pending','pending','unassigned')),
  'investigating',count(*) filter(where status in ('Under Investigation','Investigating','Under Review','reviewing')),
  'resolved',count(*) filter(where status in ('Resolved','Reviewed','Dismissed','resolved','reviewed','dismissed')),
  'my_investigating',count(*) filter(where assigned_to=auth.uid() and status in ('Under Investigation','Investigating','Under Review')),
  'resolved_today',count(*) filter(where data->>'reviewedBy'=auth.uid()::text and status in ('Resolved','Reviewed','Dismissed')
      and coalesce(data->>'reviewedAt','')>=to_char(p_day_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS')),
  'confirmed',count(*) filter(where status in ('Resolved','Reviewed') and lower(coalesce(data->>'expert_verdict',data->>'expertVerdict','')) like '%threat%'),
  'safe',count(*) filter(where status in ('Resolved','Reviewed') and lower(coalesce(data->>'expert_verdict',data->>'expertVerdict','')) like '%safe%'),
  'profiles',(select jsonb_build_object(
     'experts',count(*) filter(where role='expert'),
     'admins',count(*) filter(where role='admin'),
     'active_experts',count(*) filter(where role='expert' and coalesce(data->>'suspended','false')<>'true'),
     'suspended_experts',count(*) filter(where role='expert' and data->>'suspended'='true'),
     'new_experts',count(*) filter(where role='expert' and coalesce(data->>'createdAt',data->'createdAt'->>'iso','')>=to_char(now()-interval '7 days','YYYY-MM-DD"T"HH24:MI:SS'))
   ) from public.users)
 ) from public.scam_reports;
$$;
revoke all on function public.suriin_dashboard_stats(timestamptz) from public;
grant execute on function public.suriin_dashboard_stats(timestamptz) to authenticated;

create index if not exists users_name_page_idx on public.users(name,id);
create index if not exists reports_reviewer_idx on public.scam_reports((data->>'reviewedBy'));
insert into public.users(id,email,name)
select id,email,coalesce(raw_user_meta_data->>'displayName',raw_user_meta_data->>'full_name',raw_user_meta_data->>'name')
from auth.users on conflict(id) do nothing;


create or replace function private.create_profile() returns trigger
language plpgsql security definer set search_path='' as $$ begin
 insert into public.users(id,email,name,data) values(new.id,new.email,
   coalesce(new.raw_user_meta_data->>'displayName',new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'),
   jsonb_build_object('firstName',new.raw_user_meta_data->>'firstName','lastName',new.raw_user_meta_data->>'lastName',
     'privacyAcceptedAt',new.raw_user_meta_data->>'privacyAcceptedAt','termsAcceptedAt',new.raw_user_meta_data->>'termsAcceptedAt',
     'privacyPolicyVersion',new.raw_user_meta_data->>'privacyPolicyVersion','termsVersion',new.raw_user_meta_data->>'termsVersion',
     'gender',new.raw_user_meta_data->>'gender','address',new.raw_user_meta_data->>'address',
     'phone',new.raw_user_meta_data->>'phone','createdAt',now(),'suspended',false));
 return new;
end $$;
create or replace function private.account_active() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.users where id=auth.uid() and coalesce(data->>'suspended','false')<>'true');
$$;
revoke all on function private.account_active() from public;
grant execute on function private.account_active() to authenticated;
create or replace function private.current_role() returns text
language sql stable security definer set search_path='' as $$
 select role from public.users where id=auth.uid() and coalesce(data->>'suspended','false')<>'true';
$$;
do $$ declare t text; begin
 foreach t in array array['scam_reports','user_notifications','staff_notifications','audit_logs','system_config'] loop
  execute format('drop policy if exists active_account on public.%I',t);
  execute format('create policy active_account on public.%I as restrictive for all to authenticated using(private.account_active()) with check(private.account_active())',t);
 end loop;
end $$;
drop policy if exists active_profile_update on public.users;
create policy active_profile_update on public.users as restrictive for update to authenticated
using(private.account_active()) with check(private.account_active());
notify pgrst,'reload schema';
commit;

-- Unified official intelligence schema
-- Run once after the prior SuriinAI schema. No hosted changes are performed automatically.
begin;
-- Keep original payloads and IDs before normalization and domain deduplication.
insert into public.firestore_documents(path,collection_path,firestore_id,data)
 select 'intelligence-upgrade/blacklist/'||id,'intelligence-upgrade/blacklist',id,to_jsonb(b)
 from public.blacklist b on conflict(path) do nothing;
insert into public.firestore_documents(path,collection_path,firestore_id,data)
 select 'intelligence-upgrade/sec_whitelist/'||id,'intelligence-upgrade/sec_whitelist',id,to_jsonb(w)
 from public.sec_whitelist w on conflict(path) do nothing;
alter table public.blacklist rename to intelligence_old_blacklist;
alter table public.sec_whitelist rename to intelligence_old_whitelist;

create table public.whitelist (
 id uuid primary key default gen_random_uuid(), entity_name text not null,
 domain varchar(255) unique, source varchar(50) not null check(source in ('SEC','DTI','BSP','GOV')),
 registration_number varchar(100), category varchar(100),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 data jsonb not null default '{}'::jsonb,
 check(domain is null or (domain=lower(domain) and domain !~ '[/?:[:space:]]' and domain not like 'www.%'))
);
create table public.blacklist (
 id uuid primary key default gen_random_uuid(), entity_name text not null,
 domain varchar(255) unique, source varchar(50) not null check(source in ('SEC','DTI','COMMUNITY','REPORTS')),
 reason text, advisory_url text, risk_score int not null default 100 check(risk_score between 0 and 100),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 data jsonb not null default '{}'::jsonb,
 check(domain is null or (domain=lower(domain) and domain !~ '[/?:[:space:]]' and domain not like 'www.%'))
);
create index whitelist_source_cursor_idx on public.whitelist(source,id);
create index blacklist_source_cursor_idx on public.blacklist(source,id);

-- Normalization for old lookup fields; unknown domains stay NULL, never inferred from names.
create or replace function private.intelligence_domain(value text) returns text
 language sql immutable set search_path='' as $$
 select nullif(regexp_replace(split_part(split_part(split_part(regexp_replace(lower(trim(coalesce(value,''))), '^https?://',''),'/',1),'?',1),'#',1),'^www\.|:[0-9]+$','','g'),'')
$$;
insert into public.whitelist(id,entity_name,domain,source,registration_number,category,data)
 select md5('whitelist:'||id)::uuid,coalesce(nullif(entity_name,''),data->>'company_name',id),
 private.intelligence_domain(coalesce(domain,data->>'official_domain')),
 case when upper(data->>'source') in ('SEC','DTI','BSP','GOV') then upper(data->>'source') else 'SEC' end,
 left(coalesce(data->>'registration_number',data->>'sec_registration_number'),100),left(data->>'category',100),
 data||jsonb_build_object('legacy_id',id)
 from public.intelligence_old_whitelist order by id on conflict(domain) do nothing;
insert into public.blacklist(id,entity_name,domain,source,reason,advisory_url,data)
 select md5('blacklist:'||id)::uuid,coalesce(nullif(entity_name,''),nullif(company_name,''),id),
 private.intelligence_domain(domain),
 case when upper(data->>'source') in ('SEC','DTI','COMMUNITY','REPORTS') then upper(data->>'source')
 when data->>'source_table'='sec_watchlist' or source_url like '%sec.gov.ph%' then 'SEC' else 'COMMUNITY' end,
 coalesce(data->>'reason',category,'Legacy advisory; review original evidence'),source_url,
 data||jsonb_build_object('legacy_id',id)
 from public.intelligence_old_blacklist order by id on conflict(domain) do nothing;
drop table public.intelligence_old_whitelist;
drop table public.intelligence_old_blacklist;
-- All source payloads are already archived; consolidate domainless duplicates too.
delete from public.whitelist a using public.whitelist b
 where a.domain is null and b.domain is null and a.source=b.source and lower(a.entity_name)=lower(b.entity_name) and a.id>b.id;
delete from public.blacklist a using public.blacklist b
 where a.domain is null and b.domain is null and a.source=b.source and lower(a.entity_name)=lower(b.entity_name) and a.id>b.id;
create unique index whitelist_domainless_entity_idx on public.whitelist(source,lower(entity_name)) where domain is null;
create unique index blacklist_domainless_entity_idx on public.blacklist(source,lower(entity_name)) where domain is null;

create or replace function private.touch_intelligence() returns trigger
 language plpgsql set search_path='' as $$ begin
 new.domain:=private.intelligence_domain(new.domain); new.updated_at:=now(); return new; end $$;
do $$ declare t text; begin
 foreach t in array array['whitelist','blacklist'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('grant select on public.%I to anon,authenticated',t);
  execute format('grant insert,update,delete on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('create policy public_read on public.%I for select to anon,authenticated using(true)',t);
  execute format('create policy admin_write on public.%I for all to authenticated using(private.current_role()=''admin'') with check(private.current_role()=''admin'')',t);
  execute format('create trigger touch_intelligence before insert or update on public.%I for each row execute function private.touch_intelligence()',t);
 end loop;
end $$;

-- Atomic, domain-keyed scraper upsert. Domainless entries use a deterministic entity/source UUID.
-- Invoker rights preserve admin RLS; the private bridge uses the server service role.
create or replace function public.upsert_intelligence(p_table text,p_record jsonb) returns uuid
 language plpgsql security invoker set search_path='' as $$
declare result uuid; d text; n text; src text; key uuid; begin
 if p_table not in ('whitelist','blacklist') then raise exception 'Invalid intelligence table'; end if;
 n:=trim(p_record->>'entity_name'); src:=upper(p_record->>'source');
 if n is null or n='' then raise exception 'Entity name is required'; end if;
 d:=private.intelligence_domain(p_record->>'domain');
 key:=md5(p_table||':'||src||':'||coalesce(d,lower(n)))::uuid;
 if p_table='whitelist' then
  if d is null then
   insert into public.whitelist(id,entity_name,source,registration_number,category,data)
   values(key,n,src,p_record->>'registration_number',p_record->>'category',coalesce(p_record->'data','{}'::jsonb))
   on conflict(source,(lower(entity_name))) where domain is null do update set entity_name=excluded.entity_name,registration_number=excluded.registration_number,category=excluded.category,data=whitelist.data||excluded.data returning id into result;
  else
   insert into public.whitelist(id,entity_name,domain,source,registration_number,category,data)
   values(key,n,d,src,p_record->>'registration_number',p_record->>'category',coalesce(p_record->'data','{}'::jsonb))
   on conflict(domain) do update set entity_name=excluded.entity_name,source=excluded.source,registration_number=excluded.registration_number,category=excluded.category,data=whitelist.data||excluded.data returning id into result;
  end if;
 else
  if d is null then
   insert into public.blacklist(id,entity_name,source,reason,advisory_url,risk_score,data)
   values(key,n,src,p_record->>'reason',p_record->>'advisory_url',coalesce((p_record->>'risk_score')::int,100),coalesce(p_record->'data','{}'::jsonb))
   on conflict(source,(lower(entity_name))) where domain is null do update set reason=excluded.reason,advisory_url=excluded.advisory_url,risk_score=excluded.risk_score,data=blacklist.data||excluded.data returning id into result;
  else
   insert into public.blacklist(id,entity_name,domain,source,reason,advisory_url,risk_score,data)
   values(key,n,d,src,p_record->>'reason',p_record->>'advisory_url',coalesce((p_record->>'risk_score')::int,100),coalesce(p_record->'data','{}'::jsonb))
   on conflict(domain) do update set entity_name=excluded.entity_name,source=excluded.source,reason=excluded.reason,advisory_url=excluded.advisory_url,risk_score=excluded.risk_score,data=blacklist.data||excluded.data returning id into result;
  end if;
 end if;
 return result;
end $$;
revoke all on function public.upsert_intelligence(text,jsonb) from public,anon;
grant execute on function public.upsert_intelligence(text,jsonb) to authenticated,service_role;
grant usage on schema private to authenticated,service_role;
grant execute on function private.intelligence_domain(text) to authenticated,service_role;
notify pgrst,'reload schema';
commit;
-- Case oversight: protected ownership, atomic release, and authoritative history.
begin;
drop policy if exists reports_update on public.scam_reports;
create policy reports_update on public.scam_reports for update to authenticated
 using ((private.current_role()='expert' and assigned_to=auth.uid()) or (private.current_role()='user' and user_id=auth.uid()))
 with check ((private.current_role()='expert' and assigned_to=auth.uid()) or (private.current_role()='user' and user_id=auth.uid()));

create or replace function private.guard_report() returns trigger language plpgsql set search_path='' as $$
declare allowed text[]; begin
 if current_user not in ('anon','authenticated') then return new; end if;
 if new.id is distinct from old.id or new.user_id is distinct from old.user_id or new.assigned_to is distinct from old.assigned_to then
  raise exception 'Ownership and assignment changes require the trusted backend';
 end if;
 if new.url is distinct from old.url or new.risk_score is distinct from old.risk_score or new.created_at is distinct from old.created_at then
  raise exception 'Evidence is read-only';
 end if;
 if private.current_role()='expert' then
  if old.assigned_to is distinct from auth.uid() then raise exception 'Assignment changed. This case is no longer assigned to you'; end if;
  if lower(old.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Case already closed'; end if;
  if new.status not in ('Under Investigation','Under Review','Reviewing','Reviewed','Resolved','Dismissed') then raise exception 'Invalid review status'; end if;
  allowed:=array['status','verdict_reason','expert_category','expert_notes','expertNotes','expert_verdict','expertVerdict','remediation_plan','remediationPlan','safety_justification','safetyJustification','reviewedBy','reviewedByEmail','reviewedAt','resolvedAt','resolved_at','updated_at','updated_by'];
 elsif private.current_role()='user' and old.user_id=auth.uid() then
  if new.status is distinct from old.status then raise exception 'Only the assigned expert can review this case'; end if;
  allowed:=array['user_context','status'];
 else raise exception 'Case evidence and verdicts are read-only';
 end if;
 if (new.data-allowed) is distinct from (old.data-allowed) then raise exception 'Evidence and assignment metadata are read-only'; end if;
 return new;
end $$;

-- Authoritative history cannot be inserted by a browser as a fabricated event.
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated with check (
 actor_id=auth.uid() and actor_role=private.current_role() and actor_email=auth.jwt()->>'email'
 and timestamp is not null and action is not null and target_id is not null and target_type is not null and details is not null
 and action not in ('ASSIGNMENT_CLAIMED','RELEASE_ASSIGNMENT','CASE_STATUS_CHANGED'));
create or replace function private.case_history() returns trigger language plpgsql security definer set search_path='' as $$
declare event text; begin
 if auth.uid() is null then return new; end if;
 if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then event:='ASSIGNMENT_CLAIMED';
 elsif new.assigned_to is not distinct from old.assigned_to and new.status is distinct from old.status then event:='CASE_STATUS_CHANGED';
 else return new; end if;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),event,new.id,'report',now(),
 to_jsonb(case when event='ASSIGNMENT_CLAIMED' then 'Expert claimed case' else 'Expert changed case status' end),
 jsonb_build_object('metadata',jsonb_build_object('previous_owner',old.assigned_to,'assigned_to',new.assigned_to,'previous_status',old.status,'status',new.status)));
 return new;
end $$;
revoke all on function private.case_history() from public,anon,authenticated;
drop trigger if exists case_history on public.scam_reports;
create trigger case_history after update on public.scam_reports for each row execute function private.case_history();

create or replace function private.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; previous_owner uuid; owner_email text; begin
 if auth.uid() is null or coalesce(private.current_role(),'') not in ('admin','expert') then raise exception 'Staff access required'; end if;
 if p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'Enter a reason between 3 and 1000 characters'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Case not found'; end if;
 if lower(r.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Closed cases cannot be released'; end if;
 if r.assigned_to is null then raise exception 'Case is already unassigned'; end if;
 if private.current_role()='expert' and r.assigned_to is distinct from auth.uid() then raise exception 'Only the assigned expert can release this case'; end if;
 if p_expected_owner is distinct from r.assigned_to or p_expected_claim is distinct from coalesce(r.data->>'claimedAt',r.data->>'claimed_at') then
  raise exception 'Assignment changed. Reload the case before releasing it';
 end if;
 previous_owner:=r.assigned_to;
 select email into owner_email from public.users where id=previous_owner;
 update public.scam_reports set assigned_to=null,status='Unassigned',
 data=(data-array['assigned_to','assigned_email','claimedAt','claimed_at']) || jsonb_build_object('assigned_to',null,'status','Unassigned','queue_entered_at',now(),'updated_at',now())
 where id=p_report_id;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),'RELEASE_ASSIGNMENT',p_report_id,'report',now(),to_jsonb(btrim(p_reason)),
 jsonb_build_object('metadata',jsonb_build_object('reason',btrim(p_reason),'previous_owner',previous_owner,'previous_owner_email',owner_email,'previous_status',r.status,'status','Unassigned')));
 return jsonb_build_object('id',p_report_id,'status','Unassigned');
end $$;
revoke all on function private.release_case_assignment(text,text,uuid,text) from public,anon;
grant execute on function private.release_case_assignment(text,text,uuid,text) to authenticated;
create or replace function public.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language sql security invoker set search_path='' as $$
 select private.release_case_assignment(p_report_id,p_reason,p_expected_owner,p_expected_claim);
$$;
revoke all on function public.release_case_assignment(text,text,uuid,text) from public,anon;
grant execute on function public.release_case_assignment(text,text,uuid,text) to authenticated;

-- A repeated claim is idempotent; only a new assignment starts its clock/history.
create or replace function private.claim_scam_report(p_report_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; caller uuid:=auth.uid(); begin
 if caller is null or private.current_role() is distinct from 'expert' then raise exception 'Expert access required'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Report not found'; end if;
 if r.assigned_to is not null and r.assigned_to<>caller then raise exception 'LOCKED'; end if;
 if lower(r.status) in ('reviewed','resolved','dismissed','confirmed') then raise exception 'Case already closed'; end if;
 if r.assigned_to=caller then return to_jsonb(r); end if;
 update public.scam_reports set assigned_to=caller,status='Under Investigation',
 data=data || jsonb_build_object('assigned_to',caller,'assigned_email',auth.jwt()->>'email','status','Under Investigation','claimedAt',clock_timestamp())
 where id=p_report_id returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function private.claim_scam_report(text) from public,anon;
grant execute on function private.claim_scam_report(text) to authenticated;
create or replace function public.claim_scam_report(p_report_id text)
returns jsonb language sql security invoker set search_path='' as $$select private.claim_scam_report(p_report_id);$$;
revoke all on function public.claim_scam_report(text) from public,anon;
grant execute on function public.claim_scam_report(text) to authenticated;
commit;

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

-- Serialize report creation for one reporter. Prior messages may appear as
-- supporting context, but only newly reported targets are claimed by a case.
create or replace function public.submit_chat_report_once(report_row jsonb, target_keys text[])
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  candidate public.scam_reports;
  fresh text[];
  existing_id text;
begin
  candidate := jsonb_populate_record(null::public.scam_reports, report_row);
  perform pg_advisory_xact_lock(hashtextextended(candidate.user_id::text, 0));
  select array_agg(distinct k) into fresh from unnest(target_keys) k
    where not exists (select 1 from public.scam_reports r where r.user_id = candidate.user_id
      and (r.data->'reported_target_keys') ? k);
  if fresh is null then
    select r.id into strict existing_id from public.scam_reports r where r.user_id = candidate.user_id
      and (r.data->'reported_target_keys') ? target_keys[1] limit 1;
    return jsonb_build_object('id',existing_id,'created',false);
  end if;
  candidate.data := candidate.data || jsonb_build_object('reported_target_keys',fresh);
  insert into public.scam_reports select (candidate).*;
  return jsonb_build_object('id',candidate.id,'created',true);
end;
$$;
revoke all on function public.submit_chat_report_once(jsonb,text[]) from public, anon, authenticated;
grant execute on function public.submit_chat_report_once(jsonb,text[]) to service_role;
begin;
-- Serialize a decision and its notifications against the same report revision.
create or replace function private.case_review_action(
 p_id text, p_action text, p_reason text, p_category text, p_version text
) returns void language plpgsql security definer set search_path='' as $$
declare
 r public.scam_reports; staff_role text := private.current_role(); actor uuid := auth.uid();
 d jsonb; snapshot jsonb; stamp timestamptz := now(); closed boolean;
 event_id text := gen_random_uuid()::text; notice text; audience text;
 review_keys text[] := array['expert_verdict','expertVerdict','verdict_reason','expert_category','remediation_plan','remediationPlan','safety_justification','safetyJustification','reviewedBy','reviewedByEmail','reviewedAt','resolvedAt','resolved_at','resolved_by_uid','reviewed_by','dismissedAt','dismissalNotes','closure_category'];
begin
 if actor is null or coalesce(staff_role,'') not in ('expert','admin') then raise exception 'Staff access required'; end if;
 p_reason:=btrim(p_reason);
 if p_reason is null or length(p_reason) not between (case when p_action='dismiss' then 1 else 12 end) and 1200 then raise exception 'Enter a specific reason (12â€“1200 characters).'; end if;
 select * into r from public.scam_reports where id=p_id for update;
 if not found then raise exception 'Case not found'; end if;
 d:=r.data; closed:=lower(r.status) in ('resolved','reviewed','confirmed','dismissed');
 if p_version is distinct from coalesce(d->>'review_revision','') then raise exception 'Case changed. Refresh and review its current decision.'; end if;
 if p_action in ('release_request','release_approve','release_decline') then
  if closed or r.assigned_to is null then raise exception 'An active assignment is required'; end if;
  if p_action='release_request' then
   if staff_role<>'expert' or actor is distinct from r.assigned_to or d?'release_request' then raise exception 'Only the assigned expert may request release once'; end if;
   d:=d||jsonb_build_object('release_request',event_id);
   notice:='Release requested · Supervisor decision needed'; audience:='admin';
  else
   if staff_role<>'admin' or not d?'release_request' then raise exception 'A pending request and supervisor access are required'; end if;
   d:=d-'release_request';
   if p_action='release_approve' then
    r.assigned_to:=null;r.status:='Unassigned';
    d:=(d-array['assigned_email','assigned_name','claimed_at','claimedAt'])||jsonb_build_object('assigned_to',null,'queue_entered_at',stamp);
    notice:='Release approved · Case is available for assignment';
   else notice:='Release declined · Assignment retained';
   end if;
   audience:='expert';
  end if;
 elsif p_action='dismiss' then
  if staff_role<>'expert' or actor is distinct from r.assigned_to or closed then raise exception 'Only the assigned expert can close an active case'; end if;
  if p_category is null or p_category not in ('Duplicate report','Insufficient evidence','Outside scope','Other') then raise exception 'Choose a closure reason'; end if;
  if p_reason ~ '\[[^]]+\]' then raise exception 'Replace the template placeholders with case details'; end if;
  if d?'release_request' then raise exception 'A supervisor must decide the pending release request first'; end if;
  r.status:='Dismissed';
  d:=(d-review_keys)||jsonb_build_object('closure_category',p_category,'verdict_reason',p_reason,'reviewedBy',actor,'reviewedAt',stamp,'resolvedAt',stamp);
  notice:='Closed without a verdict Â· '||p_category; audience:='user';
 elsif p_action='request' then
  if not closed or staff_role<>'expert' or actor::text not in (coalesce(d->>'reviewedBy',''),coalesce(d->>'resolved_by_uid',''),coalesce(d->>'reviewed_by',''),coalesce(r.assigned_to::text,'')) then raise exception 'Only the case reviewer can request reopening'; end if;
  if d?'reopen_request' then raise exception 'Supervisor review is already pending'; end if;
  d:=d||jsonb_build_object('reopen_request',event_id);
  notice:='Reopening requested Â· Supervisor decision needed'; audience:='admin';
 elsif p_action in ('reopen','decline') then
  if not closed or staff_role<>'admin' then raise exception 'Supervisor access and a closed case are required'; end if;
  if p_action='decline' then
   if not d?'reopen_request' then raise exception 'No pending request'; end if;
   notice:='Reopening declined Â· Current decision retained'; audience:='expert';
  else
   select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into snapshot from jsonb_each(d) where key=any(review_keys);
   snapshot:=snapshot||jsonb_build_object('status',r.status,'reopened_at',stamp);
   d:=(d-review_keys-array['claimedAt','claimed_at','assigned_email','assigned_name'])||jsonb_build_object(
     'decision_history',coalesce(d->'decision_history','[]'::jsonb)||jsonb_build_array(snapshot-array['reviewedByEmail','reviewedBy','reviewed_by','resolved_by_uid']),
     'assigned_to',null,'queue_entered_at',stamp);
   r.status:='Unassigned';r.assigned_to:=null;
   notice:='Investigation reopened Â· Awaiting a new review'; audience:='user';
  end if;
  d:=d-'reopen_request';
 else raise exception 'Unknown review action';
 end if;
 update public.scam_reports set status=r.status,assigned_to=r.assigned_to,data=d||jsonb_build_object('status',r.status,'review_revision',event_id) where id=p_id;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(event_id,actor,auth.jwt()->>'email',staff_role,'CASE_'||upper(p_action),p_id,'report',stamp,to_jsonb(p_reason),
 jsonb_build_object('metadata',jsonb_build_object('reason',p_reason,'category',p_category,'prior_decision',snapshot,'request_id',coalesce(r.data->>'reopen_request',r.data->>'release_request'))));
 notice:=notice||' Â· Case '||p_id;
 if audience='user' and r.user_id is not null then
  insert into public.user_notifications(id,user_id,type,message,created_at,data) values(event_id,r.user_id,'case_review',notice,stamp,jsonb_build_object('reportId',p_id));
 end if;
 if audience in ('admin','expert') or p_action='reopen' then
  insert into public.staff_notifications(id,target_role,type,message,created_at,data) values(event_id,case when audience='admin' then 'admin' else 'expert' end,'case_review',notice,stamp,jsonb_build_object('reportId',p_id));
 end if;
end $$;
revoke all on function private.case_review_action(text,text,text,text,text) from public,anon;
grant execute on function private.case_review_action(text,text,text,text,text) to authenticated;
create or replace function public.case_review_action(p_id text,p_action text,p_reason text,p_category text,p_version text)
returns void language sql security invoker set search_path='' as $$
 select private.case_review_action(p_id,p_action,p_reason,p_category,p_version);
$$;
revoke all on function public.case_review_action(text,text,text,text,text) from public,anon;
grant execute on function public.case_review_action(text,text,text,text,text) to authenticated;
create or replace function private.require_dismiss_action() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('authenticated','anon') and lower(new.status)='dismissed' and new.status is distinct from old.status then
  raise exception 'Use Close without a verdict and provide a reason';
 end if;
 if current_user in ('authenticated','anon') and old.data?'release_request' and new.status is distinct from old.status then
  raise exception 'A supervisor must decide the pending release request first';
 end if;
 if current_user in ('authenticated','anon') and
 (new.data->>'expert_verdict' is distinct from old.data->>'expert_verdict' or new.data->>'expertVerdict' is distinct from old.data->>'expertVerdict') then
  if lower(new.status) not in ('resolved','reviewed','confirmed') or coalesce(new.data->>'expert_verdict',new.data->>'expertVerdict','') not in ('Verified Safe','Confirmed Threat') then
   raise exception 'Submit one review outcome or use the dismissal workflow';
  end if;
 end if;
 if current_user in ('authenticated','anon') and new.data->>'expert_verdict' is not null and new.data->>'expertVerdict' is not null
 and new.data->>'expert_verdict'<>new.data->>'expertVerdict' then raise exception 'Only one final outcome is allowed'; end if;
 return new;
end $$;
drop trigger if exists require_dismiss_action on public.scam_reports;
create trigger require_dismiss_action before update on public.scam_reports for each row execute function private.require_dismiss_action();
-- Clients cannot forge workflow events through the ordinary audit logging API.
drop policy if exists protect_case_review_events on public.audit_logs;
create policy protect_case_review_events on public.audit_logs as restrictive for insert to authenticated
 with check (action not in ('CASE_DISMISS','CASE_REQUEST','CASE_DECLINE','CASE_REOPEN','CASE_RELEASE_REQUEST','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE'));
create or replace function private.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; previous_owner uuid; owner_email text; begin
 if auth.uid() is null or private.current_role() is distinct from 'admin' then raise exception 'Staff access required'; end if;
 if p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'Enter a reason between 3 and 1000 characters'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Case not found'; end if;
 if lower(r.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Closed cases cannot be released'; end if;
 if r.assigned_to is null then raise exception 'Case is already unassigned'; end if;
 if r.data?'release_request' then raise exception 'Decide the pending release request'; end if;
 if p_expected_owner is distinct from r.assigned_to or p_expected_claim is distinct from coalesce(r.data->>'claimedAt',r.data->>'claimed_at') then
  raise exception 'Assignment changed. Reload the case before releasing it';
 end if;
 previous_owner:=r.assigned_to;
 select email into owner_email from public.users where id=previous_owner;
 update public.scam_reports set assigned_to=null,status='Unassigned',
 data=(data-array['assigned_to','assigned_email','claimedAt','claimed_at']) || jsonb_build_object('assigned_to',null,'status','Unassigned','queue_entered_at',now(),'updated_at',now())
 where id=p_report_id;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),'RELEASE_ASSIGNMENT',p_report_id,'report',now(),to_jsonb(btrim(p_reason)),
 jsonb_build_object('metadata',jsonb_build_object('reason',btrim(p_reason),'previous_owner',previous_owner,'previous_owner_email',owner_email,'previous_status',r.status,'status','Unassigned')));
 return jsonb_build_object('id',p_report_id,'status','Unassigned');
end $$;
create or replace function private.case_history() returns trigger language plpgsql security definer set search_path='' as $$
declare event text; begin
 if auth.uid() is null or new.data->>'review_revision' is distinct from old.data->>'review_revision' then return new; end if;
 if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then event:='ASSIGNMENT_CLAIMED';
 elsif new.assigned_to is not distinct from old.assigned_to and new.status is distinct from old.status then event:='CASE_STATUS_CHANGED';
 else return new; end if;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),event,new.id,'report',now(),
 to_jsonb(case when event='ASSIGNMENT_CLAIMED' then 'Expert claimed case' else 'Expert changed case status' end),
 jsonb_build_object('metadata',jsonb_build_object('previous_owner',old.assigned_to,'assigned_to',new.assigned_to,'previous_status',old.status,'status',new.status)));
 return new;
end $$;
-- Return only requests submitted by the signed-in expert and their linked decisions.
drop function if exists public.my_case_requests();
drop function if exists private.my_case_requests();
create function private.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security definer set search_path='' as $$
 select req.target_id, case req.action when 'CASE_REQUEST' then 'Reopening' else 'Release' end,
        req.timestamp, case when decision_event.action is null then 'Pending'
          when decision_event.action in ('CASE_DECLINE','CASE_RELEASE_DECLINE') then 'Rejected' else 'Approved' end,
        req.data->'metadata'->>'reason', decision_event.data->'metadata'->>'reason'
 from public.audit_logs req
 left join public.audit_logs decision_event on decision_event.target_id=req.target_id
   and decision_event.data->'metadata'->>'request_id'=req.id
   and decision_event.action in ('CASE_REOPEN','CASE_DECLINE','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE')
 where private.current_role()='expert' and req.actor_id=auth.uid()
   and req.action in ('CASE_REQUEST','CASE_RELEASE_REQUEST')
 order by req.timestamp desc, req.id;
$$;
create or replace function public.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security invoker set search_path='' as $$ select * from private.my_case_requests(); $$;
revoke all on function private.my_case_requests(),public.my_case_requests() from public,anon;
grant execute on function private.my_case_requests(),public.my_case_requests() to authenticated;
commit;

-- Apply once to the Suriin database. Link new report notifications to audit history.
-- Record creation of the inbox entry only. Delivery and read state are separate.
create or replace function private.audit_report_notification()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  rid text := coalesce(new.data->>'report_id',new.data->>'reportId');
begin
  if rid is null or not exists(select 1 from public.scam_reports where id=rid) then
    return new;
  end if;
  insert into public.audit_logs(id,actor_role,action,target_id,target_type,timestamp,details,data)
  values(gen_random_uuid()::text,'system','REPORT_NOTIFICATION_CREATED',rid,'report',now(),
    to_jsonb(case when tg_table_name='staff_notifications'
      then 'Expert inbox notification created for a submitted report.'
      else 'User inbox notification created for a reviewed report.' end),
    jsonb_build_object('metadata',jsonb_build_object('notificationId',new.id,
      'notificationType',new.type,'module','Notifications','status','created')));
  return new;
end $$;
revoke all on function private.audit_report_notification() from public,anon,authenticated;
drop trigger if exists audit_new_report_notice on public.staff_notifications;
create trigger audit_new_report_notice after insert on public.staff_notifications
for each row when (new.type='new_report' and new.target_role='expert')
execute function private.audit_report_notification();
drop trigger if exists audit_review_notice on public.user_notifications;
create trigger audit_review_notice after insert on public.user_notifications
for each row when (new.type = 'report_resolved')
execute function private.audit_report_notification();
-- Pending recipients receive no Auth session or expert privileges until activation.
create table if not exists public.expert_invitations (
  email text primary key,
  credential_hash text not null,
  expires_at timestamptz not null,
  profile jsonb not null
);
alter table public.expert_invitations enable row level security;
revoke all on public.expert_invitations from public, anon, authenticated;
grant select, insert, update, delete on public.expert_invitations to service_role;
