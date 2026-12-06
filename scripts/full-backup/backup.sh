#!/bin/bash
# Full backup of the Prody database: every schema, every table, structure and
# data, auth accounts included. Run every night by the GitHub Action
# „Пълен бекъп на базата“ (.github/workflows/full-backup.yml); can be run by hand.
#
#   SOURCE_DB_URL=… BACKUP_PASSWORD=… scripts/full-backup/backup.sh <out-dir>
#
# SOURCE_DB_URL  Session pooler URI of the database (Supabase > Connect >
#                Session pooler). Not the transaction pooler (port 6543): the
#                snapshot below needs one session for the whole run.
# BACKUP_PASSWORD  passphrase the bundle is encrypted with (AES-256, gpg).
#
# Writes to <out-dir>:
#   prody-full-<UTC time>.tar.gpg  the backup: one encrypted tar with
#       database.dump    pg_dump custom format of the whole database
#       fingerprint.txt  rows + checksum of every table, from the same snapshot
#       privileges.txt   what anon/authenticated/service_role may do, per object
#       roles.sql        the database roles the dump refers to
#       README.txt       how to restore
#   check/   the same tar decrypted again from the .gpg file and unpacked: the
#            restore test reads from here, so it tests the file that is stored.
#   summary.env  FILE, SIZE, TABLES, ROWS, NOT_INCLUDED for the workflow.
#
# Only reads from the source database. Nothing here prints table contents:
# GitHub Action logs of this repository are public.

set -euo pipefail

OUT="${1:?usage: backup.sh <out-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ -z "${SOURCE_DB_URL:-}" ]; then echo "Error: SOURCE_DB_URL is not set." >&2; exit 1; fi
if [ -z "${BACKUP_PASSWORD:-}" ]; then echo "Error: BACKUP_PASSWORD is not set." >&2; exit 1; fi
if [ "${#BACKUP_PASSWORD}" -lt 16 ]; then
  echo "Error: BACKUP_PASSWORD is shorter than 16 characters; use a long passphrase." >&2
  exit 1
fi

PG_MAJOR=$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')
if [ "$PG_MAJOR" -lt 17 ]; then
  echo "Error: pg_dump $PG_MAJOR found; use pg_dump 17 or newer (the server runs Postgres 17)." >&2
  exit 1
fi

umask 077
mkdir -p "$OUT"
WORK="$OUT/work"
rm -rf "$WORK" "$OUT/check"
mkdir -p "$WORK/bundle" "$OUT/check"

STAMP=$(date -u +%Y-%m-%dT%H-%M-%SZ)
FILE="prody-full-$STAMP.tar.gpg"
PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet)

# 1. Tables and sequences this role cannot read. pg_dump would stop on the
#    first of them, so they are left out by name and reported, never silently.
"${PSQL[@]}" "$SOURCE_DB_URL" -At > "$WORK/unreadable.txt" <<'SQL'
select quote_ident(n.nspname) || '.' || quote_ident(c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'S')
  and n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname !~ '^pg_(toast|temp)'
  and not case when c.relkind = 'S' then has_sequence_privilege(c.oid, 'SELECT')
               else has_table_privilege(c.oid, 'SELECT') end
order by 1;
SQL
EXCLUDE=()
while IFS= read -r t; do [ -n "$t" ] && EXCLUDE+=(--exclude-table="$t"); done < "$WORK/unreadable.txt"
NOT_INCLUDED=$(paste -sd ' ' "$WORK/unreadable.txt")

# 2. One read-only transaction holds a snapshot of the whole database. The
#    fingerprint is taken in it and pg_dump dumps exactly that snapshot, so the
#    two describe the same data even if someone writes during the backup.
coproc SNAPSHOT { "${PSQL[@]}" "$SOURCE_DB_URL" -At 2>&1; }
SNAP_IN=${SNAPSHOT[1]}
SNAP_OUT=${SNAPSHOT[0]}
echo "begin isolation level repeatable read, read only;" >&"$SNAP_IN"
echo "select 'SNAPSHOT:' || pg_export_snapshot();" >&"$SNAP_IN"
SNAP=""
while IFS= read -r -t 60 line <&"$SNAP_OUT"; do
  case "$line" in SNAPSHOT:*) SNAP="${line#SNAPSHOT:}"; break ;; *) echo "$line" >&2 ;; esac
