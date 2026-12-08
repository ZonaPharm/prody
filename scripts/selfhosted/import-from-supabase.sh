#!/bin/bash
# Copy the Prody database from a Supabase project (normally staging) into a
# self-hosted Supabase, e.g. the one on Coolify (supa.blv.bg, server Libra).
#
# Same steps as scripts/refresh-staging.sh, with the source only read from and
# everything written to the target in one transaction:
# public schema (structure + data), the auth users needed to log in, function
# privileges and Storage policies exactly as the source has them, and the
# Storage bucket definitions. Storage FILES are not copied: product_images.url
# keeps pointing at the cloud bucket, so pictures still render.
#
#   SOURCE_DB_URL  one or more space-separated URIs of the source (tried in
#                  order; the first that answers is used). Session pooler URIs
#                  work over IPv4.
#   TARGET_DB_URL  the self-hosted database, as the postgres role.
#   FORCE_IMPORT   "yes" to replace a target that already has Prody's tables.
#                  Without it the script stops, so a container restart never
#                  wipes data entered on the self-hosted copy.
#
# Production is refused as a source unless ALLOW_PRODUCTION_SOURCE=yes, and a
# Supabase cloud database is always refused as the target.
#
# Requires pg_dump/psql 17.

set -euo pipefail

PROD_REF="ocvmqlbfkloskabicxuw"

if [ -z "${SOURCE_DB_URL:-}" ] || [ -z "${TARGET_DB_URL:-}" ]; then
  echo "SOURCE_DB_URL or TARGET_DB_URL not set: nothing to do."
  exit 0
fi

case "$TARGET_DB_URL" in
  *supabase.co*|*supabase.com*)
    echo "REFUSING: TARGET_DB_URL points at a Supabase cloud database." >&2
    exit 1
    ;;
esac

PICKED=""
for url in $SOURCE_DB_URL; do
  case "$url" in
    *"$PROD_REF"*)
      if [ "${ALLOW_PRODUCTION_SOURCE:-}" != "yes" ]; then
        echo "REFUSING: a source points at production; set ALLOW_PRODUCTION_SOURCE=yes to allow." >&2
        exit 1
      fi
      ;;
  esac
  if psql -X "$url" -Atqc 'select 1' >/dev/null 2>&1; then PICKED="$url"; break; fi
  echo "Source not reachable: ${url##*@}"
done
if [ -z "$PICKED" ]; then
  echo "FAILED: no source answered." >&2
  exit 1
fi
SOURCE_DB_URL="$PICKED"
echo "Source: ${SOURCE_DB_URL##*@}"

PG_MAJOR=$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')
if [ "$PG_MAJOR" != "17" ]; then
  echo "Error: pg_dump $PG_MAJOR found; use pg_dump/psql 17." >&2
  exit 1
fi

# Wait for the target: GoTrue and Storage create auth.users and storage.buckets
# on their first start.
for i in $(seq 1 60); do
  if [ "$(psql -X "$TARGET_DB_URL" -Atqc "select count(*) from pg_tables where (schemaname, tablename) in (('auth','users'),('auth','identities'),('storage','buckets'))" 2>/dev/null)" = "3" ]; then
    break
  fi
  [ "$i" = 60 ] && { echo "FAILED: target not ready (auth/storage tables missing)." >&2; exit 1; }
  sleep 5
done

if [ "$(psql -X "$TARGET_DB_URL" -Atqc "select to_regclass('public.stock_batches') is not null")" = "t" ] \
   && [ "${FORCE_IMPORT:-}" != "yes" ]; then
  echo "Target already holds Prody's tables; set FORCE_IMPORT=yes to replace them. Nothing changed."
  exit 0
fi

# -X: ignore ~/.psqlrc, so nothing on the operator's machine (AUTOCOMMIT off,
# say) changes what these statements do.
PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet)

# The dumps hold real data, password hashes included. Owner-only, and
# removed on exit whatever happens.
umask 077
DIR="$(mktemp -d)"
mkdir -p "$DIR"
trap 'rm -rf "$DIR"' EXIT

# Postgres error output can quote the row it failed on (CONTEXT: COPY ...,
# DETAIL: Key (email)=...). In a container log that would put real data
# into the run log, so only the error itself and where it happened are shown.
show_errors() {
  sed -E \
    -e 's/^(CONTEXT:  COPY [^,]+, line [0-9]+).*/\1/' \
    -e 's/^(DETAIL:  ).*/\1(hidden: may contain data)/' \
    -e '/^LINE [0-9]+:/d' -e '/^ +\^$/d' \
    "$1" >&2
}

# Read-only queries against the source go through here.
source_query() {
  "${PSQL[@]}" "$SOURCE_DB_URL" -At "$@"
}

