#!/bin/bash
# Restores a full backup into an empty scratch database and checks that every
# table came back with exactly the same rows. Run by the GitHub Action after
# every backup; can be run by hand.
#
#   SCRATCH_DB_URL=… scripts/full-backup/restore-test.sh <unpacked-backup-dir>
#
# <unpacked-backup-dir>  holds database.dump, fingerprint.txt and roles.sql
#                        (backup.sh leaves them in <out-dir>/check).
# SCRATCH_DB_URL  a superuser connection to a throwaway Postgres 17 server with
#                 the Supabase extensions, i.e. the supabase/postgres image. The
#                 database named restore_check on it is dropped and recreated.
#
# Fails on any restore error and on any table whose row count or checksum
# differs. Prints table names only, never data: the Action logs are public.

set -euo pipefail

DIR="${1:?usage: restore-test.sh <unpacked-backup-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ -z "${SCRATCH_DB_URL:-}" ]; then echo "Error: SCRATCH_DB_URL is not set." >&2; exit 1; fi
for f in database.dump fingerprint.txt roles.sql; do
  [ -s "$DIR/$f" ] || { echo "Error: $DIR/$f is missing or empty." >&2; exit 1; }
done

# Never against a real project. The scratch server is local to the runner.
case "$SCRATCH_DB_URL" in
  *supabase.co*|*pooler*)
    echo "REFUSING: SCRATCH_DB_URL points at a Supabase project; it must be a throwaway server." >&2
    exit 1 ;;
esac

PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet)
DB_URL="${SCRATCH_DB_URL%/*}/restore_check"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Postgres can quote the failing row in an error (CONTEXT: COPY …, DETAIL: Key …).
show_errors() {
  sed -E \
    -e 's/^(.*CONTEXT:  COPY [^,]+, line [0-9]+).*/\1/' \
    -e 's/^(.*DETAIL:  ).*/\1(hidden: may contain data)/' \
    -e '/^LINE [0-9]+:/d' -e '/^ +\^$/d' "$1" >&2
}

echo "==> Empty database restore_check"
"${PSQL[@]}" "$SCRATCH_DB_URL" -c "drop database if exists restore_check with (force)" -c "create database restore_check"
"${PSQL[@]}" "$SCRATCH_DB_URL" -f "$DIR/roles.sql"

echo "==> pg_restore"
# --exit-on-error: a restore that needs ignoring errors is not a tested restore.
if ! pg_restore --exit-on-error --dbname="$DB_URL" "$DIR/database.dump" 2> "$WORK/restore.err"; then
  show_errors "$WORK/restore.err"
  echo "FAILED: the backup does not restore cleanly." >&2
  exit 1
fi

echo "==> Comparing every table with the source"
"${PSQL[@]}" "$DB_URL" -f "$HERE/fingerprint.sql" > "$WORK/restored.txt"

sort "$DIR/fingerprint.txt" > "$WORK/a"
sort "$WORK/restored.txt" > "$WORK/b"
if ! cmp -s "$WORK/a" "$WORK/b"; then
  echo "FAILED: these tables differ between the source and the restored copy:" >&2
  # table|rows:checksum on both sides; a table missing on one side counts too.
  join -t'|' -a1 -a2 -e MISSING -o 0,1.2,2.2 \
    <(awk -F'|' '{print $1 "|" $2 ":" $3}' "$WORK/a") \
    <(awk -F'|' '{print $1 "|" $2 ":" $3}' "$WORK/b") \
    | awk -F'|' '$2 != $3 {print "  " $1}' >&2
  exit 1
fi

TABLES=$(wc -l < "$WORK/a" | tr -d ' ')
ROWS=$(awk -F'|' '{s += $2} END {print s + 0}' "$WORK/a")
echo "Restore OK: $TABLES tables, $ROWS rows, every table identical to the source."
