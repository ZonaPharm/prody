-- Наличности към сайта (Настройки → Онлайн магазин).
--
-- Prody казва на zonapharm.com (WooCommerce) само „Наличен“ или „Изчерпан“ за
-- продуктите, които е качил там (products.wp_product_id). Числото отзад е
-- свободното в Офиса (office_free_stock().free) минус резерв.
--
-- Един ред настройки:
--   auto_enabled  на всеки 30 минути (GitHub Action → /api/cron/shop-stock) се
--                 пращат промените. Изключено, докато админ не го включи, а то
--                 се включва само след едно ръчно изпращане от екрана.
--   reserve       колко бройки остават за Офиса: „Наличен“ е, когато свободните
--                 са повече от резерва.
--   last_*        кога и какво е изпратено последно (ръчно или автоматично).
--
-- Само за service_role: пише се през API за активен админ и от cron-а.
-- Без DELETE: само CREATE и INSERT ... ON CONFLICT DO NOTHING.

CREATE TABLE IF NOT EXISTS public.shop_stock_settings (
  id            smallint PRIMARY KEY DEFAULT 1 CONSTRAINT shop_stock_settings_single_row CHECK (id = 1),
  auto_enabled  boolean NOT NULL DEFAULT false,
  reserve       integer NOT NULL DEFAULT 1 CONSTRAINT shop_stock_settings_reserve_check CHECK (reserve BETWEEN 0 AND 50),
  last_run_at   timestamptz,
  -- 'manual' или 'auto'
  last_run_kind text CONSTRAINT shop_stock_settings_kind_check CHECK (last_run_kind IS NULL OR last_run_kind IN ('manual', 'auto')),
  -- { to_instock, to_outofstock, failed, errors: [{ id, name, error }] }
  last_result   jsonb,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- Кой е записал последно (без връзка към users: само за сведение).
  updated_by    uuid
);

INSERT INTO public.shop_stock_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.shop_stock_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shop_stock_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.shop_stock_settings TO service_role;

COMMENT ON TABLE public.shop_stock_settings IS
  'Наличности към сайта: auto push of stock_status to WooCommerce, reserve for the Office, last run. One row, service_role only.';
