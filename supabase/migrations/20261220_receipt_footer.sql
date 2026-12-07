-- Текст в края на касовия бон (Владимир, 2026-12-06): „в настройките да можем да
-- редактираме как изглеждат касовите бележки“, „само това, което не е задължително“.
--
-- Everything Н-18 requires (company and ЕИК, store and address, items, VAT, total,
-- payment, УНП, numbers, QR code) is printed by the fiscal device itself; the header
-- is programmed into the device by the service. The card data comes from the terminal
-- and stays as it is. What a store may add is free text after the payment:
--
-- 1. fiscal_devices.receipt_footer: up to 5 lines of 34 characters, printed centered
--    at the end of every sale receipt ("Благодарим Ви!", website, return policy …).
-- 2. fiscal_devices.receipt_seller_line: a line „Обслужи Ви: <име>“ before them.
--
-- Additive: the till before this change reads neither column; the new till reads
-- them only when they are there.

ALTER TABLE public.fiscal_devices
  ADD COLUMN IF NOT EXISTS receipt_footer text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS receipt_seller_line boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fiscal_devices_receipt_footer_check') THEN
    ALTER TABLE public.fiscal_devices
      ADD CONSTRAINT fiscal_devices_receipt_footer_check
      CHECK (cardinality(receipt_footer) <= 5 AND char_length(array_to_string(receipt_footer, '')) <= 5 * 34);
  END IF;
END $$;

COMMENT ON COLUMN public.fiscal_devices.receipt_footer IS
  'Free text at the end of the store''s receipts (not mandatory by Н-18): up to 5 lines of 34 characters, printed centered.';
COMMENT ON COLUMN public.fiscal_devices.receipt_seller_line IS
  'Print „Обслужи Ви: <seller>“ at the end of the receipt.';
