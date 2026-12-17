#!/bin/bash
# Refresh the Prody staging database from production.
#
# Run by the "Обнови staging от продукшън" GitHub Action
# (.github/workflows/refresh-staging.yml); it can also be run by hand.
#
# Copies: the public schema (structure and data), the auth users needed to log
# in, the exact privileges production gives each role on tables and functions,
# and production's Storage policies. The photos (Storage files) are copied by
# scripts/refresh-staging-photos.sh, which the GitHub Action runs after this.
#
# Production is only ever read from. Everything that writes goes to staging,
# inside one transaction: if any step fails, staging is left as it was.
#
# Kept from staging (read from it before the swap, put back inside the same
# transaction):
#   - accounts that only staging has (test logins): auth.users, auth.identities
#     and their public.users rows;
#   - the settings tables in KEEP_STAGING_TABLES (staging's own values).
# Everything else that only staging had (test data in public) is lost.
# Its migration history (supabase_migrations) is left alone.
#
# Optional:
#   EXTRA_MIGRATIONS_DIR  .sql files (migrations of open pull requests) run in
#                         name order after the copy, in the same transaction.
#                         Top-level BEGIN;/COMMIT; lines are taken out; any other
#                         transaction control in them stops the refresh.
#   DRY_RUN=1             does everything, then rolls back: staging is unchanged.
#
# Staging must not reach real people or devices, so after the copy it gets:
# no SMTP password or recipients, no Discord webhook, every fiscal device off,
# the mailbox reader and the automatic shop stock sync off (unless staging's own
# settings say otherwise for those two).
#
# By hand, copy both URIs from the Supabase dashboard (project > Connect >
# Session pooler; the pooler works over IPv4, the direct host may not):
#   read -rsp 'Production DB URI: ' PROD_DB_URL && echo && export PROD_DB_URL
#   read -rsp 'Staging DB URI: '    STAGING_DB_URL && echo && export STAGING_DB_URL
#   ./scripts/refresh-staging.sh
#
# Requires pg_dump/psql 17 (both projects run Postgres 17).

set -euo pipefail

PROD_REF="ocvmqlbfkloskabicxuw"
STAGING_REF="ruhhsixmqusnpiajkbxe"

if [ -z "${PROD_DB_URL:-}" ] || [ -z "${STAGING_DB_URL:-}" ]; then
  echo "Error: PROD_DB_URL and STAGING_DB_URL must both be set." >&2
  exit 1
fi

# Safety rails: this script drops and recreates the target's public schema.
# It must never be able to run against production.
case "$STAGING_DB_URL" in
  *"$PROD_REF"*)
    echo "REFUSING: STAGING_DB_URL points at production ($PROD_REF)." >&2
    exit 1
    ;;
  *"$STAGING_REF"*) ;;
  *)
    echo "REFUSING: STAGING_DB_URL does not point at the staging project ($STAGING_REF)." >&2
    exit 1
    ;;
esac

case "$PROD_DB_URL" in
  *"$STAGING_REF"*)
    echo "REFUSING: PROD_DB_URL points at staging ($STAGING_REF); are the two swapped?" >&2
    exit 1
    ;;
  *"$PROD_REF"*) ;;
  *)
    echo "REFUSING: PROD_DB_URL does not point at production ($PROD_REF)." >&2
    exit 1
    ;;
esac

PG_MAJOR=$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')
if [ "$PG_MAJOR" != "17" ]; then
  echo "Error: pg_dump $PG_MAJOR found; use pg_dump/psql 17 to match both servers." >&2
  exit 1
fi

# -X: ignore ~/.psqlrc, so nothing on the operator's machine (AUTOCOMMIT off,
# say) changes what these statements do.
PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet)

DRY_RUN="${DRY_RUN:-0}"
# Settings that staging keeps as its own (mailbox and shop sync settings are
# tested there with their own values).
KEEP_STAGING_TABLES="${KEEP_STAGING_TABLES:-public.inbox_settings public.shop_stock_settings}"

