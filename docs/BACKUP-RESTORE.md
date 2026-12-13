# Prody Database Backup & Restore

## Overview

There are two backups:

1. **Full backup (the one to rely on)** — GitHub Action „Пълен бекъп на базата“
   (`.github/workflows/full-backup.yml`, scripts in `scripts/full-backup/`), every
   night. GitHub's own schedule (00:37 UTC) comes hours late, so the Cloudflare
   Worker `prody-backup-trigger` (`cloudflare/backup-trigger/`) starts it at 00:45
   UTC and checks every hour until 05:45 that tonight has a good run. `pg_dump` of the WHOLE database: every schema and table
   (new ones included automatically), auth accounts with their passwords, Storage
   policies, functions, RLS, privileges. Encrypted (AES-256, `BACKUP_PASSWORD`),
   restored into an empty Postgres and compared table by table (row count +
   checksum of every row, from the same snapshot as the dump). On Sundays also
   restored into a brand-new local Supabase project the way a real recovery goes.
   Stored in Cloudflare R2 `prody-backups` (EU), 90 days, newest 30 always kept.
   The product photos (Storage files of the public buckets) are copied to the same
   bucket under `storage/<bucket>/…`, only new or changed ones each night, never
   deleted from R2 (not encrypted: they are public on the website anyway).
   Each run writes a row to `public.backup_runs`; the 03:00 UTC Vercel job e-mails
   the admins when last night has no good backup or something needs attention.
   Shown in Настройки → Бекъпи.
   **E-mails:** only on problems. „Прати имейл и при успех“ in Настройки → Бекъпи
   (`email_settings.backup_success_mail`, default off) turns the daily success
   e-mail with the JSON backup attached back on.
2. **In-app JSON backup** — Vercel cron at 3:00 AM UTC → Supabase Storage
   `db-backups` + email, 7 days. Rows of the app's tables only (no auth, no
   structure). Handy for looking something up; not a disaster-recovery backup.

Private Storage buckets other than `db-backups` would need the service key to copy;
there are none today, and the run reports any that appear.

## Full backup: restore after a disaster

You need: the `.tar.gpg` file (Cloudflare → R2 → prody-backups → daily/), the
`BACKUP_PASSWORD`, a computer with `psql`/`pg_restore` 17 and `gpg`, and this repo.

1. Create a NEW Supabase project (Frankfurt). Do not restore over a working one:
   the script refuses a target whose `public` schema already has tables.
2. Copy its Session pooler URI (Connect → Session pooler), password filled in.
3. Run:
   ```bash
   read -rsp 'Backup password: ' BACKUP_PASSWORD && echo && export BACKUP_PASSWORD
   read -rsp 'New project DB URI: ' TARGET_DB_URL && echo && export TARGET_DB_URL
   TARGET_REF=<new project ref> scripts/full-backup/restore.sh prody-full-….tar.gpg
   ```
   One transaction: on any error nothing changes. At the end it checks every table
   against the backup's fingerprint and every API-role privilege against the
   backup's list, and fails loudly on any difference.
4. Photos: in the new project create a Storage S3 access key (Project Settings →
   Storage → S3 Connection), then
   ```bash
   R2_ENDPOINT=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=prody-backups \
   TARGET_S3_ENDPOINT=https://<ref>.supabase.co/storage/v1/s3 TARGET_S3_REGION=eu-central-1 \
   TARGET_S3_KEY_ID=… TARGET_S3_SECRET=… scripts/full-backup/restore-photos.sh products
   ```
5. Point Vercel's `NEXT_PUBLIC_SUPABASE_URL` and keys at the new project, set its Auth
   Site URL / redirect URLs, redeploy. `product_images.url` holds full URLs with the old
   project ref: update them to the new ref (one `update … set url = replace(url, old, new)`).

Everyone logs in with their old password (auth.users comes back with the hashes).

To only look inside a backup:
`gpg -d prody-full-….tar.gpg | tar x` → `database.dump` (`pg_restore -l` lists it),
`fingerprint.txt` (rows per table), `privileges.txt`, `roles.sql`.

Tested 2026-12-06 on a local Supabase copy: 110 tables identical, old passwords
log in, RLS and the `on_auth_user_created` trigger work, 411 privilege checks
match; also with sales being written during the dump. Photos: copied to an S3 bucket
(only new ones on the second run) and back into a new local project, all served again.

## In-app JSON backup

## Backup Contents

Each JSON backup (.json.gz) holds every row of the tables in `TABLES` in
`src/lib/backup-tables.ts` (all app tables; `backup-tables.test.ts` fails when a
migration adds a table that is not listed). Restore with
`set session_replication_role = replica;` first: deliveries ↔ supplier_orders
reference each other, so no insert order works without it.

Not in the backup: `auth.users`, which `users`, `audit_logs`, `stock_requests`,
`request_events` and `request_notes` reference — the auth accounts must exist
before those tables are restored.

