#!/bin/bash
# Posts one message to the Discord webhook from Настройки → Известия, if one is
# set and „Бекъпът не мина или липсва“ is ticked. Used by the backup workflow
# for what the app cannot see itself (see app-cron-check.sh) and to say at once
# when a backup run failed, instead of at the app's next nightly check.
#
# Usage: discord-notify.sh TITLE TEXT
# Env: SOURCE_DB_URL, optional RUN_URL. Prints neither data nor the address
# (this repository's Action logs are public). Never fails the job.

set -uo pipefail
: "${SOURCE_DB_URL:?}"
title=${1:?title}
text=${2:-}

has=$(psql -X --quiet -At "$SOURCE_DB_URL" -c "select to_regclass('public.discord_settings') is not null" 2>/dev/null) || exit 0
[ "$has" = "t" ] || exit 0
hook=$(psql -X --quiet -At "$SOURCE_DB_URL" \
  -c "select webhook_url from public.discord_settings where id = 1 and send_backup and webhook_url is not null" 2>/dev/null) || exit 0
[ -n "$hook" ] || exit 0
echo "::add-mask::$hook"
case "$hook" in
  https://discord.com/api/webhooks/*|https://discordapp.com/api/webhooks/*|https://ptb.discord.com/api/webhooks/*|https://canary.discord.com/api/webhooks/*) ;;
  *) echo "::warning::Адресът за Discord не е на Discord: не изпращам."; exit 0 ;;
esac

body=$(jq -n --arg title "$title" --arg text "$text" --arg run "${RUN_URL:-}" '{
  username: "Prody",
  allowed_mentions: { parse: [] },
  embeds: [{
    title: $title,
    color: 14423100,
    description: ($text + (if $run != "" then "\n[Пускането в GitHub](" + $run + ")" else "" end))
  }]
}')
if curl -sS -o /dev/null -f --max-time 15 -H 'Content-Type: application/json' -d "$body" "$hook"; then
  echo "Казано в Discord."
else
  echo "::warning::Discord не прие съобщението."
fi
exit 0