if [ -n "${EXTRA_MIGRATIONS_DIR:-}" ] && [ ! -d "$EXTRA_MIGRATIONS_DIR" ]; then
  echo "Error: EXTRA_MIGRATIONS_DIR=$EXTRA_MIGRATIONS_DIR is not a directory." >&2
  exit 1
fi

# The dumps hold production data, password hashes included. Owner-only, and
# removed on exit whatever happens.
umask 077
DIR="$(cd "$(dirname "$0")/.." && pwd)/.clone-tmp"
mkdir -p "$DIR"
trap 'rm -rf "$DIR"' EXIT

# Postgres error output can quote the row it failed on (CONTEXT: COPY ...,
# DETAIL: Key (email)=...). In a GitHub Action that would put production data
# into the run log, so only the error itself and where it happened are shown.
show_errors() {
  sed -E \
    -e 's/^(CONTEXT:  COPY [^,]+, line [0-9]+).*/\1/' \
    -e 's/^(DETAIL:  ).*/\1(hidden: may contain data)/' \
    -e '/^LINE [0-9]+:/d' -e '/^ +\^$/d' \
    "$1" >&2
}

# Read-only queries against production go through here.
prod_query() {
  "${PSQL[@]}" "$PROD_DB_URL" -At "$@"
}

# One line per role per table and function in public, plus one per Storage
# policy, e.g.
#   fn  is_admin() anon=-      tbl sales authenticated=SIUD
# Run against both databases at the end: any difference fails the refresh.
PRIVILEGE_FINGERPRINT_BODY="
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
) s"
PRIVILEGE_FINGERPRINT_SQL="$PRIVILEGE_FINGERPRINT_BODY order by 1;"

# Read-only queries against staging (before the swap) go through here.
staging_query() {
  "${PSQL[@]}" "$STAGING_DB_URL" -At "$@"
}

# A dollar-quote tag that does not occur in the given file, so its content can
# be embedded in SQL as a literal.
dollar_tag() {
  local tag
  while :; do
    tag="\$rows_$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')\$"
    grep -qF -- "$tag" "$1" || { echo "$tag"; return; }
  done
}

echo "==> 1/8  Dumping production schema"
pg_dump "$PROD_DB_URL" --schema-only --schema=public \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/schema.sql"

echo "==> 2/8  Dumping production data"
pg_dump "$PROD_DB_URL" --data-only --schema=public \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/data.sql"

# Only the two tables Supabase needs to authenticate a user. Copying all of
# auth would drag in sessions and refresh tokens, which are worthless here.
echo "==> 3/8  Dumping auth users"
pg_dump "$PROD_DB_URL" --data-only \
  --table='auth.users' --table='auth.identities' \
  --no-owner --no-privileges --quote-all-identifiers > "$DIR/auth.sql"

# The dumps run with --no-privileges, so function privileges have to be carried
# across separately. Restored without them, every function would fall back to
# the default of being callable by anyone — which reopens decrement_product_stock
# to anonymous callers, the hole closed in production on 9 November 2026.
# Each function's ACL is reproduced as production has it, roles beyond
# anon/authenticated included: handle_new_user must stay callable by
# supabase_auth_admin, or creating a user in staging fails.
echo "==> 4/8  Reading production privileges"
prod_query > "$DIR/function-acl.sql" <<'SQL'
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
echo "==> 5/8  Reading production Storage policies"
prod_query > "$DIR/storage-policies.sql" <<'SQL'
select format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
              policyname, schemaname, tablename, permissive, cmd,
              (select string_agg(case when r = 'public' then 'PUBLIC' else quote_ident(r) end, ', ')
                 from unnest(roles) r),
              case when qual is not null then ' USING (' || qual || ')' else '' end,
              case when with_check is not null then ' WITH CHECK (' || with_check || ')' else '' end)
from pg_policies where schemaname = 'storage'
order by tablename, policyname;
SQL
prod_query -c "$PRIVILEGE_FINGERPRINT_SQL" > "$DIR/prod-privileges.txt"