# One line per role per table and function in public, plus one per Storage
# policy, e.g.
#   fn  is_admin() anon=-      tbl sales authenticated=SIUD
# Run against both databases at the end: any difference fails the refresh.
PRIVILEGE_FINGERPRINT_SQL="
select line from (
  select 'fn  ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || r.role || '=' ||
         case when has_function_privilege(r.role, p.oid, 'EXECUTE') then 'X' else '-' end as line
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('supabase_auth_admin')) as r(role)
  where n.nspname = 'public' and p.prokind = 'f'
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'tbl ' || c.relname || ' ' || r.role || '=' ||
         case when has_table_privilege(r.role, c.oid, 'SELECT') then 'S' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'INSERT') then 'I' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'UPDATE') then 'U' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'DELETE') then 'D' else '-' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
  where n.nspname = 'public' and c.relkind = 'r'
  union all
  select 'pol ' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' ' ||
         roles::text || ' using=' || coalesce(qual, '-') || ' check=' || coalesce(with_check, '-')
  from pg_policies where schemaname = 'storage'
) s order by 1;"

echo "==> 1/6  Dumping source schema"
pg_dump "$SOURCE_DB_URL" --schema-only --schema=public \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/schema.sql"

echo "==> 2/6  Dumping source data"
pg_dump "$SOURCE_DB_URL" --data-only --schema=public \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/data.sql"

# Only the two tables Supabase needs to authenticate a user. Copying all of
# auth would drag in sessions and refresh tokens, which are worthless here.
echo "==> 3/6  Dumping auth users"
pg_dump "$SOURCE_DB_URL" --data-only \
  --table='auth.users' --table='auth.identities' \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/auth.sql"

# The dumps run with --no-privileges, so function privileges have to be carried
# across separately. Restored without them, every function would fall back to
# the default of being callable by anyone — which reopens decrement_product_stock
# to anonymous callers, the hole closed in production on 9 November 2026.
# Each function's ACL is reproduced as production has it, roles beyond
# anon/authenticated included: handle_new_user must stay callable by
# supabase_auth_admin, or creating a user in the target fails.
echo "==> 4/6  Reading source privileges"
# Table privileges, the same way: several tables are closed to anon and
# authenticated in the source, and a blanket GRANT ALL would reopen them.
source_query > "$DIR/table-acl.sql" <<'SQL'
select stmt from (
  select c.oid, 0 as ord,
    format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role;', c.relname) as stmt
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
  union all
  select c.oid, 1,
    format('GRANT %s ON TABLE public.%I TO %s;', a.privilege_type, c.relname,
           case when a.grantee = 0 then 'PUBLIC' else quote_ident(r.rolname) end)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  left join pg_roles r on r.oid = a.grantee
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') and c.relacl is not null
    and a.grantee <> c.relowner
    and (a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role', 'supabase_auth_admin', 'postgres'))
) s order by oid, ord, stmt;
SQL

source_query > "$DIR/function-acl.sql" <<'SQL'
select stmt from (
  select p.oid, 0 as ord,
    format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role;',
           p.proname, pg_get_function_identity_arguments(p.oid)) as stmt
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.proacl is not null
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select p.oid, 1,
    format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO %s;',
           p.proname, pg_get_function_identity_arguments(p.oid),
           case when a.grantee = 0 then 'PUBLIC' else quote_ident(r.rolname) end)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(p.proacl) a
  left join pg_roles r on r.oid = a.grantee
  where n.nspname = 'public' and p.prokind = 'f' and p.proacl is not null
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner
) s order by oid, ord, stmt;
SQL

# Storage policies live outside public but call into it (is_admin()), so
# DROP SCHEMA public CASCADE below takes them with it. Rebuilt from production's
# definitions; the ones that do not touch public are rebuilt too, so staging
# ends up with exactly production's set.
echo "==> 5/6  Reading source Storage policies"
source_query > "$DIR/storage-policies.sql" <<'SQL'
select format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
              policyname, schemaname, tablename, permissive, cmd,
              (select string_agg(case when r = 'public' then 'PUBLIC' else quote_ident(r) end, ', ')
                 from unnest(roles) r),
              case when qual is not null then ' USING (' || qual || ')' else '' end,
              case when with_check is not null then ' WITH CHECK (' || with_check || ')' else '' end)
from pg_policies where schemaname = 'storage'
order by tablename, policyname;
SQL
source_query -c "$PRIVILEGE_FINGERPRINT_SQL" > "$DIR/source-privileges.txt"

source_query > "$DIR/buckets.sql" <<'SQL'
select format('INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES (%L, %L, %L, %s, %L) ON CONFLICT (id) DO NOTHING;',
              id, name, public, coalesce(file_size_limit::text, 'NULL'), allowed_mime_types)
from storage.buckets order by id;
SQL

