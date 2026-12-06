#!/bin/bash
# Puts the Storage files (product photos) from the R2 bucket back into a
# Supabase project, after restore.sh has restored the database there (that
# brings back the buckets and the file list; this brings back the files).
#
#   R2_ENDPOINT=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… R2_BUCKET=… \
#   TARGET_S3_ENDPOINT=https://<ref>.supabase.co/storage/v1/s3 \
#   TARGET_S3_KEY_ID=… TARGET_S3_SECRET=… TARGET_S3_REGION=eu-central-1 \
#     scripts/full-backup/restore-photos.sh [bucket …]     (default: products)
#
# TARGET_S3_*: the new project's Storage S3 access key (Project Settings >
# Storage > S3 Connection > New access key) and its endpoint and region shown there.
# Files are uploaded over whatever is there; nothing is deleted.

set -euo pipefail

for v in R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET TARGET_S3_ENDPOINT TARGET_S3_KEY_ID TARGET_S3_SECRET; do
  if [ -z "${!v:-}" ]; then echo "Error: $v is not set." >&2; exit 1; fi
done
BUCKETS=("$@"); [ ${#BUCKETS[@]} -gt 0 ] || BUCKETS=(products)

R2="${R2_ENDPOINT%/}"; R2="${R2%/$R2_BUCKET}"
export AWS_PAGER="" AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT

for b in "${BUCKETS[@]}"; do
  echo "==> $b: R2 → local"
  AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto \
    aws --endpoint-url "$R2" s3 cp "s3://$R2_BUCKET/storage/$b/" "$WORK/$b/" --recursive --only-show-errors
  n=$(find "$WORK/$b" -type f | wc -l | tr -d ' ')
  echo "==> $b: $n files → new project"
  AWS_ACCESS_KEY_ID="$TARGET_S3_KEY_ID" AWS_SECRET_ACCESS_KEY="$TARGET_S3_SECRET" AWS_DEFAULT_REGION="${TARGET_S3_REGION:-eu-central-1}" \
    aws --endpoint-url "$TARGET_S3_ENDPOINT" s3 cp "$WORK/$b/" "s3://$b/" --recursive --only-show-errors
  rm -rf "${WORK:?}/$b"
done
echo "Done."
