-- Касови апарати (Владимир, 2026-12-04): Prody prints the fiscal receipt itself, so the
-- stores stop recording each sale twice (in Mistral and in Prody). The fiscal device
-- is registered with НАП and sends the data there; Prody only drives it. Prody is not
-- a listed СУПТО (that is voluntary, чл. 118, ал. 18 ЗДДС), but it keeps the records
-- a listed one would: a unique sale number in the НАП format, every receipt and every
-- report written down, nothing deleted.
--
-- How the browser reaches the device: a small free program in the store, ErpNet.FP
-- (http://localhost:8001), talks to the printer over USB/COM/LAN. The server cannot
-- reach it, so the till sends the receipt there and reports back what happened.
--
-- The till must sell without internet too. So the receipt is printed FIRST (the
-- device is in the store) and the sale reaches Prody when the internet is back.
-- For that the sale numbers (УНП) are handed out in advance, in blocks per seller and
-- device, and a sale carries its own id so sending it twice records it once.
--
-- 1. products.vat_group: the VAT group the receipt line is printed in (А 0 %, Б 20 %,
--    В 20 % fuel, Г 9 %). Default Б.
-- 2. users.fiscal_operator_code: the 4-digit seller code inside the УНП, given with
--    the seller's first block of numbers.
-- 3. fiscal_devices: one device per store. Without an active one the store sells
--    exactly as before, so this can go to production before any store uses it.
-- 4. fiscal_unp_blocks + fiscal_reserve_block(): blocks of УНП numbers.
-- 5. sale_groups: one row per till sale, keyed by the id the till made; a sale sent
--    again (after a lost answer, or from the queue) is recorded once.
-- 6. fiscal_receipts + fiscal_record_receipt(): every printed receipt (sale or сторно)
--    with its УНП, what was sent and what the device answered. Never deleted.
-- 7. fiscal_operations: X/Z reports, money in/out, duplicates.
-- 8. record_till_sale(): writes a till sale whose receipt is already printed, in one
--    transaction, once. Stock that is not there any more (sold offline twice) does
--    not stop it: the customer has paid and has the receipt. It is reported instead.
--
-- Additive: the app before this change reads none of it. Server only (service_role).

-- 1 ---------------------------------------------------------------------------
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS vat_group text NOT NULL DEFAULT 'Б';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_vat_group_check') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_vat_group_check CHECK (vat_group IN ('А', 'Б', 'В', 'Г'));
  END IF;
END $$;
COMMENT ON COLUMN public.products.vat_group IS
  'ДДС група on the fiscal receipt: А 0 %, Б 20 %, В 20 % (fuel), Г 9 %.';

-- 2 ---------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS fiscal_operator_code text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_fiscal_operator_code_check') THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_fiscal_operator_code_check CHECK (fiscal_operator_code ~ '^[0-9]{4}$');
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS users_fiscal_operator_code_key
  ON public.users (fiscal_operator_code) WHERE fiscal_operator_code IS NOT NULL;
COMMENT ON COLUMN public.users.fiscal_operator_code IS
  'Seller code (4 digits) inside the УНП of fiscal receipts. Given with the first block of numbers.';

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_devices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  -- The printer's id in ErpNet.FP (GET /printers), e.g. dt517985.
  printer_id        text NOT NULL CONSTRAINT fiscal_devices_printer_id_check CHECK (printer_id ~ '^[A-Za-z0-9_.-]{1,64}$'),
  -- Индивидуален номер на ФУ: 2 letters + 6 digits. The first part of every УНП.
  serial_number     text NOT NULL CONSTRAINT fiscal_devices_serial_check CHECK (serial_number ~ '^[A-Z]{2}[0-9]{6}$'),
  bridge_url        text NOT NULL DEFAULT 'http://localhost:8001'
                    CONSTRAINT fiscal_devices_bridge_url_check CHECK (bridge_url ~ '^https?://[^\s/]+(:[0-9]+)?$'),
  -- Some devices (Tremol) want an operator number and password with every receipt.
  operator          text CONSTRAINT fiscal_devices_operator_check CHECK (operator IS NULL OR char_length(operator) <= 10),
  operator_password text CONSTRAINT fiscal_devices_operator_password_check CHECK (operator_password IS NULL OR char_length(operator_password) <= 20),
  model             text,
  -- The card terminal is wired to the device (Datecs: pinpad on the cash register).
  -- A card payment then makes the device send the sum to the terminal and print the slip.
  card_terminal     boolean NOT NULL DEFAULT false,
  is_active         boolean NOT NULL DEFAULT true,
  -- The first sequence number (inside the УНП) not yet handed out in a block.
  next_sale_seq     bigint NOT NULL DEFAULT 1 CONSTRAINT fiscal_devices_seq_check CHECK (next_sale_seq BETWEEN 1 AND 9999999),
  created_by        uuid REFERENCES public.users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
-- One active device per store: the till must know which one prints.
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_devices_one_active_per_store
  ON public.fiscal_devices (store_id) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_devices_serial_key ON public.fiscal_devices (serial_number);

ALTER TABLE public.fiscal_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_devices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.fiscal_devices TO service_role;
COMMENT ON TABLE public.fiscal_devices IS
  'Fiscal device of a store (Настройки → Касови апарати), reached through ErpNet.FP in the store. Server only.';

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_unp_blocks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      uuid NOT NULL REFERENCES public.fiscal_devices(id) ON DELETE RESTRICT,
  user_id        uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  operator_code  text NOT NULL CONSTRAINT fiscal_unp_blocks_code_check CHECK (operator_code ~ '^[0-9]{4}$'),
  seq_from       bigint NOT NULL,
  seq_to         bigint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_unp_blocks_range_check CHECK (seq_from >= 1 AND seq_to >= seq_from AND seq_to <= 9999999)
);
CREATE INDEX IF NOT EXISTS fiscal_unp_blocks_device_user_idx ON public.fiscal_unp_blocks (device_id, user_id, seq_from);

