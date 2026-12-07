#!/bin/bash
# Watches the app's own nightly job (Vercel cron /api/cron/backup, 03:00 UTC).
# That job sends every other alert, so when it does not run at all nobody is
# told: no e-mail, no Discord, no error. Its trace is the JSON backup it
# uploads to Storage bucket db-backups each night. If the newest one is older
# than 26 hours, this step says so here and, when Настройки → Известия has a
# Discord webhook with „Бекъпът не мина или липсва“ ticked, in Discord.
#
# Env: SOURCE_DB_URL. Reads only. Prints no data and never the webhook address
# (this repository's Action logs are public).

set -euo pipefail
: "${SOURCE_DB_URL:?}"

row=$(psql -X -v ON_ERROR_STOP=1 --quiet -At -F '|' "$SOURCE_DB_URL" <<'SQL'
select
  coalesce(extract(epoch from now() - (select max(created_at) from storage.objects where bucket_id = 'db-backups'))::bigint, -1),
  coalesce((select max(created_at) from storage.objects where bucket_id = 'db-backups')::text, '');
SQL
)
IFS='|' read -r age_s newest <<< "$row"

if [ "$age_s" -ge 0 ] && [ "$age_s" -le $((26 * 3600)) ]; then
  echo "Нощната задача на приложението е минала преди $((age_s / 3600)) ч."
  exit 0
fi

if [ "$age_s" -lt 0 ]; then
  what="Нощната задача на приложението (бекъп и проверка на данните) няма нито един запис."
else
  what="Нощната задача на приложението (бекъп и проверка на данните) не е минала от $((age_s / 3600)) часа. Последно: ${newest%%.*} UTC."
fi
echo "::warning::$what"

scripts/full-backup/discord-notify.sh "❌ Нощната задача на Prody не е тръгнала" \
  "$what

Тя прави бекъпа на приложението, проверката на данните и сутрешния имейл, и праща известията. Проверете Vercel → prody → Logs / Cron Jobs."
