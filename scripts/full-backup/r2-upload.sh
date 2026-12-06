#!/bin/bash
# Uploads one encrypted full backup to the Cloudflare R2 bucket, checks it
# arrived whole, and deletes copies older than the retention period.
#
#   R2_ENDPOINT=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=… \
#     scripts/full-backup/r2-upload.sh <prody-full-….tar.gpg>
#
# R2_ENDPOINT  the bucket's S3 API address, https://<account id>.r2.cloudflarestorage.com
#              (pasted with the bucket name at the end is fine too).
# RETAIN_DAYS  optional, default 90. The newest MIN_KEEP (default 30) copies are
#              kept whatever their age, so a stopped backup never empties the bucket.
#
# Needs the AWS CLI (preinstalled on GitHub's Ubuntu runners). Prints only the
# object name and size.

set -euo pipefail

FILE="${1:?usage: r2-upload.sh <file>}"
for v in R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  if [ -z "${!v:-}" ]; then echo "Error: $v is not set." >&2; exit 1; fi
done
RETAIN_DAYS="${RETAIN_DAYS:-90}"
MIN_KEEP="${MIN_KEEP:-30}"
PREFIX="daily/"

ENDPOINT="${R2_ENDPOINT%/}"
ENDPOINT="${ENDPOINT%/$R2_BUCKET}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
# Newer AWS CLIs add checksum headers R2 does not always accept.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
export AWS_PAGER=""
AWS=(aws --endpoint-url "$ENDPOINT")

KEY="$PREFIX$(basename "$FILE")"
LOCAL_SIZE=$(stat -c %s "$FILE")

"${AWS[@]}" s3 cp "$FILE" "s3://$R2_BUCKET/$KEY" --only-show-errors

REMOTE_SIZE=$("${AWS[@]}" s3api head-object --bucket "$R2_BUCKET" --key "$KEY" --query ContentLength --output text)
if [ "$REMOTE_SIZE" != "$LOCAL_SIZE" ]; then
  echo "Error: R2 has $REMOTE_SIZE bytes for $KEY, the file has $LOCAL_SIZE." >&2
  exit 1
fi
echo "Stored in R2: $KEY ($(( LOCAL_SIZE / 1024 )) KB)."

# Retention. Names carry the UTC time, so name order is age order.
"${AWS[@]}" s3api list-objects-v2 --bucket "$R2_BUCKET" --prefix "$PREFIX" \
  --query 'Contents[].Key' --output text | tr '\t' '\n' | grep -E '^daily/prody-full-.*\.tar\.gpg$' | sort > "${TMPDIR:-/tmp}/r2-keys.txt" || true
CUTOFF=$(date -u -d "$RETAIN_DAYS days ago" +%Y-%m-%d)
TOTAL=$(wc -l < "${TMPDIR:-/tmp}/r2-keys.txt" | tr -d ' ')
if [ "$TOTAL" -gt "$MIN_KEEP" ]; then
  head -n $(( TOTAL - MIN_KEEP )) "${TMPDIR:-/tmp}/r2-keys.txt" | while IFS= read -r k; do
    day=$(echo "$k" | sed -E 's#^daily/prody-full-([0-9]{4}-[0-9]{2}-[0-9]{2}).*#\1#')
    if [[ "$day" < "$CUTOFF" ]]; then
      "${AWS[@]}" s3 rm "s3://$R2_BUCKET/$k" --only-show-errors
      echo "Deleted (older than $RETAIN_DAYS days): $k"
    fi
  done
fi
echo "R2 now holds $TOTAL backups (before deleting old ones)."