ALTER TABLE public.fiscal_unp_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_unp_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.fiscal_unp_blocks TO service_role;
COMMENT ON TABLE public.fiscal_unp_blocks IS
  'УНП numbers handed to a seller on a device in advance, so the till can print without internet. Server only.';

-- Hands the seller the next p_count numbers of the device (and a seller code, the
-- next free one, if they have none yet).
CREATE OR REPLACE FUNCTION public.fiscal_reserve_block(p_device uuid, p_user uuid, p_count int)
RETURNS public.fiscal_unp_blocks
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq  bigint;
  v_code text;
  v_row  public.fiscal_unp_blocks;
BEGIN
  IF p_count IS NULL OR p_count < 1 OR p_count > 500 THEN
    RAISE EXCEPTION 'block size must be 1..500, got %', p_count USING ERRCODE = '22023';
  END IF;

  SELECT next_sale_seq INTO v_seq FROM public.fiscal_devices WHERE id = p_device AND is_active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fiscal device % is not active', p_device USING ERRCODE = 'P0002';
  END IF;
  IF v_seq + p_count - 1 > 9999999 THEN
    RAISE EXCEPTION 'device % has run out of sale numbers', p_device USING ERRCODE = '22023';
  END IF;

  SELECT fiscal_operator_code INTO v_code FROM public.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user % not found', p_user USING ERRCODE = 'P0002';
  END IF;
  IF v_code IS NULL THEN
    -- Serialise code assignment so two first blocks cannot take the same code.
    PERFORM pg_advisory_xact_lock(hashtext('fiscal_operator_code'));
    SELECT lpad((coalesce(max(fiscal_operator_code::int), 0) + 1)::text, 4, '0') INTO v_code
      FROM public.users WHERE fiscal_operator_code IS NOT NULL;
    UPDATE public.users SET fiscal_operator_code = v_code WHERE id = p_user;
  END IF;

  UPDATE public.fiscal_devices SET next_sale_seq = v_seq + p_count, updated_at = now() WHERE id = p_device;

  INSERT INTO public.fiscal_unp_blocks (device_id, user_id, operator_code, seq_from, seq_to)
  VALUES (p_device, p_user, v_code, v_seq, v_seq + p_count - 1)
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;