# What staging keeps. Accounts: those whose id and e-mail production does not
# have (staging's test logins). Read-only; nothing in staging changes here.
echo "==> 6/8  Reading what staging keeps (test accounts, own settings)"
prod_query -c "select coalesce(json_agg(json_build_object('id', id::text, 'email', lower(email))), '[]') from auth.users" \
  > "$DIR/prod-accounts.json"
STAGING_ONLY_USERS="
  select u.id from auth.users u
  where not exists (select 1 from json_array_elements(:'prod'::json) p
                    where p->>'id' = u.id::text or p->>'email' = lower(u.email))"
staging_query -v prod="$(cat "$DIR/prod-accounts.json")" > "$DIR/keep-auth-users.json" <<SQL
select coalesce(json_agg(u), '[]') from auth.users u where u.id in ($STAGING_ONLY_USERS);
SQL
staging_query -v prod="$(cat "$DIR/prod-accounts.json")" > "$DIR/keep-auth-identities.json" <<SQL
select coalesce(json_agg(i), '[]') from auth.identities i where i.user_id in ($STAGING_ONLY_USERS);
SQL
staging_query -v prod="$(cat "$DIR/prod-accounts.json")" > "$DIR/keep-users.json" <<SQL
select coalesce(json_agg(u), '[]') from public.users u where u.id in ($STAGING_ONLY_USERS);
SQL
staging_query -v prod="$(cat "$DIR/prod-accounts.json")" > "$DIR/keep-emails.txt" <<SQL
select coalesce(string_agg(u.email, ', ' order by u.email), '-') from auth.users u where u.id in ($STAGING_ONLY_USERS);
SQL
echo "    Staging-only accounts kept: $(cat "$DIR/keep-emails.txt")"

: > "$DIR/keep-tables.txt"
for t in $KEEP_STAGING_TABLES; do
  if [ "$(staging_query -c "select to_regclass('$t') is not null")" = "t" ]; then
    f="$DIR/keep-table-$(echo "$t" | tr -c 'a-z0-9_\n' '_').json"
    staging_query -c "select coalesce(json_agg(t), '[]') from $t t" > "$f"
    echo "$t $f" >> "$DIR/keep-tables.txt"
    echo "    Staging settings kept: $t"
  fi
done

# Migrations of open pull requests, in name order. Their own BEGIN/COMMIT are
# removed (they would end the one transaction early) and anything else that
# cannot run inside a transaction stops the refresh here, before staging is
# touched: see scripts/refresh-staging-migration.py.
: > "$DIR/extra.sql"
if [ -n "${EXTRA_MIGRATIONS_DIR:-}" ]; then
  echo "==> 7/8  Preparing migrations to re-apply"
  while IFS= read -r -d '' f; do
    name=$(basename "$f")
    if ! body=$(python3 -I "$(dirname "$0")/refresh-staging-migration.py" "$f"); then
      echo "REFUSING: $name cannot run inside the one refresh transaction (see above)." >&2
      exit 1
    fi
    echo "    $name"
    {
      echo "-- ==== $name"
      echo "SET search_path = public, extensions;"
      printf '%s\n' "$body"
      echo ";"
    } >> "$DIR/extra.sql"
  done < <(find "$EXTRA_MIGRATIONS_DIR" -maxdepth 1 -type f -name '*.sql' -print0 | sort -z)
else
  echo "==> 7/8  No migrations to re-apply"
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "==> 8/8  Replacing staging (one transaction) - DRY RUN: rolled back at the end"
else
  echo "==> 8/8  Replacing staging (one transaction)"
