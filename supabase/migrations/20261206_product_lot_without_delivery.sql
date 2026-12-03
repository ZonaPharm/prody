-- Партида и срок на годност за наличността БЕЗ ред от доставка (стоката отпреди
-- доставките, старо „Зареди“/„Прехвърли“), по желание.
--
-- Стоката от доставка носи партидата си на реда от доставката (20261205). Партидите в
-- склада без ред от доставка (stock_batches.delivery_item_id IS NULL) нямат към какво
-- да се закачат, затова за тях има по едно поле на продукта. Каталогът ги показва само
-- докато има такива бройки, и само ако са попълнени.
--
-- Само добавя две празни колони. Безопасно докато магазините продават; може повторно.
-- Първо STAGING, после PRODUCTION, преди сливането на кода.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS legacy_lot_number text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS legacy_expiry_date date;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_legacy_lot_number_check;
ALTER TABLE public.products ADD CONSTRAINT products_legacy_lot_number_check
  CHECK (legacy_lot_number IS NULL OR (length(legacy_lot_number) BETWEEN 1 AND 60 AND legacy_lot_number = btrim(legacy_lot_number)));

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_legacy_expiry_date_check;
ALTER TABLE public.products ADD CONSTRAINT products_legacy_expiry_date_check
  CHECK (legacy_expiry_date IS NULL OR legacy_expiry_date BETWEEN date '2000-01-01' AND date '2099-12-31');

COMMENT ON COLUMN public.products.legacy_lot_number IS 'Партида на наличността без ред от доставка (по желание)';
COMMENT ON COLUMN public.products.legacy_expiry_date IS 'Срок на годност на наличността без ред от доставка (по желание)';