done
if [ -z "$SNAP" ]; then echo "Error: could not open a snapshot on the source database." >&2; exit 1; fi

echo "==> Fingerprint of every table and of the privileges"
echo "\\o $WORK/bundle/fingerprint.txt" >&"$SNAP_IN"
echo "\\i $HERE/fingerprint.sql" >&"$SNAP_IN"
echo "\\o $WORK/bundle/privileges.txt" >&"$SNAP_IN"
echo "\\i $HERE/privileges.sql" >&"$SNAP_IN"
echo "\\o" >&"$SNAP_IN"
echo "select 'FINGERPRINT:done';" >&"$SNAP_IN"
DONE=""
while IFS= read -r -t 900 line <&"$SNAP_OUT"; do
  case "$line" in FINGERPRINT:done) DONE=1; break ;; *) echo "$line" >&2 ;; esac
done
if [ -z "$DONE" ]; then echo "Error: the fingerprint did not finish." >&2; exit 1; fi

echo "==> pg_dump of the whole database"
pg_dump "$SOURCE_DB_URL" --format=custom --compress=9 --snapshot="$SNAP" \
  ${EXCLUDE[@]+"${EXCLUDE[@]}"} --file="$WORK/bundle/database.dump"

# Roles the dump may name as owners or in grants and policies. Without
# passwords: a restore target has its own.
"${PSQL[@]}" "$SOURCE_DB_URL" -At > "$WORK/bundle/roles.sql" <<'SQL'
select format('do $r$ begin if not exists (select 1 from pg_roles where rolname = %L) then create role %I nologin; end if; end $r$;',
              rolname, rolname)
from pg_roles where rolname !~ '^pg_' order by rolname;
SQL

echo "commit;" >&"$SNAP_IN"
exec {SNAP_IN}>&-
wait "$SNAPSHOT_PID" 2>/dev/null || true

TABLES=$(wc -l < "$WORK/bundle/fingerprint.txt" | tr -d ' ')
ROWS=$(awk -F'|' '{s += $2} END {print s + 0}' "$WORK/bundle/fingerprint.txt")
if [ "$TABLES" -eq 0 ]; then echo "Error: the fingerprint lists no tables." >&2; exit 1; fi

cat > "$WORK/bundle/README.txt" <<EOF
Prody — пълен бекъп на базата, $STAMP
Таблици: $TABLES, редове: $ROWS
Не са в бекъпа (няма права за четене): ${NOT_INCLUDED:-няма}

database.dump    pg_dump (custom format) на цялата база
fingerprint.txt  брой редове и контролна сума на всяка таблица
privileges.txt   правата на ролите на API върху всяка таблица и функция
roles.sql        ролите, които дъмпът споменава

Възстановяване: docs/BACKUP-RESTORE.md, раздел „Пълен бекъп“,
или scripts/full-backup/restore.sh.
EOF

# 3. Pack and encrypt. The passphrase goes in through a file descriptor, never
#    on the command line.
tar -C "$WORK/bundle" -cf "$WORK/bundle.tar" database.dump fingerprint.txt privileges.txt roles.sql README.txt
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-mode 3 --s2k-count 65011712 \
  --compress-algo none --output "$OUT/$FILE" "$WORK/bundle.tar" 3<<<"$BACKUP_PASSWORD"

# 4. Decrypt the stored file again and unpack it for the restore test, so what
#    is tested is the file that gets stored, not the plaintext it came from.
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --decrypt --output "$WORK/check.tar" "$OUT/$FILE" 3<<<"$BACKUP_PASSWORD"
if ! cmp -s "$WORK/bundle.tar" "$WORK/check.tar"; then
  echo "Error: the encrypted file does not decrypt to the same bytes." >&2
  exit 1
fi
tar -C "$OUT/check" -xf "$WORK/check.tar"
rm -rf "$WORK"

SIZE=$(stat -c %s "$OUT/$FILE")
{
  echo "FILE=$FILE"
  echo "SIZE=$SIZE"
  echo "TABLES=$TABLES"
  echo "ROWS=$ROWS"
  echo "NOT_INCLUDED=$NOT_INCLUDED"
} > "$OUT/summary.env"

echo "Backup done: $FILE, $(( SIZE / 1024 )) KB, $TABLES tables, $ROWS rows."
if [ -n "$NOT_INCLUDED" ]; then echo "Not included (no read access): $NOT_INCLUDED"; fi
