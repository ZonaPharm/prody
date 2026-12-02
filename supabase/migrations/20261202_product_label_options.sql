-- Per-product label settings (Владимир, 2026-12-02): what goes on the product's label
-- and how, set in the product's „Етикет“ tab and used by every print (Етикетиране and
-- the catalogue). One JSON object, so later settings need no new migration. The app
-- reads it through src/lib/labels/options.ts, which fills in a default for every key
-- that is missing; '{}' prints exactly as before this change.
--
--   sheet        '3x7' | '3x8' | '4x10' | '4x11' | '5x13'  the sheet the label is made for
--   name, description, barcode, price   false = left off the label (default: on)
--   priceName    false = a „Само цена“ sticker shows the price only (default: with the name)
--   extra        a short extra line at the bottom
--   rotate       0 | 90 | 270  degrees, clockwise
--   textSize     -1 | 0 | 1    smaller / normal / bigger
--   nameLines    1 | 2 | 3     (default 2)
--
-- Adding a column with a constant default fills every row at once without firing a
-- trigger or touching updated_at. No function, no new grant: the column is read and
-- written as the rest of products (RLS of products). Re-runnable.
-- Run in staging first, then production, BEFORE merging the app that writes it.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS label_options jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_label_options_object;
ALTER TABLE public.products ADD CONSTRAINT products_label_options_object
  CHECK (jsonb_typeof(label_options) = 'object');

COMMENT ON COLUMN public.products.label_options IS
  'Label settings of the product (src/lib/labels/options.ts): sheet, name/description/barcode/price on or off, '
  'priceName, extra, rotate, textSize, nameLines. {} = the default label.';