fi
PROD_FP_TAG=$(dollar_tag "$DIR/prod-privileges.txt")
if ! {
  cat <<'SQL'
SET client_min_messages = warning;
BEGIN;
-- Marks this transaction. Checked again before COMMIT: if anything ended it
-- early, the check runs outside it and stops the script.
SELECT set_config('prody.refresh_txid', txid_current()::text, true);
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO postgres;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
DELETE FROM auth.identities;
DELETE FROM auth.users;

-- Puts rows (a JSON array, as json_agg gives them) back into a table, using
-- only the columns the rows have and the table still has. Generated columns
-- are left to the table. Lives in pg_temp: gone when the session ends.
CREATE FUNCTION pg_temp.put_rows(tbl text, rows json, replace boolean) RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE cols text; n integer;
BEGIN
  IF to_regclass(tbl) IS NULL OR json_array_length(rows) = 0 THEN RETURN 0; END IF;
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
  FROM pg_attribute a
  WHERE a.attrelid = to_regclass(tbl) AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attgenerated = '' AND (rows->0)::jsonb ? a.attname;
  IF replace THEN EXECUTE format('DELETE FROM %s', to_regclass(tbl)); END IF;
  EXECUTE format('INSERT INTO %1$s (%2$s) OVERRIDING SYSTEM VALUE SELECT %2$s FROM json_populate_recordset(NULL::%1$s, $1)',
                 to_regclass(tbl), cols) USING rows;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $fn$;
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

  # Staging's own test accounts, still with triggers off.
  for pair in "auth.users:keep-auth-users" "auth.identities:keep-auth-identities" "public.users:keep-users"; do
    tbl=${pair%%:*}; f="$DIR/${pair#*:}.json"; tag=$(dollar_tag "$f")
    echo "SELECT pg_temp.put_rows('$tbl', ${tag}$(cat "$f")${tag}::json, false);"
  done
  echo "SET session_replication_role = DEFAULT;"
  # The dumps reset search_path to empty; the policy expressions below name
  # public functions unqualified, as production stores them.
  echo "SET search_path = public, extensions;"
  cat <<'SQL'
-- A kept test account whose store production does not have: no store.
UPDATE public.users SET store_id = NULL
WHERE store_id IS NOT NULL AND store_id NOT IN (SELECT id FROM public.stores);

-- Table privileges: open, as Supabase sets them; RLS does the access control.
-- Checked against production by the fingerprint below.
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
SQL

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

  cat <<'SQL'
-- pg_dump only covers the public schema, so this auth trigger is not carried
-- over. Without it a newly signed-up user gets no public.users row.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
SQL

  # Privileges and Storage policies must now be exactly production's. Checked
  # here, before the pull request migrations change anything, so a difference
  # stops the refresh and staging stays as it was. Only object names and role
  # letters are printed, never data.
  echo "CREATE TEMP TABLE prod_fp (line text) ON COMMIT DROP;"
  echo "INSERT INTO prod_fp SELECT unnest(string_to_array(${PROD_FP_TAG}$(cat "$DIR/prod-privileges.txt")${PROD_FP_TAG}, E'\\n'));"
  echo "CREATE TEMP TABLE staging_fp ON COMMIT DROP AS $PRIVILEGE_FINGERPRINT_BODY;"
  cat <<'SQL'
DO $$
DECLARE missing text; extra text; total integer;
BEGIN
  SELECT string_agg(line, E'\n') INTO missing FROM (SELECT line FROM prod_fp EXCEPT SELECT line FROM staging_fp ORDER BY 1 LIMIT 20) m;
  SELECT string_agg(line, E'\n') INTO extra FROM (SELECT line FROM staging_fp EXCEPT SELECT line FROM prod_fp ORDER BY 1 LIMIT 20) e;
  IF missing IS NOT NULL OR extra IS NOT NULL THEN
    RAISE EXCEPTION E'staging privileges differ from production.\nOnly in production:\n%\nOnly in staging:\n%',
      coalesce(missing, '-'), coalesce(extra, '-');
  END IF;
  SELECT count(*) INTO total FROM prod_fp;
  RAISE WARNING 'Privileges match production: % checks.', total;
END $$;
SQL

  # Migrations of open pull requests (step 7).
  cat "$DIR/extra.sql"
  echo "SET session_replication_role = DEFAULT;"
  echo "SET search_path = public, extensions;"

  # Staging keeps its own values for these settings (step 6).
  while read -r tbl f; do
    [ -n "$tbl" ] || continue
    tag=$(dollar_tag "$f")
    echo "SELECT pg_temp.put_rows('$tbl', ${tag}$(cat "$f")${tag}::json, true);"
  done < "$DIR/keep-tables.txt"

  cat <<'SQL'
-- Staging must not reach real people or devices. The copied settings carry
-- production's SMTP password and recipients, Discord webhook and fiscal devices.
DO $do$
BEGIN
  UPDATE public.email_settings SET smtp_pass = NULL, recipients = '[]'::jsonb;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'email_settings' AND column_name = 'error_alert_to') THEN
    EXECUTE $q$UPDATE public.email_settings SET error_alert_to = '[]'::jsonb$q$;
  END IF;
  IF to_regclass('public.discord_settings') IS NOT NULL THEN
    EXECUTE $q$UPDATE public.discord_settings SET webhook_url = NULL$q$;
  END IF;
  -- A sale in staging must never print a real receipt in a store.
  IF to_regclass('public.fiscal_devices') IS NOT NULL THEN
    EXECUTE $q$UPDATE public.fiscal_devices SET is_active = false$q$;
  END IF;
