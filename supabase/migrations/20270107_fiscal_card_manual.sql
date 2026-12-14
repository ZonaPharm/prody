-- Карти на ръка (Владимир, 2026-12-14, Ботев): „при избор с карта трябва да каже
-- въведете в банковия терминал еди каква сума, след като излезе бележка за успешно
-- плащане натиснете еди какво си“ и „това да може да го включваме и изключваме“.
--
-- fiscal_devices.card_manual: the seller types the sum on the bank terminal by hand
-- (Ботев: Fibank Wiseasy P5, no link to Prody). On „Карта“ the till only shows the sum
-- to type and waits for „Платено, печатай бон“; it never starts a terminal itself,
-- neither one wired to the register nor one on a COM port of this computer.
--
-- Additive: the till before this change does not read the column; the new till reads
-- it only when it is there.

ALTER TABLE public.fiscal_devices
  ADD COLUMN IF NOT EXISTS card_manual boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.fiscal_devices.card_manual IS
  'Card payments are typed on the bank terminal by hand: the till shows the sum and waits for the seller to confirm; no terminal is started by Prody.';
