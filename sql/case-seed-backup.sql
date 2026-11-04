-- Recovery copies remain in the database, inaccessible to browser roles.
create table if not exists private.case_seed_backups (
  case_id text primary key,
  archived_at timestamptz not null default now(),
  reason text not null,
  original_row jsonb not null
);
alter table private.case_seed_backups enable row level security;
revoke all on private.case_seed_backups from public, anon, authenticated;