The deliveries tables (suppliers … delivery_events) come from
`20261110_deliveries_schema.sql`, and `label_sheet_profiles` from
`20261111_label_sheet_profiles.sql`. Until that migration is applied where the
backup runs, they are skipped and the email's details say `още няма: …`.

### Restoring the deliveries tables

- **Order matters more than before.** `stock_batches.delivery_item_id` references
  `delivery_items`, and `stock_movements.delivery_id` / `shipment_id` reference
  `deliveries` / `shipments`. Restore the deliveries tables before `stock_batches`
  and `stock_movements`, as listed above.
- **`delivery_events` is append-only.** A trigger rejects every UPDATE and DELETE
  on it, for every role. Restore it with plain `INSERT`s into an empty table. A
  restore that upserts (`INSERT … ON CONFLICT DO UPDATE`, or the Table Editor's
  upsert) or that clears the table with `DELETE` fails on it. To empty it before a
  restore, disable its triggers for the duration of the restore and enable them
  again afterwards (`alter table public.delivery_events disable trigger user;` …
  `enable trigger user;`). `TRUNCATE` is blocked by a statement trigger too.
- **`delivery_items.unlabelled_qty` is a generated column** (`received_qty − labelled_qty`).
  Leave it out of the restored rows: Postgres refuses a value for it. Restore
  `delivery_items` before `delivery_item_plan`, with the triggers of both tables disabled
  (`alter table … disable trigger user;` … `enable trigger user;`), so `labelled_qty`
  comes back exactly as backed up.
- `trips.number`, `shipments.number` and `deliveries.number` come from sequences.
  After a restore set each sequence past the highest number restored, e.g.
  `select setval('public.delivery_number_seq', coalesce((select max(number) from public.deliveries), 0) + 1, false);`
  (same for `shipment_number_seq` / `shipments` and `trip_number_seq` / `trips`).

## Where Backups Are Stored

1. **Supabase Storage** — `db-backups` bucket (private, service_role only)
   - Download via Supabase Dashboard > Storage > db-backups
2. **Email** — Sent to recipients configured in `email_settings` table

## How to Restore from Auto-Backup

### Option A: Restore via Supabase Dashboard (easiest)

1. Download the backup file from Supabase Dashboard > Storage > db-backups
2. Gunzip: `gunzip prody-backup-YYYY-MM-DDTHH-MM-SS.json.gz`
3. You now have a JSON file with all table data
4. Use the Supabase Dashboard SQL Editor to restore:
   - First, run migrations from `supabase/migrations/` in order to recreate schema
   - Then use the restore script below

### Option B: Restore via Node.js script

```bash
cd /path/to/prody
node scripts/restore.mjs <backup-file.json>
```

> `scripts/restore.mjs` is not in the repository (checked 10.11.2026). Whoever
> writes it: insert table by table in the order of `TABLES`, with plain inserts
> (no upsert), and see "Restoring the deliveries tables" above.

### Option C: Restore via Supabase Dashboard (manual per table)

1. Gunzip the backup file
2. Open Supabase Dashboard > Table Editor
3. For each table, use "Import data via CSV" or "Insert row"
4. Paste data from the JSON file

## Restore from pg_dump (manual script backup)

If you used `scripts/backup.sh` which creates `.sql.gz`:

```bash
# 1. Get the target database URL
export DATABASE_URL='postgresql://postgres:[PASSWORD]@db.[PROJECT_REF].supabase.co:5432/postgres'

# 2. Drop and recreate schema (if needed)
# Run migrations in order from supabase/migrations/

# 3. Restore data
gunzip -c backups/prody-backup-YYYY-MM-DDTHH-MM-SS.sql.gz | psql "$DATABASE_URL"
```

## Emergency Restore Steps

1. **Don't panic.** Backups exist in email and Supabase Storage.
2. **Stop writes.** If possible, prevent new data from being written (e.g. put app in maintenance mode).
3. **Download latest backup** from email or Supabase Storage.
4. **Create a fresh database** (optional: use a new Supabase project for testing).
5. **Restore** using one of the methods above.
6. **Verify:** Check product count, user count, sales count match.
7. **Reconnect** the app to the restored database if needed.

## How to Trigger Manual Backup

Visit this URL (replace SECRET with CRON_SECRET env value):
```
https://prody.vercel.app/api/cron/backup?secret=SECRET
```

Or trigger via Vercel dashboard:
1. Go to Vercel Dashboard > Prody > Settings > Cron Jobs
2. Find the backup cron job
3. Click "Run Now"

## Verification Checklist After Restore

- [ ] Products count matches: `SELECT count(*) FROM products`
- [ ] Users count matches: `SELECT count(*) FROM users`
- [ ] Sales count matches: `SELECT count(*) FROM sales`
- [ ] Stock batches match: `SELECT count(*) FROM stock_batches`
- [ ] Product images restored: `SELECT count(*) FROM product_images`
- [ ] App loads and catalog page shows products
- [ ] Login works with existing credentials
