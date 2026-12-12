#!/bin/sh
# Copy product photos into the self-hosted Supabase Storage.
#
# product_images.url holds absolute URLs into a Supabase cloud bucket (usually
# production's public "products" bucket). The app shows them through
# /api/images/<bucket>/<path>, which reads from ITS OWN Supabase
# (NEXT_PUBLIC_SUPABASE_URL). On a self-hosted copy those files are missing, so
# every photo is a slow 404. This downloads each missing file from the public
# URL (read only) and uploads it under the same bucket and path.
#
# Idempotent: files already in storage.objects are skipped.
#
#   TARGET_DB_URL   self-hosted database (postgres role)
#   STORAGE_URL     self-hosted Storage API, e.g. http://supabase-kong:8000/storage/v1
#   SERVICE_KEY     self-hosted service_role key
set -eu

if [ -z "${TARGET_DB_URL:-}" ] || [ -z "${STORAGE_URL:-}" ] || [ -z "${SERVICE_KEY:-}" ]; then
  echo "TARGET_DB_URL, STORAGE_URL or SERVICE_KEY not set: nothing to do."
  exit 0
fi

# Wait until the import has created product_images.
i=0
until [ "$(psql -X "$TARGET_DB_URL" -Atqc "select to_regclass('public.product_images') is not null" 2>/dev/null)" = "t" ]; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "product_images not there: nothing to do."; exit 0; }
  sleep 5
done

LIST=$(mktemp)
psql -X "$TARGET_DB_URL" -Atq -c "
  select distinct pi.url
  from public.product_images pi
  where pi.url ~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/'
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id || '/' || o.name = substring(pi.url from '/storage/v1/object/public/(.+)$'))
" > "$LIST"
echo "Photos to copy: $(wc -l < "$LIST")"

copy_one() {
  url=$1
  rel=${url#*/storage/v1/object/public/}
  tmp=$(mktemp)
  if ! curl -sf -m 60 -o "$tmp" -D "$tmp.h" "$url"; then
    echo "MISSING at source: $rel"; rm -f "$tmp" "$tmp.h"; return 0
  fi
  ctype=$(grep -i '^content-type:' "$tmp.h" | tail -1 | cut -d' ' -f2 | tr -d '\r')
  code=$(curl -s -m 60 -o /dev/null -w '%{http_code}' -X POST \
    -H "Authorization: Bearer $SERVICE_KEY" -H "apikey: $SERVICE_KEY" \
    -H "Content-Type: ${ctype:-application/octet-stream}" -H "x-upsert: true" \
    --data-binary "@$tmp" "$STORAGE_URL/object/$rel")
  [ "$code" = 200 ] || echo "UPLOAD $code: $rel"
  rm -f "$tmp" "$tmp.h"
}

ok=0
while IFS= read -r url; do
  [ -n "$url" ] || continue
  copy_one "$url" &
  ok=$((ok + 1))
  # 8 at a time
  if [ $((ok % 8)) -eq 0 ]; then wait; fi
  if [ $((ok % 100)) -eq 0 ]; then echo "  $ok done"; fi
done < "$LIST"
wait
rm -f "$LIST"
echo "Done. Photos now in storage: $(psql -X "$TARGET_DB_URL" -Atqc "select count(*) from storage.objects")"
