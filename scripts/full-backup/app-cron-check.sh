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
  coalesce((select max(created_at) from storage.objects where bucket_id = 'db-backups')::text, ''),
  to_regclass('public.discord_settings') is not null;
SQL
)
IFS='|' read -r age_s newest has_discord <<< "$row"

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

[ "$has_discord" = "t" ] || exit 0
hook=$(psql -X -v ON_ERROR_STOP=1 --quiet -At "$SOURCE_DB_URL" \
  -c "select webhook_url from public.discord_settings where id = 1 and send_backup and webhook_url is not null")
[ -n "$hook" ] || exit 0
echo "::add-mask::$hook"
case "$hook" in
  https://discord.com/api/webhooks/*|https://discordapp.com/api/webhooks/*|https://ptb.discord.com/api/webhooks/*|https://canary.discord.com/api/webhooks/*) ;;
  *) echo "::warning::Адресът за Discord не е на Discord: не изпращам."; exit 0 ;;
esac

body=$(jq -n --arg what "$what" --arg run "${RUN_URL:-}" '{
  username: "Prody",
  allowed_mentions: { parse: [] },
  embeds: [{
    title: "❌ Нощната задача на Prody не е тръгнала",
    color: 14423100,
    description: ($what + "\n\nТя прави бекъпа на приложението, проверката на данните и сутрешния имейл, и праща известията. Проверете Vercel → prody → Logs / Cron Jobs."
      + (if $run != "" then "\n[Проверено от GitHub](" + $run + ")" else "" end))
  }]
}')
if curl -sS -o /dev/null -f --max-time 15 -H 'Content-Type: application/json' -d "$body" "$hook"; then
  echo "Казано в Discord."
else
  echo "::warning::Discord не прие съобщението."
fi
