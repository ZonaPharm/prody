-- Кои сайтове от Umami се броят в „Развитие“ → „Онлайн магазин“ (Владимир,
-- 2026-12-11: „има и такива, които не искам да включвам, но може да се появят
-- и такива, които искам“). Prody записва всеки сайт, който вижда в Umami; нов
-- сайт е изключен, докато CEO не го отметне. Вижда и пише само CEO през
-- сървъра: RLS без правила, само service role.
--
-- Пуска се първо в staging, после в production. Само добавя.

CREATE TABLE IF NOT EXISTS public.umami_sites (
  website_id text PRIMARY KEY CONSTRAINT umami_sites_id_check CHECK (length(website_id) BETWEEN 1 AND 100),
  name       text NOT NULL DEFAULT '' CONSTRAINT umami_sites_name_check CHECK (length(name) <= 300),
  domain     text NOT NULL DEFAULT '' CONSTRAINT umami_sites_domain_check CHECK (length(domain) <= 300),
  included   boolean NOT NULL DEFAULT false,
  decided_at timestamptz,
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  first_seen timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.umami_sites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.umami_sites FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.umami_sites TO service_role;

COMMENT ON TABLE public.umami_sites IS
  'Umami websites seen by Prody and whether the CEO counts them on „Онлайн магазин“ (new = included false, decided_at null).';

-- Настройките на Umami (адрес, потребител, парола или API ключ, сайтът на
-- магазина), които CEO пише от екрана. Паролата и ключът не се връщат към
-- браузъра. Един ред (id = true). Без ред → настройките от Vercel.
CREATE TABLE IF NOT EXISTS public.umami_settings (
  id         boolean PRIMARY KEY DEFAULT true CONSTRAINT umami_settings_one_row CHECK (id),
  url        text CONSTRAINT umami_settings_url_check CHECK (url IS NULL OR (length(url) <= 300 AND url ~ '^https?://')),
  username   text CONSTRAINT umami_settings_username_check CHECK (username IS NULL OR length(username) <= 200),
  password   text CONSTRAINT umami_settings_password_check CHECK (password IS NULL OR length(password) <= 500),
  api_key    text CONSTRAINT umami_settings_api_key_check CHECK (api_key IS NULL OR length(api_key) <= 500),
  website_id text CONSTRAINT umami_settings_website_id_check CHECK (website_id IS NULL OR length(website_id) <= 100),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.umami_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.umami_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.umami_settings TO service_role;

COMMENT ON TABLE public.umami_settings IS
  'Umami connection for „Онлайн магазин“ (one row). password/api_key are never sent to a browser.';
