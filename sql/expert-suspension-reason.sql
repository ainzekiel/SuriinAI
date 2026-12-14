-- Run once before deploying the account dialog. Safe to rerun.
begin;
create table if not exists private.expert_suspensions (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null,
  admin_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 500),
  suspended_at timestamptz not null default now()
);
alter table private.expert_suspensions enable row level security;
revoke all on private.expert_suspensions from public, anon, authenticated;

create or replace function private.capture_expert_suspension()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  reason text := regexp_replace(new.data->>'suspensionReason','^[[:space:]]+|[[:space:]]+$','','g');
  actor uuid := auth.uid();
begin
  if old.role = 'expert' and coalesce((old.data->>'suspended')::boolean,false) = false
     and (new.data->>'suspended')::boolean then
    if actor is null or actor = old.id or private.current_role() is distinct from 'admin' then
      raise exception 'Only an active administrator can suspend an expert';
    end if;
    if jsonb_typeof(new.data->'suspensionReason') is distinct from 'string'
       or char_length(reason) not between 1 and 500 then
      raise exception 'Enter a suspension reason of 1 to 500 characters';
    end if;
    insert into private.expert_suspensions(expert_id,admin_id,reason)
      values(old.id,actor,reason);
  elsif new.data ? 'suspensionReason' then
    raise exception 'Account status changed. Refresh the page.';
  end if;
  new.data := new.data - 'suspensionReason';
  return new;
end $$;
revoke all on function private.capture_expert_suspension() from public, anon, authenticated;
drop trigger if exists capture_expert_suspension on public.users;
create trigger capture_expert_suspension before update of data on public.users
  for each row execute function private.capture_expert_suspension();
commit;