REVOKE ALL ON FUNCTION public.fiscal_reserve_block(uuid, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_reserve_block(uuid, uuid, int) TO service_role;

-- 5 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sale_groups (
  -- The id the till made for the sale; every sales row of it has this sale_group_id.
  id                 uuid PRIMARY KEY,
  store_id           uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  sold_by            uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  payment_method     text NOT NULL CONSTRAINT sale_groups_payment_check CHECK (payment_method IN ('cash', 'card')),
  -- When the customer paid, by the till's clock (differs from created_at for a sale
  -- that waited for the internet).
  sold_at            timestamptz NOT NULL,
  -- Recorded from the till's queue after the internet was back.
  from_offline_queue boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sale_groups_store_idx ON public.sale_groups (store_id, sold_at);

ALTER TABLE public.sale_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sale_groups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.sale_groups TO service_role;
COMMENT ON TABLE public.sale_groups IS
  'One row per till sale, keyed by the id the till made, so a sale sent twice is recorded once. Server only.';

-- 6 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_receipts (
  -- Made by the till, so a receipt sent twice is recorded once.
  id                     uuid PRIMARY KEY,
  device_id              uuid NOT NULL REFERENCES public.fiscal_devices(id) ON DELETE RESTRICT,
  store_id               uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  kind                   text NOT NULL CONSTRAINT fiscal_receipts_kind_check CHECK (kind IN ('sale', 'reversal')),
  -- The till sale the receipt is for.
  sale_group_id          uuid NOT NULL,
  -- A сторно is for one sale row; that row is voided when the сторно is recorded.
  sale_id                uuid REFERENCES public.sales(id) ON DELETE RESTRICT,
  original_id            uuid REFERENCES public.fiscal_receipts(id) ON DELETE RESTRICT,
  reason                 text CONSTRAINT fiscal_receipts_reason_check
                         CHECK (reason IS NULL OR reason IN ('operator-error', 'refund', 'tax-base-reduction')),
  unp                    text NOT NULL CONSTRAINT fiscal_receipts_unp_check CHECK (unp ~ '^[A-Z]{2}[0-9]{6}-[0-9]{4}-[0-9]{7}$'),
  payment_method         text NOT NULL CONSTRAINT fiscal_receipts_payment_check CHECK (payment_method IN ('cash', 'card')),
  amount                 numeric(12, 2) NOT NULL CONSTRAINT fiscal_receipts_amount_check CHECK (amount > 0),
  -- Exactly what went to ErpNet.FP.
  request                jsonb NOT NULL,
  receipt_number         text,
  receipt_datetime       text,
  fiscal_memory_serial   text,
  -- The device's answer was lost and the seller said the receipt came out.
  confirmed_by_hand      boolean NOT NULL DEFAULT false,
  printed_at             timestamptz NOT NULL,
  created_by             uuid NOT NULL REFERENCES public.users(id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_receipts_reversal_shape CHECK (
    (kind = 'sale' AND original_id IS NULL AND reason IS NULL AND sale_id IS NULL)
    OR (kind = 'reversal' AND original_id IS NOT NULL AND reason IS NOT NULL AND sale_id IS NOT NULL)
  ),
  CONSTRAINT fiscal_receipts_number_check CHECK (confirmed_by_hand OR receipt_number IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_receipts_sale_unp_key ON public.fiscal_receipts (unp) WHERE kind = 'sale';
-- One receipt per till sale; one сторно per sale row.
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_receipts_one_per_sale
  ON public.fiscal_receipts (sale_group_id) WHERE kind = 'sale';
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_receipts_one_reversal_per_row
  ON public.fiscal_receipts (sale_id) WHERE kind = 'reversal';
CREATE INDEX IF NOT EXISTS fiscal_receipts_store_idx ON public.fiscal_receipts (store_id, printed_at);

ALTER TABLE public.fiscal_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_receipts FROM PUBLIC, anon, authenticated;
-- No UPDATE and no DELETE: a printed receipt is a fact.
GRANT SELECT, INSERT ON public.fiscal_receipts TO service_role;
COMMENT ON TABLE public.fiscal_receipts IS
  'Every fiscal receipt and сторно printed from Prody, with its УНП and the device''s answer. Never changed or deleted. Server only.';

-- Records a printed receipt. A sale's УНП must come from a block handed to this
-- seller on this device; a сторно must carry the УНП of its original. Sending the
-- same receipt again returns the stored row and changes nothing.
CREATE OR REPLACE FUNCTION public.fiscal_record_receipt(
  p_id uuid,
  p_device uuid,
  p_user uuid,
  p_kind text,
  p_sale_group uuid,
  p_unp text,
  p_payment text,
  p_amount numeric,
  p_request jsonb,
  p_receipt_number text,
  p_receipt_datetime text,
  p_fiscal_memory_serial text,
  p_confirmed_by_hand boolean,
  p_printed_at timestamptz,
  p_original uuid DEFAULT NULL,
  p_sale uuid DEFAULT NULL,
  p_reason text DEFAULT NULL
) RETURNS public.fiscal_receipts
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row    public.fiscal_receipts;
  v_device public.fiscal_devices;
  v_orig   public.fiscal_receipts;
  v_code   text;
  v_seq    bigint;
BEGIN
  SELECT * INTO v_row FROM public.fiscal_receipts WHERE id = p_id;
  IF FOUND THEN
    IF v_row.unp <> p_unp OR v_row.kind <> p_kind THEN
      RAISE EXCEPTION 'receipt % was recorded with other data', p_id USING ERRCODE = '23505';
    END IF;
    RETURN v_row;
  END IF;

  -- Not only active devices: a sale printed offline may arrive after the device
  -- was switched off in the settings.
  SELECT * INTO v_device FROM public.fiscal_devices WHERE id = p_device;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fiscal device % not found', p_device USING ERRCODE = 'P0002';
  END IF;

  IF p_kind = 'sale' THEN
    IF p_unp !~ '^[A-Z]{2}[0-9]{6}-[0-9]{4}-[0-9]{7}$' OR split_part(p_unp, '-', 1) <> v_device.serial_number THEN
      RAISE EXCEPTION 'УНП % is not of device %', p_unp, v_device.serial_number USING ERRCODE = '22023';
    END IF;
    v_code := split_part(p_unp, '-', 2);
    v_seq := split_part(p_unp, '-', 3)::bigint;
    IF NOT EXISTS (
      SELECT 1 FROM public.fiscal_unp_blocks
      WHERE device_id = p_device AND user_id = p_user AND operator_code = v_code
        AND v_seq BETWEEN seq_from AND seq_to
    ) THEN
      RAISE EXCEPTION 'УНП % was not handed to this seller', p_unp USING ERRCODE = '22023';
    END IF;
  ELSIF p_kind = 'reversal' THEN
    SELECT * INTO v_orig FROM public.fiscal_receipts WHERE id = p_original;
    IF NOT FOUND OR v_orig.kind <> 'sale' OR v_orig.unp <> p_unp OR v_orig.device_id <> p_device THEN
      RAISE EXCEPTION 'сторно must carry the УНП of its original receipt' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'unknown kind %', p_kind USING ERRCODE = '22023';
  END IF;

  IF (p_request->>'uniqueSaleNumber') IS DISTINCT FROM p_unp THEN
    RAISE EXCEPTION 'the request does not carry УНП %', p_unp USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fiscal_receipts (
    id, device_id, store_id, kind, sale_group_id, sale_id, original_id, reason, unp,
    payment_method, amount, request, receipt_number, receipt_datetime, fiscal_memory_serial,
    confirmed_by_hand, printed_at, created_by
  ) VALUES (
    p_id, p_device, v_device.store_id, p_kind, p_sale_group, p_sale, p_original, p_reason, p_unp,
    p_payment, p_amount, p_request, p_receipt_number, p_receipt_datetime, p_fiscal_memory_serial,
    coalesce(p_confirmed_by_hand, false), p_printed_at, p_user
  ) RETURNING * INTO v_row;
  RETURN v_row;
END $$;

REVOKE ALL ON FUNCTION public.fiscal_record_receipt(uuid, uuid, uuid, text, uuid, text, text, numeric, jsonb, text, text, text, boolean, timestamptz, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_record_receipt(uuid, uuid, uuid, text, uuid, text, text, numeric, jsonb, text, text, text, boolean, timestamptz, uuid, uuid, text)
  TO service_role;

-- 7 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_operations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   uuid NOT NULL REFERENCES public.fiscal_devices(id) ON DELETE RESTRICT,
  store_id    uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  kind        text NOT NULL CONSTRAINT fiscal_operations_kind_check
              CHECK (kind IN ('xreport', 'zreport', 'deposit', 'withdraw', 'duplicate')),
  amount      numeric(12, 2) CONSTRAINT fiscal_operations_amount_check CHECK (amount IS NULL OR amount > 0),
  ok          boolean NOT NULL,
  message     text,
  done_at     timestamptz NOT NULL,
  created_by  uuid NOT NULL REFERENCES public.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_operations_store_idx ON public.fiscal_operations (store_id, done_at);

ALTER TABLE public.fiscal_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_operations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.fiscal_operations TO service_role;
COMMENT ON TABLE public.fiscal_operations IS
  'X/Z reports, money in/out and duplicates done on a store''s fiscal device from Prody. Server only.';

-- 8 ---------------------------------------------------------------------------
-- p_items: [{"product_id": uuid, "quantity": int, "unit_price": numeric}, …], the
-- prices as printed on the receipt. Returns {"duplicate": bool, "sale_ids": [...],
-- "short": [product ids whose stock could not be taken]}.
CREATE OR REPLACE FUNCTION public.record_till_sale(
  p_group uuid,
  p_store uuid,
  p_user uuid,
  p_payment text,
  p_sold_at timestamptz,
  p_offline boolean,
  p_items jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item   jsonb;
  v_id     uuid;
  v_ids    uuid[] := '{}';
  v_short  uuid[] := '{}';
  v_date   date := (p_sold_at AT TIME ZONE 'Europe/Sofia')::date;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'a sale needs at least one item' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.sale_groups (id, store_id, sold_by, payment_method, sold_at, from_offline_queue)
  VALUES (p_group, p_store, p_user, p_payment, p_sold_at, coalesce(p_offline, false))
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    -- Already recorded (the till sent it again): hand back what is there.
    SELECT coalesce(array_agg(id ORDER BY created_at, id), '{}') INTO v_ids FROM public.sales WHERE sale_group_id = p_group;
    RETURN jsonb_build_object('duplicate', true, 'sale_ids', to_jsonb(v_ids), 'short', '[]'::jsonb);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF (v_item->>'quantity')::int IS NULL OR (v_item->>'quantity')::int <= 0
       OR (v_item->>'unit_price')::numeric IS NULL OR (v_item->>'unit_price')::numeric < 0 THEN
      RAISE EXCEPTION 'bad item %', v_item USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_date, sale_group_id, payment_method)
    VALUES ((v_item->>'product_id')::uuid, p_store, p_user, (v_item->>'quantity')::int,
            (v_item->>'unit_price')::numeric, v_date, p_group, p_payment)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;

    BEGIN
      PERFORM public.sell_from_batches((v_item->>'product_id')::uuid, p_store, (v_item->>'quantity')::int,
                                       (v_item->>'unit_price')::numeric, v_id, p_user);
    EXCEPTION WHEN raise_exception THEN
      -- Not enough left in the store's batches: the sale stands (it is on the
      -- receipt), the stock is taken by hand later. Reported to the caller, and the
      -- nightly integrity check lists every sale without a movement.
      v_short := v_short || (v_item->>'product_id')::uuid;
    END;
  END LOOP;

  RETURN jsonb_build_object('duplicate', false, 'sale_ids', to_jsonb(v_ids), 'short', to_jsonb(v_short));
END $$;

REVOKE ALL ON FUNCTION public.record_till_sale(uuid, uuid, uuid, text, timestamptz, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_till_sale(uuid, uuid, uuid, text, timestamptz, boolean, jsonb) TO service_role;