echo "==> 6/6  Loading into the target (one transaction)"
if ! {
  cat <<'SQL'
SET client_min_messages = warning;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO postgres;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
DELETE FROM auth.identities;
DELETE FROM auth.users;
SQL

  # session_replication_role=replica suppresses triggers and FK checks during
  # the load. Without it on_auth_user_created fires while auth.users is being
  # restored and fights with the public.users rows inserted after it.
  echo "SET session_replication_role = replica;"
  grep -v -E '^CREATE SCHEMA "?public"?;' "$DIR/schema.sql"
  echo "SET session_replication_role = replica;"
  cat "$DIR/auth.sql"
  echo "SET session_replication_role = replica;"
  cat "$DIR/data.sql"
  echo "SET session_replication_role = DEFAULT;"
  # The dumps reset search_path to empty; the policy expressions below name
  # public functions unqualified, as production stores them.
  echo "SET search_path = public, extensions;"

  cat <<'SQL'
-- Sequences open, as Supabase sets them. Table privileges follow below,
-- exactly as the source has them (some tables are closed to anon/authenticated).
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
SQL
  cat "$DIR/table-acl.sql"

  # Function privileges, exactly as production has them (step 4).
  cat "$DIR/function-acl.sql"

  # Storage policies, exactly as production has them (step 5).
  cat <<'SQL'
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'storage' LOOP
    EXECUTE format('DROP POLICY %I ON storage.%I', p.policyname, p.tablename);
  END LOOP;
END $$;
SQL
  cat "$DIR/storage-policies.sql"
  cat "$DIR/buckets.sql"

  cat <<'SQL'
-- pg_dump only covers the public schema, so this auth trigger is not carried
-- over. Without it a newly signed-up user gets no public.users row.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- The copy must not mail real people. The copied settings carry production's
-- SMTP password and recipient list, so a report sent from a preview deploy
-- would reach them. Clearing both stops every outgoing message.
UPDATE public.email_settings SET smtp_pass = NULL, recipients = '[]'::jsonb;
-- The same for the error alerts (migration 20261117_app_errors), when production has them.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'email_settings' AND column_name = 'error_alert_to') THEN
    EXECUTE $q$UPDATE public.email_settings SET error_alert_to = '[]'::jsonb$q$;
  END IF;
END
$do$;
-- Nor post to the real Discord channel (migration 20261219_discord_alerts).
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'discord_settings' AND column_name = 'webhook_url') THEN
    EXECUTE $q$UPDATE public.discord_settings SET webhook_url = NULL$q$;
  END IF;
END
$do$;
-- Nor print real fiscal receipts: a till opened on this copy in a store would
-- reach that store's real fiscal device through its bridge.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'fiscal_devices' AND column_name = 'is_active') THEN
    EXECUTE $q$UPDATE public.fiscal_devices SET is_active = false$q$;
  END IF;
END
$do$;

-- PostgREST caches the schema. Dropping it invalidates that cache, and until
-- it reloads every request fails with PGRST205, which the app surfaces as an
-- endless redirect back to /login. Delivered when the transaction commits.
NOTIFY pgrst, 'reload schema';
SQL
} | "${PSQL[@]}" --single-transaction "$TARGET_DB_URL" > /dev/null 2> "$DIR/load.err"; then
  show_errors "$DIR/load.err"
  echo "FAILED: nothing was changed in the target (the load runs as one transaction)." >&2
  exit 1
fi

echo
echo "Checking target privileges and Storage policies against the source..."
"${PSQL[@]}" "$TARGET_DB_URL" -At -c "$PRIVILEGE_FINGERPRINT_SQL" > "$DIR/target-privileges.txt"
if ! diff -u "$DIR/source-privileges.txt" "$DIR/target-privileges.txt"; then
  echo "FAILED: target privileges differ from the source (lines above: - source, + target)." >&2
  echo "The data is in place, but do not test permissions on the target until this is fixed." >&2
  exit 1
fi
echo "Privileges match: $(wc -l < "$DIR/source-privileges.txt" | tr -d ' ') checks."

echo
echo "Done. The target mirrors the source as of $(date -u +'%Y-%m-%d %H:%M UTC')."
COUNTS_SQL="select 'products', count(*) from public.products
  union all select 'sales', count(*) from public.sales
  union all select 'sales today', count(*) from public.sales where sale_date = current_date
  union all select 'stock_batches', count(*) from public.stock_batches
  union all select 'users', count(*) from public.users
  union all select 'auth users', count(*) from auth.users"
echo "source:"; source_query -F ': ' -c "$COUNTS_SQL" | sed 's/^/  /'
echo "target:";    "${PSQL[@]}" "$TARGET_DB_URL" -At -F ': ' -c "$COUNTS_SQL" | sed 's/^/  /'
