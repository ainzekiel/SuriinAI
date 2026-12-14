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
