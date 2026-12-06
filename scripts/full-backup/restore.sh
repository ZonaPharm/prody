#!/bin/bash
# Restores a full Prody backup (prody-full-*.tar.gpg) into an EMPTY Supabase
# project: the way back if the production project is lost or broken.
#
#   BACKUP_PASSWORD=… TARGET_DB_URL=… TARGET_REF=<project ref> \
#     scripts/full-backup/restore.sh prody-full-….tar.gpg
#
# TARGET_DB_URL  Session pooler URI of the NEW project (Connect > Session pooler).
# TARGET_REF     that project's ref, typed again as a check that the URL is the
#                one you mean.
#
# What comes back: every schema of the app (public, before_release, …) with its
# tables, data, functions, policies, triggers and privileges; the rows of the
# Supabase schemas the project already has (auth: accounts and passwords;
# storage: buckets and the file list) plus the app's own triggers and policies
# on them (on_auth_user_created, the Storage policies).
# What does not: Storage FILES (the photos) live outside the database; Supabase
# internal bookkeeping (auth/storage migration lists, realtime, vault).
#
# Refuses a target whose public schema already has tables, so it can never
# overwrite a working database. Everything happens in one transaction: on any
# error nothing is changed.
#
# Needs pg_restore/psql 17 and gpg.

set -euo pipefail

FILE="${1:?usage: restore.sh <prody-full-….tar.gpg>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

for v in BACKUP_PASSWORD TARGET_DB_URL TARGET_REF; do
  if [ -z "${!v:-}" ]; then echo "Error: $v is not set." >&2; exit 1; fi
done
case "$TARGET_DB_URL" in
  *"$TARGET_REF"*) ;;
  *) echo "REFUSING: TARGET_DB_URL does not contain TARGET_REF ($TARGET_REF)." >&2; exit 1 ;;
esac

PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet)
umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "==> Decrypting $FILE"
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --decrypt --output "$WORK/bundle.tar" "$FILE" 3<<<"$BACKUP_PASSWORD"
tar -C "$WORK" -xf "$WORK/bundle.tar"
rm "$WORK/bundle.tar"
DUMP="$WORK/database.dump"

echo "==> Checking the target"
TABLES_IN_PUBLIC=$("${PSQL[@]}" "$TARGET_DB_URL" -At -c \
  "select count(*) from pg_tables where schemaname = 'public'")
if [ "$TABLES_IN_PUBLIC" != "0" ]; then
  echo "REFUSING: the target already has $TABLES_IN_PUBLIC tables in public. Restore only into an empty project." >&2
  exit 1
fi

# What the target already has. A schema it has (other than public) belongs to
# Supabase there: only its rows are restored, never its structure.
"${PSQL[@]}" "$TARGET_DB_URL" -At -c \
  "select nspname from pg_namespace where nspname <> 'public' and nspname !~ '^pg_' and nspname <> 'information_schema'" \
  > "$WORK/target-schemas.txt"
"${PSQL[@]}" "$TARGET_DB_URL" -At -c \
  "select n.nspname || ' ' || c.relname || ' ' || t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
     join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal
   union all select schemaname || ' ' || tablename || ' ' || policyname from pg_policies
   union all select '- - ' || evtname from pg_event_trigger
   union all select '- - ' || pubname from pg_publication" \
  > "$WORK/target-objects.txt"
"${PSQL[@]}" "$TARGET_DB_URL" -At -c \
  "select n.nspname || ' ' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where (c.relkind = 'r' and has_table_privilege(c.oid, 'INSERT'))
      or (c.relkind = 'S' and has_sequence_privilege(c.oid, 'UPDATE'))" \
  > "$WORK/target-relations.txt"

# (Only tables it may write to: rows for any other table are left out, and the
# check at the end fails if that loses anything.)

# Rows that belong to the new project, not to us: which migrations its
# services ran, realtime's state, and vault secrets (encrypted with the old
# project's key, unreadable anywhere else).
SKIP_DATA_RE='^(auth schema_migrations|storage migrations|realtime .*|_realtime .*|vault .*|supabase_functions .*|net .*|pgsodium .*|cron .*)$'

echo "==> Choosing what to restore"
pg_restore --list "$DUMP" > "$WORK/toc.txt"
awk -v schemas="$WORK/target-schemas.txt" -v objects="$WORK/target-objects.txt" \
    -v relations="$WORK/target-relations.txt" -v skip="$SKIP_DATA_RE" -v aclout="$WORK/toc-acl.txt" -f "$HERE/toc-filter.awk" \
  "$WORK/toc.txt" > "$WORK/toc-restore.txt"

