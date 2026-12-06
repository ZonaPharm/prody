-- „Днес може да предложите“ (Владимир, 2026-12-04): each morning the till shows the
-- sellers of a store a few products that have been sitting there and hardly sell,
-- with a line on how to offer them. No pressure: a small window, closed with „Ясно“.
--
-- 1. products.sales_tip: „Как да го предложите“, one or two sentences written by an
--    admin (or proposed by „Напиши с AI“ and saved by a person). Optional: without
--    it the window shows the start of the description.
-- 2. sales_hints: which products each store was shown on which day (3 slots a day).
--    The app reads it so the same products do not come back every day, and later
--    it is the base for bonus points for selling them. Server only.
--
-- Additive: the app before this change does not read either.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sales_tip text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_sales_tip_length') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_sales_tip_length CHECK (sales_tip IS NULL OR char_length(sales_tip) <= 300);
  END IF;
END $$;

COMMENT ON COLUMN public.products.sales_tip IS
  '„Как да го предложите“: short hint for sellers, shown in the till''s morning window.';

CREATE TABLE IF NOT EXISTS public.sales_hints (
  store_id   uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  day        date NOT NULL,
  slot       smallint NOT NULL CONSTRAINT sales_hints_slot_check CHECK (slot BETWEEN 1 AND 10),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, day, slot)
);

CREATE INDEX IF NOT EXISTS sales_hints_product_idx ON public.sales_hints (product_id, day);

ALTER TABLE public.sales_hints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sales_hints FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_hints TO service_role;

COMMENT ON TABLE public.sales_hints IS
  'Products suggested to a store''s sellers on a day („Днес може да предложите“ in Каса). Server only.';
