-- Log of the full nightly database backup (GitHub Action „Пълен бекъп на базата“,
-- .github/workflows/full-backup.yml). One row per run, written by the Action at
-- the end of the run through PROD_DB_URL, whether the run worked or not.
--
-- The Vercel nightly job (/api/cron/backup) reads the latest row: the morning
-- e-mail says when the last full backup was made and whether restoring it was
-- checked, and the admins get a warning when there is no good backup from the
-- last night. That catches the Action failing and the Action not running at all.
--
-- Nobody in the app writes here; only the Action (postgres) and the server
-- (service_role, read only).

create table if not exists public.backup_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  -- ok: dumped, restored into an empty database, every table identical, stored.
  -- warning: the backup is good but was stored only in the fallback place.
  -- failed: there is no usable backup from this run.
  status text not null check (status in ('ok', 'warning', 'failed')),
  -- r2 = Cloudflare R2 bucket, github = GitHub Actions artifact (fallback).
  stored_in text check (stored_in in ('r2', 'github')),
  object_key text,
  size_bytes bigint,
  tables integer,
  total_rows bigint,
  restore_checked boolean not null default false,
  -- Tables the backup role could not read, so their rows are not in the file.
  not_included text,
  error text,
  run_url text
);

create index if not exists backup_runs_finished_at_idx on public.backup_runs (finished_at desc);

alter table public.backup_runs enable row level security;
revoke all on public.backup_runs from public, anon, authenticated;
grant select on public.backup_runs to service_role;

comment on table public.backup_runs is
  'Full nightly backup runs (GitHub Action full-backup.yml). Read by /api/cron/backup for the morning e-mail and the alert.';
