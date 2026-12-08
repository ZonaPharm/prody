# Prody на собствен сървър (Coolify), тест

Пуснато 08.12.2026 по молба на Владимир. Vercel и Supabase в облака остават продукцията.

| Част | Къде |
|---|---|
| Приложение | https://prody.blv.bg — Coolify, проект „Prody v1“, приложение „Prody:latest“, сървър „Coolify“ (Contabo) |
| База (собствен Supabase) | https://supa.blv.bg — Coolify, проект „Prody v1“, услуга „Supabase“, сървър „Libra“ (Contabo) |

## Supabase на Libra

- Шаблонът на Coolify за Supabase, без logflare/vector/realtime/edge functions/supavisor (Prody не ги ползва;
  пестят памет). Studio е на https://supa.blv.bg с потребител и парола `SERVICE_USER_ADMIN` /
  `SERVICE_PASSWORD_ADMIN` от променливите на услугата.
- Регистрацията е спряна (`DISABLE_SIGNUP=true`); потребители се създават от Prody (Настройки → Потребители).
- `GOTRUE_SITE_URL=https://prody.blv.bg`.
- Един Supabase = един проект (едни ключове и потребители). Друг проект с отделен вход → втора инстанция.

## Данните

Контейнерът `prody-import` в услугата пуска `scripts/selfhosted/import-from-supabase.sh`: копира от staging
схемата и данните на `public`, потребителите за вход, правата по таблици и функции и Storage политиките.
Снимките: приложението ги показва през `/api/images/...`, което чете от СВОЯ Supabase, затова файловете
трябва да са в собствения Storage. Контейнерът `prody-photos` (`scripts/selfhosted/copy-photos.sh`) сваля
липсващите от публичните адреси в `product_images.url` (само четене) и ги качва на същия път. Без тях всяка
снимка е бавен 404 и касата се влачи. 08.12: 826 от 828 (2 липсват и в източника).

- Ако базата вече има таблиците на Prody, скриптът спира и нищо не пипа. Ново копие:
  `PRODY_IMPORT_FORCE=yes` в променливите на услугата, рестарт на `prody-import`, после пак празно.
- Източник: `PRODY_IMPORT_SOURCE_DB_URL` (session pooler URI). Продукцията се отказва, освен с
  `ALLOW_PRODUCTION_SOURCE=yes`.

## Приложението

Променливи в Coolify (с `NEXT_PUBLIC_*` отметнати като Build Variable — вграждат се при билда):
`NEXT_PUBLIC_SUPABASE_URL=https://supa.blv.bg`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
(от услугата „Supabase“), `NEXT_PUBLIC_SITE_URL=https://prody.blv.bg`, `DELIVERIES_ENABLED=all`, `CRON_SECRET`.

Нарочно НЕ са сложени: WooCommerce/WordPress, куриери, DeepSeek/ElevenLabs, Jitsi, `GITHUB_ACTIONS_TOKEN`.
Няма cron задачи. Имейлите не тръгват: SMTP паролата и получателите в копието са изчистени.
