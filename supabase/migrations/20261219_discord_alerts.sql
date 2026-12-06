-- Известия в Discord (Настройки → Известия).
--
-- Един ред: адресът на Discord webhook и кои видове известия да тръгват по него.
-- Адресът е тайна (който го има, може да пише в канала), затова таблицата е
-- само за service_role: приложението я чете и пише през API за активен админ, а
-- GitHub Action „Пълен бекъп на базата“ я чете с PROD_DB_URL, за да каже, ако
-- нощната задача на приложението изобщо не е тръгнала.
--
-- Видове (отметки):
--   send_errors     нова грешка в приложението (най-много веднъж на час, заедно)
--   send_backup     бекъпът не мина или липсва; нощната задача не е тръгнала
--   send_integrity  нощната проверка на данните откри проблем
--   send_daily_ok   всяка сутрин един ред „всичко е наред“ (изключено: не е спам)

CREATE TABLE IF NOT EXISTS public.discord_settings (
  id             smallint PRIMARY KEY DEFAULT 1 CONSTRAINT discord_settings_single_row CHECK (id = 1),
  webhook_url    text CONSTRAINT discord_settings_webhook_url_check CHECK (
                   webhook_url IS NULL OR webhook_url ~ '^https://(ptb\.|canary\.)?discord(app)?\.com/api/webhooks/[0-9]{5,30}/[A-Za-z0-9_-]{20,200}$'),
  send_errors    boolean NOT NULL DEFAULT true,
  send_backup    boolean NOT NULL DEFAULT true,
  send_integrity boolean NOT NULL DEFAULT true,
  send_daily_ok  boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Кой е записал последно (без връзка към users: само за сведение).
  updated_by     uuid
);

INSERT INTO public.discord_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.discord_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.discord_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.discord_settings TO service_role;

COMMENT ON TABLE public.discord_settings IS
  'Discord webhook for alerts (Настройки → Известия) and which kinds go out. One row, service_role only: the URL is a secret.';
