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
 if p_table not in ('users','scam_reports','blacklist','sec_whitelist','audit_logs','system_config','training_corpus','system_logs') then raise exception 'Unsupported patch table'; end if;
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

alter table public.training_corpus add column if not exists created_at timestamptz;
create or replace function private.sync_corpus_date() returns trigger
language plpgsql set search_path='' as $$ begin
 if jsonb_typeof(new.data->'created_at')='string' then new.created_at:=(new.data->>'created_at')::timestamptz;
 elsif new.data->'created_at'->>'_type'='timestamp' then new.created_at:=(new.data->'created_at'->>'iso')::timestamptz;
 end if;
 return new;
end $$;
drop trigger if exists sync_corpus_date on public.training_corpus;
create trigger sync_corpus_date before insert or update on public.training_corpus
for each row execute function private.sync_corpus_date();
update public.training_corpus set data=data;
create index if not exists corpus_date_page_idx on public.training_corpus(created_at desc,id desc);

create or replace function private.create_profile() returns trigger
language plpgsql security definer set search_path='' as $$ begin
 insert into public.users(id,email,name,data) values(new.id,new.email,
   coalesce(new.raw_user_meta_data->>'displayName',new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'),
   jsonb_build_object('firstName',new.raw_user_meta_data->>'firstName','lastName',new.raw_user_meta_data->>'lastName',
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
 foreach t in array array['scam_reports','user_notifications','staff_notifications','audit_logs','training_corpus','system_config'] loop
  execute format('drop policy if exists active_account on public.%I',t);
  execute format('create policy active_account on public.%I as restrictive for all to authenticated using(private.account_active()) with check(private.account_active())',t);
 end loop;
end $$;
drop policy if exists active_profile_update on public.users;
create policy active_profile_update on public.users as restrictive for update to authenticated
using(private.account_active()) with check(private.account_active());
notify pgrst,'reload schema';
commit;
