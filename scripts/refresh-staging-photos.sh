#!/bin/bash
# Copies production's photos (the files in its public Storage buckets) into
# staging's Storage, so staging shows the same pictures. The app serves photos
# through /api/images, which reads them from its own Supabase project: with an
# empty staging bucket every photo in staging is broken.
#
# Run by the "Обнови staging от продукшън" GitHub Action after
# scripts/refresh-staging.sh.
#
#   PROD_DB_URL=… STAGING_DB_URL=… STAGING_SERVICE_ROLE_KEY=… scripts/refresh-staging-photos.sh
#
# Production is only read: the file list from storage.objects, the files from
# their public URLs (the same ones any browser loads). Staging gets every file
# it lacks or has with another size; a missing public bucket is created. Files
# that only staging has are left alone. DRY_RUN=1 only counts.

set -euo pipefail

PROD_REF="ocvmqlbfkloskabicxuw"
STAGING_REF="ruhhsixmqusnpiajkbxe"
PROD_BASE="https://$PROD_REF.supabase.co"
STAGING_BASE="https://$STAGING_REF.supabase.co"

for v in PROD_DB_URL STAGING_DB_URL; do
  if [ -z "${!v:-}" ]; then echo "Error: $v is not set." >&2; exit 1; fi
done
case "$STAGING_DB_URL" in *"$STAGING_REF"*) ;; *) echo "REFUSING: STAGING_DB_URL is not staging ($STAGING_REF)." >&2; exit 1 ;; esac
case "$PROD_DB_URL" in *"$PROD_REF"*) ;; *) echo "REFUSING: PROD_DB_URL is not production ($PROD_REF)." >&2; exit 1 ;; esac

DRY_RUN="${DRY_RUN:-0}"
if [ "$DRY_RUN" != "1" ] && [ -z "${STAGING_SERVICE_ROLE_KEY:-}" ]; then
  echo "Error: STAGING_SERVICE_ROLE_KEY is not set (Supabase > staging > Project Settings > API Keys)." >&2
  exit 1
fi

PSQL=(psql -X -v ON_ERROR_STOP=1 --quiet -At -F $'\x1f')

umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"

LIST_SQL="select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, -1),
                 coalesce(o.metadata->>'mimetype', 'application/octet-stream')
          from storage.objects o join storage.buckets b on b.id = o.bucket_id
          where b.public and o.name not like '%/.emptyFolderPlaceholder' and o.name <> '.emptyFolderPlaceholder'
          order by 1, 2"
"${PSQL[@]}" "$PROD_DB_URL" -c "$LIST_SQL" > prod.txt
"${PSQL[@]}" "$STAGING_DB_URL" -c \
  "select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, -1) from storage.objects o" > staging.txt
"${PSQL[@]}" "$PROD_DB_URL" -c "select id from storage.buckets where public order by 1" > prod-buckets.txt
"${PSQL[@]}" "$STAGING_DB_URL" -c "select id from storage.buckets order by 1" > staging-buckets.txt

python3 -I - "$PROD_BASE" > todo.txt <<'PY'
import sys, urllib.parse
base = sys.argv[1]
have = {}
for line in open('staging.txt', encoding='utf-8'):
    b, n, size = line.rstrip('\n').split('\x1f')
    have[(b, n)] = int(size)
for line in open('prod.txt', encoding='utf-8'):
    b, n, size, mime = line.rstrip('\n').split('\x1f')
    if (b, n) in have and (int(size) == -1 or have[(b, n)] == int(size)):
        continue
    path = urllib.parse.quote(b) + '/' + urllib.parse.quote(n, safe='/')
    print(f'{base}/storage/v1/object/public/{path}\x1f{path}\x1f{size}\x1f{mime}')
PY

TOTAL=$(wc -l < prod.txt | tr -d ' ')
TODO=$(wc -l < todo.txt | tr -d ' ')
MISSING_BUCKETS=$(comm -23 prod-buckets.txt staging-buckets.txt | tr '\n' ' ')
echo "Photos in production: $TOTAL; missing or different in staging: $TODO."
[ -z "$MISSING_BUCKETS" ] || echo "Public buckets staging lacks: $MISSING_BUCKETS"

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY RUN: nothing copied."
  exit 0
fi

# The new secret keys (sb_secret_…) go in apikey only; the older JWT keys also
# as the bearer token.
AUTH=(-H "apikey: $STAGING_SERVICE_ROLE_KEY")
case "$STAGING_SERVICE_ROLE_KEY" in eyJ*) AUTH+=(-H "Authorization: Bearer $STAGING_SERVICE_ROLE_KEY") ;; esac

for b in $MISSING_BUCKETS; do
  curl -fsS -X POST "${AUTH[@]}" -H 'Content-Type: application/json' \
    -d "{\"id\":\"$b\",\"name\":\"$b\",\"public\":true}" "$STAGING_BASE/storage/v1/bucket" > /dev/null
  echo "Created public bucket in staging: $b"
done

if [ "$TODO" -gt 0 ]; then
  export STAGING_BASE
  # Headers for the upload, one per line, read by each worker (keeps the key
  # out of the process list).
  printf '%s\n' "${AUTH[@]}" | grep -v '^-H$' > headers.txt
  : > failed.txt
  tr '\n' '\0' < todo.txt | xargs -0 -P 8 -n 1 bash -c '
    IFS=$'"'"'\x1f'"'"' read -r url path size mime <<< "$1"
    f=$(mktemp -p .)
    if ! curl -fsS --retry 3 --retry-delay 2 -o "$f" "$url"; then echo "$path download" >> failed.txt; rm -f "$f"; exit 0; fi
    if ! curl -fsS --retry 3 --retry-delay 2 -X POST -H @headers.txt -H "x-upsert: true" -H "Content-Type: $mime" \
         --data-binary @"$f" "$STAGING_BASE/storage/v1/object/$path" > /dev/null; then
      echo "$path upload" >> failed.txt
    fi
    rm -f "$f"
  ' _
  if [ -s failed.txt ]; then
    echo "FAILED: $(wc -l < failed.txt | tr -d ' ') of $TODO photos were not copied, e.g.:" >&2
    head -5 failed.txt >&2
    exit 1
  fi
fi

# Check: every production photo is now in staging with its size.
"${PSQL[@]}" "$STAGING_DB_URL" -c \
  "select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, -1) from storage.objects o" > staging.txt
python3 -I - <<'PY'
import sys
have = {}
for line in open('staging.txt', encoding='utf-8'):
    b, n, size = line.rstrip('\n').split('\x1f')
    have[(b, n)] = int(size)
missing = []
n = 0
for line in open('prod.txt', encoding='utf-8'):
    b, name, size, _ = line.rstrip('\n').split('\x1f')
    n += 1
    if (b, name) not in have or (int(size) != -1 and have[(b, name)] != int(size)):
        missing.append(f'{b}/{name}')
if missing:
    print(f'FAILED: {len(missing)} of {n} photos are not in staging, e.g. {missing[:3]}', file=sys.stderr)
    sys.exit(1)
print(f'Photos OK: all {n} production photos are in staging.')
PY
