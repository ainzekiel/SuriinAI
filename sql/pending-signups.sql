-- A pending email address is not an Auth identity or an application profile.
create table if not exists public.signup_challenges (
  email text primary key,
  token_hash text not null,
  requested_at timestamptz not null,
  expires_at timestamptz not null,
  profile jsonb not null
);
alter table public.signup_challenges enable row level security;
revoke all on public.signup_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.signup_challenges to service_role;

create or replace function public.issue_signup_challenge(p_email text, p_hash text, p_profile jsonb)
returns boolean language plpgsql set search_path = '' as $$
declare issued boolean;
begin
  -- Serialize issuance so the global SMTP budget also holds under concurrent requests.
  perform pg_catalog.pg_advisory_xact_lock(7154152);
  delete from public.signup_challenges where expires_at <= now();
  if (select count(*) from public.signup_challenges where requested_at > now() - interval '1 minute') >= 20 then
    return false;
  end if;
  if p_profile is null then
    update public.signup_challenges set token_hash=p_hash, requested_at=now(), expires_at=now()+interval '30 minutes'
    where email=p_email and requested_at < now()-interval '1 minute' returning true into issued;
  else
    insert into public.signup_challenges as c values(p_email,p_hash,now(),now()+interval '30 minutes',p_profile)
    on conflict(email) do update set token_hash=excluded.token_hash, requested_at=excluded.requested_at,
      expires_at=excluded.expires_at, profile=excluded.profile
    where c.requested_at < now()-interval '1 minute' returning true into issued;
  end if;
  return coalesce(issued,false);
end $$;
revoke all on function public.issue_signup_challenge(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.issue_signup_challenge(text,text,jsonb) to service_role;
