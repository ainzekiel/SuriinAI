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