END
$do$;
SQL
  # Mailbox reader and automatic shop sync: off, unless staging's own settings
  # were kept above (those are staging's choice).
  if ! grep -q '^public.inbox_settings ' "$DIR/keep-tables.txt"; then
    echo "DO \$\$ BEGIN IF to_regclass('public.inbox_settings') IS NOT NULL THEN EXECUTE 'UPDATE public.inbox_settings SET enabled = false'; END IF; END \$\$;"
  fi
  if ! grep -q '^public.shop_stock_settings ' "$DIR/keep-tables.txt"; then
    echo "DO \$\$ BEGIN IF to_regclass('public.shop_stock_settings') IS NOT NULL THEN EXECUTE 'UPDATE public.shop_stock_settings SET auto_enabled = false'; END IF; END \$\$;"
  fi

  cat <<'SQL'
-- PostgREST caches the schema. Dropping it invalidates that cache, and until
-- it reloads every request fails with PGRST205, which the app surfaces as an
-- endless redirect back to /login. Delivered when the transaction commits.
NOTIFY pgrst, 'reload schema';

-- Still the transaction that began at the top?
DO $$
BEGIN
  IF current_setting('prody.refresh_txid', true) IS DISTINCT FROM txid_current()::text THEN
    RAISE EXCEPTION 'REFRESH SPLIT: the transaction was ended early, staging may be partly changed; run the refresh again';
  END IF;
END $$;
SQL
  if [ "$DRY_RUN" = "1" ]; then
    echo "ROLLBACK;"
  else
    echo "COMMIT;"
  fi
} | "${PSQL[@]}" "$STAGING_DB_URL" > /dev/null 2> "$DIR/load.err"; then
  show_errors "$DIR/load.err"
  if grep -q 'REFRESH SPLIT' "$DIR/load.err"; then
    echo "FAILED: staging may be partly changed. Run the refresh again." >&2
  else
    echo "FAILED: nothing was changed in staging (the load runs as one transaction)." >&2
  fi
  exit 1
fi
grep -E '^(WARNING|psql:.*WARNING):?.*Privileges match' "$DIR/load.err" | sed -E 's/^.*WARNING: +/    /' || true

if [ "$DRY_RUN" = "1" ]; then
  echo
  echo "DRY RUN OK: everything above ran in staging and was rolled back. Staging is unchanged."
  exit 0
fi

echo
echo "Done. Staging mirrors production as of $(date -u +'%Y-%m-%d %H:%M UTC')."
COUNTS_SQL="select 'products', count(*) from public.products
  union all select 'sales', count(*) from public.sales
  union all select 'sales today', count(*) from public.sales where sale_date = current_date
  union all select 'stock_batches', count(*) from public.stock_batches
  union all select 'users', count(*) from public.users
  union all select 'auth users', count(*) from auth.users"
echo "production:"; prod_query -F ': ' -c "$COUNTS_SQL" | sed 's/^/  /'
echo "staging:";    "${PSQL[@]}" "$STAGING_DB_URL" -At -F ': ' -c "$COUNTS_SQL" | sed 's/^/  /'