echo "==> Restoring (one transaction)"
# replica: no triggers and no foreign key checks while the rows go in, so
# auth.users and public.users can load in any order and on_auth_user_created
# does not fire for accounts that already have their public.users row.
# Supabase lets postgres SET it inside a session, not at connection start, so
# pg_restore writes SQL and psql runs it after the SET, in one transaction.
MANAGED_ARRAY="array[$(sed "s/.*/'&'/" "$WORK/target-schemas.txt" | paste -sd, -)]::text[]"
if ! { echo "SET session_replication_role = replica;"
       pg_restore --no-owner --use-list="$WORK/toc-restore.txt" --file=- "$DUMP"
       # The new project grants anon, authenticated and service_role everything
       # on each object created in public (its default privileges), while the
       # backup only lists the grants that differ from Postgres' own default.
       # Clear the API roles' grants on the app's objects, so the privileges
       # step below leaves exactly what the backup had.
       cat <<SQL
RESET session_replication_role;
DO \$do\$
DECLARE o record;
BEGIN
  FOR o IN
    SELECT format('%I.%I', n.nspname, c.relname) AS obj, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND n.nspname <> ALL ($MANAGED_ARRAY) AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON %s %s FROM anon, authenticated, service_role',
                   CASE WHEN o.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, o.obj);
  END LOOP;
  FOR o IN
    SELECT p.oid::regprocedure AS obj, p.prokind
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname <> ALL ($MANAGED_ARRAY) AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE ALL ON %s %s FROM anon, authenticated, service_role',
                   CASE WHEN o.prokind = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, o.obj);
  END LOOP;
END
\$do\$;
SQL
     } | "${PSQL[@]}" --single-transaction "$TARGET_DB_URL" > /dev/null 2> "$WORK/restore.err"; then
  sed -E -e 's/^(.*CONTEXT:  COPY [^,]+, line [0-9]+).*/\1/' \
         -e 's/^(.*DETAIL:  ).*/\1(hidden: may contain data)/' "$WORK/restore.err" >&2
  echo "FAILED: nothing was changed in the target (one transaction)." >&2
  exit 1
fi
# Privileges, statement by statement. Some name objects the new project's
# extensions already own (pg_trgm's functions) and fail harmlessly; whether
# the result is right is checked below, object by object, against the backup.
echo "==> Privileges"
if [ -s "$WORK/toc-acl.txt" ]; then
  pg_restore --no-owner --use-list="$WORK/toc-acl.txt" --file=- "$DUMP" \
    | psql -X --quiet "$TARGET_DB_URL" > /dev/null 2> "$WORK/acl.err" || true
fi
"${PSQL[@]}" "$TARGET_DB_URL" -c "NOTIFY pgrst, 'reload schema'"

echo "==> Checking every restored table against the backup"
"${PSQL[@]}" "$TARGET_DB_URL" -f "$HERE/fingerprint.sql" > "$WORK/restored.txt"
# The app's schemas must match exactly (rows and checksum). In the Supabase
# schemas the new project may have newer columns, so only the row count is
# compared there.
awk -F'|' -v schemas="$WORK/target-schemas.txt" -v skip="$SKIP_DATA_RE" '
  BEGIN { while ((getline l < schemas) > 0) managed[l] = 1 }
  FNR == NR { split($1, p, "."); key = p[1] " " p[2]; if (key ~ skip) next
              want[$1] = (p[1] in managed) ? $2 : $2 ":" $3; next }
  { split($1, p, "."); got[$1] = (p[1] in managed) ? $2 : $2 ":" $3 }
  END {
    bad = 0
    for (t in want) if (want[t] != got[t]) { print "  " t > "/dev/stderr"; bad++ }
    if (bad) { print "FAILED: " bad " tables differ from the backup (listed above)." > "/dev/stderr"; exit 1 }
    print "Restore checked: " length(want) " tables match the backup."
  }' "$WORK/fingerprint.txt" "$WORK/restored.txt"


echo "==> Checking privileges against the backup"
"${PSQL[@]}" "$TARGET_DB_URL" -f "$HERE/privileges.sql" > "$WORK/privileges-restored.txt"
# Only the schemas restored with their structure; the Supabase schemas are the
# new project's own.
keep_app() { awk -F'|' -v schemas="$WORK/target-schemas.txt" \
  'BEGIN { while ((getline l < schemas) > 0) managed[l] = 1 } !($1 in managed)' "$1" | sort; }
if ! diff <(keep_app "$WORK/privileges.txt") <(keep_app "$WORK/privileges-restored.txt") > "$WORK/privileges.diff"; then
  sed 's/^/  /' "$WORK/privileges.diff" >&2
  echo "FAILED: privileges differ from the backup (< backup, > restored). The data is restored;" >&2
  echo "fix these grants before pointing the app at this project." >&2
  exit 1
fi
echo "Privileges match: $(keep_app "$WORK/privileges.txt" | wc -l | tr -d ' ') checks."

echo
echo "Done. Next: copy the Storage files (photos), point the app's env vars at the"
echo "new project (NEXT_PUBLIC_SUPABASE_URL, keys) and redeploy. See docs/BACKUP-RESTORE.md."
