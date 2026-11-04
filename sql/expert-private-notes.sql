-- Keep internal notes out of reporter-readable JSON; staff read them through a bounded RPC.
create table if not exists private.case_internal_notes (
 case_id text primary key references public.scam_reports(id) on delete cascade,
 notes text not null default ''
);
alter table private.case_internal_notes enable row level security;
revoke all on private.case_internal_notes from public,anon,authenticated;
insert into private.case_internal_notes(case_id,notes)
 select id,coalesce(data->>'expert_notes',data->>'expertNotes','') from public.scam_reports
 where data ? 'expert_notes' or data ? 'expertNotes'
 on conflict(case_id) do nothing;
update public.scam_reports set data=data-array['expert_notes','expertNotes'] where data ? 'expert_notes' or data ? 'expertNotes';
create or replace function private.keep_case_notes_internal() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.data ? 'expert_notes' or new.data ? 'expertNotes' then
  insert into private.case_internal_notes(case_id,notes) values(new.id,coalesce(new.data->>'expert_notes',new.data->>'expertNotes',''))
  on conflict(case_id) do update set notes=excluded.notes;
  new.data:=new.data-array['expert_notes','expertNotes'];
 end if;
 return new;
end $$;
revoke all on function private.keep_case_notes_internal() from public,anon,authenticated;
-- Deferrable FK permits collecting notes before the report row is inserted.
alter table private.case_internal_notes drop constraint if exists case_internal_notes_case_id_fkey;
alter table private.case_internal_notes add constraint case_internal_notes_case_id_fkey foreign key(case_id) references public.scam_reports(id) on delete cascade deferrable initially deferred;
drop trigger if exists zz_internal_notes on public.scam_reports;
create trigger zz_internal_notes before insert or update on public.scam_reports for each row execute function private.keep_case_notes_internal();
create or replace function private.get_case_internal_notes(p_ids text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or private.current_role() not in ('expert','admin') then return '{}'::jsonb; end if;
 if cardinality(p_ids)>20 then raise exception 'At most 20 case references'; end if;
 return coalesce((select jsonb_object_agg(case_id,notes) from private.case_internal_notes where case_id=any(p_ids)),'{}'::jsonb);
end $$;
revoke all on function private.get_case_internal_notes(text[]) from public,anon;
grant execute on function private.get_case_internal_notes(text[]) to authenticated;
create or replace function public.get_case_internal_notes(p_ids text[]) returns jsonb
language sql stable security invoker set search_path='' as $$select private.get_case_internal_notes(p_ids)$$;
revoke all on function public.get_case_internal_notes(text[]) from public,anon;
grant execute on function public.get_case_internal_notes(text[]) to authenticated;
