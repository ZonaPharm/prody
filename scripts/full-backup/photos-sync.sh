#!/bin/bash
# Copies the Storage files (product photos) into the R2 bucket, under
# storage/<bucket>/<file name>. Only files R2 does not have yet, or has with a
# different size, are copied, so after the first night this takes seconds.
# Nothing is ever deleted from R2: a photo removed in the app stays recoverable.
#
#   SOURCE_DB_URL=… R2_ENDPOINT=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=… \
#     scripts/full-backup/photos-sync.sh <work-dir>
#
# The file list comes from storage.objects (read through SOURCE_DB_URL), the
# files from the buckets' public URLs. A private bucket would need the service
# key: there is none today besides db-backups (the in-app JSON backups, which
# the full backup makes redundant), and any other is reported as not covered.
#
# Writes <work-dir>/photos.env: FILES, FILES_BYTES, PHOTOS_NOT_COVERED.
# Fails if, at the end, any file in the list is missing from R2 or has another size.

set -euo pipefail

WORK="${1:?usage: photos-sync.sh <work-dir>}"
for v in SOURCE_DB_URL R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  if [ -z "${!v:-}" ]; then echo "Error: $v is not set." >&2; exit 1; fi
done

# https://<ref>.supabase.co, from the pooler user postgres.<ref> or the direct host db.<ref>.
if [ -z "${STORAGE_PUBLIC_BASE:-}" ]; then
  REF=$(echo "$SOURCE_DB_URL" | sed -nE 's#^postgres(ql)?://postgres\.([a-z0-9]+)[:@].*#\2#p')
  [ -n "$REF" ] || REF=$(echo "$SOURCE_DB_URL" | sed -nE 's#.*@db\.([a-z0-9]+)\.supabase\.co.*#\1#p')
  if [ -z "$REF" ]; then echo "Error: cannot tell the project from SOURCE_DB_URL; set STORAGE_PUBLIC_BASE." >&2; exit 1; fi
  STORAGE_PUBLIC_BASE="https://$REF.supabase.co"
fi

ENDPOINT="${R2_ENDPOINT%/}"
ENDPOINT="${ENDPOINT%/$R2_BUCKET}"
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto AWS_PAGER=""
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
AWS=(aws --endpoint-url "$ENDPOINT")
PREFIX="storage/"

umask 077
rm -rf "$WORK/photos"
mkdir -p "$WORK/photos/files"
cd "$WORK/photos"

# 1. Every file in the public buckets: bucket, name, size (unit separator between).
psql -X -v ON_ERROR_STOP=1 --quiet -At -F $'\x1f' "$SOURCE_DB_URL" > source.txt <<'SQL'
select o.bucket_id, o.name, coalesce((o.metadata->>'size')::bigint, -1)
from storage.objects o join storage.buckets b on b.id = o.bucket_id
where b.public and o.name not like '%/.emptyFolderPlaceholder' and o.name <> '.emptyFolderPlaceholder'
order by 1, 2;
SQL
NOT_COVERED=$(psql -X -v ON_ERROR_STOP=1 --quiet -At "$SOURCE_DB_URL" -c \
  "select string_agg(b.id || ' (' || (select count(*) from storage.objects o where o.bucket_id = b.id) || ')', ', ' order by b.id)
   from storage.buckets b where not b.public and b.id <> 'db-backups'")

# 2. What R2 already has: key and size.
"${AWS[@]}" s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "$PREFIX" \
  --query 'Contents[].[Key, Size]' --output text > r2.txt || true
sed -i '/^None$/d' r2.txt

# 3. Which to copy, with their public URL and local path.
python3 -I - "$STORAGE_PUBLIC_BASE" "$PREFIX" <<'PY' > todo.txt
import sys, urllib.parse
base, prefix = sys.argv[1], sys.argv[2]
have = {}
for line in open('r2.txt', encoding='utf-8'):
    key, _, size = line.rstrip('\n').rpartition('\t')
    if key: have[key] = int(size)
for line in open('source.txt', encoding='utf-8'):
    bucket, name, size = line.rstrip('\n').split('\x1f')
    key = f'{prefix}{bucket}/{name}'
    if have.get(key) == int(size):
        continue
    url = f'{base}/storage/v1/object/public/{urllib.parse.quote(bucket)}/{urllib.parse.quote(name, safe="/")}'
    print(f'{url}\x1f{bucket}/{name}\x1f{size}')
PY

TOTAL=$(wc -l < source.txt | tr -d ' ')
TODO=$(wc -l < todo.txt | tr -d ' ')
echo "Storage files: $TOTAL; to copy now: $TODO."

# 4. Download the new ones (8 at a time) and check each size against the list.
if [ "$TODO" -gt 0 ]; then
  tr '\n' '\0' < todo.txt | xargs -0 -P 8 -n 1 bash -c '
    IFS=$'"'"'\x1f'"'"' read -r url path size <<< "$1"
    mkdir -p "files/$(dirname "$path")"
    curl -fsS --retry 3 --retry-delay 2 -o "files/$path" "$url" || { echo "download failed: $path" >&2; exit 255; }
    got=$(stat -c %s "files/$path")
    if [ "$size" != "-1" ] && [ "$got" != "$size" ]; then echo "size differs: $path" >&2; exit 255; fi
  ' _
  "${AWS[@]}" s3 cp files "s3://$R2_BUCKET/$PREFIX" --recursive --only-show-errors
fi

# 5. Check: every listed file is in R2 with its size.
"${AWS[@]}" s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "$PREFIX" \
  --query 'Contents[].[Key, Size]' --output text > r2-after.txt || true
sed -i '/^None$/d' r2-after.txt
python3 -I - "$PREFIX" <<'PY'
import sys
prefix = sys.argv[1]
have = {}
for line in open('r2-after.txt', encoding='utf-8'):
    key, _, size = line.rstrip('\n').rpartition('\t')
    if key: have[key] = int(size)
missing, total_bytes, n = [], 0, 0
for line in open('source.txt', encoding='utf-8'):
    bucket, name, size = line.rstrip('\n').split('\x1f')
    key = f'{prefix}{bucket}/{name}'
    n += 1
    if key not in have or (int(size) != -1 and have[key] != int(size)):
        missing.append(key)
    else:
        total_bytes += have[key]
if missing:
    print(f'FAILED: {len(missing)} of {n} files are not in R2 as listed, e.g. {missing[:3]}', file=sys.stderr)
    sys.exit(1)
with open('photos.env', 'w') as f:
    f.write(f'FILES={n}\nFILES_BYTES={total_bytes}\n')
print(f'Photos OK: all {n} files are in R2 ({total_bytes // 1048576} MB).')
PY
echo "PHOTOS_NOT_COVERED=$NOT_COVERED" >> photos.env
mv photos.env "$WORK/photos.env"
rm -rf files
if [ -n "$NOT_COVERED" ]; then echo "Private buckets not copied: $NOT_COVERED"; fi
