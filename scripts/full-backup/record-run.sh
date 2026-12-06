#!/bin/bash
# Writes the outcome of one full-backup run into public.backup_runs, where the
# app's nightly job reads it (morning e-mail, alert, Настройки → Бекъпи).
# Called by the workflow as its last step, whatever happened before.
#
# Env: SOURCE_DB_URL, STARTED_AT, STATUS (ok|warning|failed), and optionally
# STORED_IN (r2|github), OBJECT_KEY, SIZE, TABLES, ROWS, RESTORE_CHECKED
# (true|false), NOT_INCLUDED, FILES, FILES_BYTES, ERROR, RUN_URL.
#
# Values go in as psql variables (:'name'), never pasted into the SQL text.

set -euo pipefail

: "${SOURCE_DB_URL:?}" "${STARTED_AT:?}" "${STATUS:?}"

psql -X -v ON_ERROR_STOP=1 --quiet "$SOURCE_DB_URL" \
  -v started_at="$STARTED_AT" -v status="$STATUS" \
  -v stored_in="${STORED_IN:-}" -v object_key="${OBJECT_KEY:-}" \
  -v size_bytes="${SIZE:-}" -v tables="${TABLES:-}" -v total_rows="${ROWS:-}" \
  -v restore_checked="${RESTORE_CHECKED:-false}" -v not_included="${NOT_INCLUDED:-}" \
  -v files="${FILES:-}" -v files_bytes="${FILES_BYTES:-}" \
  -v error="${ERROR:-}" -v run_url="${RUN_URL:-}" <<'SQL'
insert into public.backup_runs
  (started_at, status, stored_in, object_key, size_bytes, tables, total_rows,
   restore_checked, not_included, files, files_bytes, error, run_url)
values
  (:'started_at'::timestamptz, :'status', nullif(:'stored_in', ''), nullif(:'object_key', ''),
   nullif(:'size_bytes', '')::bigint, nullif(:'tables', '')::int, nullif(:'total_rows', '')::bigint,
   :'restore_checked'::boolean, nullif(:'not_included', ''),
   nullif(:'files', '')::int, nullif(:'files_bytes', '')::bigint, nullif(left(:'error', 2000), ''),
   nullif(:'run_url', ''));
SQL
echo "Recorded in public.backup_runs: $STATUS."
