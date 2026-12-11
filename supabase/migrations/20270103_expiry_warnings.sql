-- Срок на годност: предупреждения 60 и 30 дни преди изтичане и изтекли бройки
-- (Владимир, 2026-12-11).
--
-- The expiry date lives on the delivery line (delivery_items.expiry_date), and for
-- stock from before the deliveries on the product (products.legacy_expiry_date).
-- Every stock batch points to its line, so the units still in a store tell which
-- dates are on its shelves now.
--
-- 1. expiry_auto_from(), batch_expiry(batch): Владимир's rule for lines without a
--    date (see below). expiring_stock(days, store): the units in each store whose date is within
--    `days` days from today (Sofia) or already past, per product, date and lot,
--    with their cost. One call for the cards on „Задачи“, the till, the morning
--    hints and the CEO box, instead of reading every batch.
-- 2. expiry_checks: what people did with a warning. „Видях“ at 60 and at 30 days
--    (one row per store, product, date and level: the card goes away and comes
--    back at the next level), and „Извадих от продажба“ for expired units.
-- 3. write_off_expired(...): takes N expired units of one date out of a store in
--    one transaction, from the batches with that date (not the oldest ones), with
--    a 'correction' movement and a stock_corrections row (reason 'expired'), so
--    the product history shows it like any other correction. Refuses more units
--    than the store has with that date, and a date that is not past yet (a line
--    received today without a date counts as expired already).
--
-- Additive: the app before this change does not read any of it.
-- Server only: RLS on, no policies; functions for service_role only.

-- 1 ---------------------------------------------------------------------------
-- Владимир's rule (card, 11.12): a delivery line received WITHOUT an expiry date
-- counts as expiring on the day it was received. Only for lines received from the
-- day this migration runs (expiry_auto_from): older lines and stock from before
-- the deliveries without a date stay without a warning, else almost the whole
-- stock would turn „expired“ at once. Such rows come back with auto = true, so
-- the app asks to type the real date or take the units out of sale.
DO $$
BEGIN
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION public.expiry_auto_from() RETURNS date
    LANGUAGE sql IMMUTABLE SET search_path TO '' AS $b$SELECT %L::date$b$
  $f$, (now() AT TIME ZONE 'Europe/Sofia')::date);
END $$;

REVOKE ALL ON FUNCTION public.expiry_auto_from() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expiry_auto_from() TO service_role;

COMMENT ON FUNCTION public.expiry_auto_from() IS
  'Delivery lines received from this day without an expiry date count as expiring on the day of receipt.';

-- The date each batch counts with: the line's date; else, for a line received
-- from expiry_auto_from() on, the day it was received (its first batch, in Офис);
-- else, for stock without a delivery line, the product's „наличност без доставка“.
CREATE OR REPLACE FUNCTION public.batch_expiry(p_batch uuid)
RETURNS TABLE (expiry_date date, auto boolean)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT
    CASE
      WHEN sb.delivery_item_id IS NULL THEN p.legacy_expiry_date
      WHEN di.expiry_date IS NOT NULL THEN di.expiry_date
      WHEN r.received >= public.expiry_auto_from() THEN r.received
    END,
    sb.delivery_item_id IS NOT NULL AND di.expiry_date IS NULL AND r.received >= public.expiry_auto_from()
  FROM public.stock_batches sb
  JOIN public.products p ON p.id = sb.product_id
  LEFT JOIN public.delivery_items di ON di.id = sb.delivery_item_id
  LEFT JOIN LATERAL (
    SELECT (min(f.created_at) AT TIME ZONE 'Europe/Sofia')::date AS received
    FROM public.stock_batches f WHERE f.delivery_item_id = sb.delivery_item_id
  ) r ON sb.delivery_item_id IS NOT NULL
  WHERE sb.id = p_batch
$$;

REVOKE ALL ON FUNCTION public.batch_expiry(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.batch_expiry(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.expiring_stock(p_days integer DEFAULT 60, p_store uuid DEFAULT NULL)
RETURNS TABLE (
  store_id         uuid,
  product_id       uuid,
  expiry_date      date,
  lot_number       text,
  quantity         bigint,
  cost             numeric,
  auto             boolean,
  delivery_item_id uuid
)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  WITH b AS (
    SELECT sb.store_id, sb.product_id, sb.quantity_remaining, coalesce(sb.unit_cost, 0) AS unit_cost,
           e.expiry_date, e.auto,
           CASE WHEN e.auto THEN sb.delivery_item_id END AS auto_item,
           nullif(btrim(CASE WHEN sb.delivery_item_id IS NULL THEN p.legacy_lot_number ELSE di.lot_number END), '') AS lot_number
    FROM public.stock_batches sb
    JOIN public.products p ON p.id = sb.product_id
    LEFT JOIN public.delivery_items di ON di.id = sb.delivery_item_id
    CROSS JOIN LATERAL public.batch_expiry(sb.id) e
    WHERE sb.quantity_remaining > 0
      AND (p_store IS NULL OR sb.store_id = p_store)
  )
  SELECT b.store_id, b.product_id, b.expiry_date, b.lot_number,
         sum(b.quantity_remaining)::bigint, sum(b.quantity_remaining * b.unit_cost), b.auto, b.auto_item
  FROM b
  WHERE b.expiry_date IS NOT NULL
    AND b.expiry_date <= (now() AT TIME ZONE 'Europe/Sofia')::date + greatest(coalesce(p_days, 60), 0)
  GROUP BY b.store_id, b.product_id, b.expiry_date, b.lot_number, b.auto, b.auto_item
$$;

REVOKE ALL ON FUNCTION public.expiring_stock(integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expiring_stock(integer, uuid) TO service_role;

COMMENT ON FUNCTION public.expiring_stock(integer, uuid) IS
  'Units per store, product, expiry date and lot whose date is within p_days days (Sofia) or past; auto = date not typed, counted from the day of receipt. Server only.';

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expiry_checks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    uuid NOT NULL REFERENCES public.stores(id),
  product_id  uuid NOT NULL REFERENCES public.products(id),
  expiry_date date NOT NULL,
  -- 60 / 30: „Видях“ at that many days; 0: expired units taken out of sale.
  level       smallint NOT NULL CONSTRAINT expiry_checks_level_check CHECK (level IN (60, 30, 0)),
  action      text NOT NULL CONSTRAINT expiry_checks_action_check CHECK (
                (action = 'seen' AND level IN (60, 30)) OR (action = 'written_off' AND level = 0)),
  quantity    integer CONSTRAINT expiry_checks_quantity_check CHECK (quantity IS NULL OR quantity > 0),
  movement_id uuid REFERENCES public.stock_movements(id),
  created_by  uuid REFERENCES public.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One „Видях“ per store, product, date and level (a second click changes nothing).
CREATE UNIQUE INDEX IF NOT EXISTS expiry_checks_seen_uq
  ON public.expiry_checks (store_id, product_id, expiry_date, level) WHERE action = 'seen';
CREATE INDEX IF NOT EXISTS expiry_checks_created_idx ON public.expiry_checks (created_at);

ALTER TABLE public.expiry_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expiry_checks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.expiry_checks TO service_role;

COMMENT ON TABLE public.expiry_checks IS
  'Срок на годност: „Видях“ at 60/30 days and expired units taken out of sale, per store, product and date. Server only.';

-- 3 ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.write_off_expired(
  p_product uuid,
  p_store   uuid,
  p_expiry  date,
  p_qty     integer,
  p_user    uuid,
  p_notes   text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_today    date := (now() AT TIME ZONE 'Europe/Sofia')::date;
  v_before   integer;
  v_left     integer;
  v_take     integer;
  v_batch    record;
  v_cost     numeric;
  v_movement uuid;
  v_check    uuid;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Невалидна бройка' USING ERRCODE = '22023';
  END IF;
  -- Past dates; today's only for lines received today without a date (auto).
  IF p_expiry IS NULL OR p_expiry > v_today THEN
    RAISE EXCEPTION 'Срокът още не е изтекъл' USING ERRCODE = '22023';
  END IF;

  -- Lock the product's batches in the store in the same order as a sale, so it
  -- cannot deadlock with one, then take from the ones with this date.
  PERFORM 1 FROM public.stock_batches
    WHERE product_id = p_product AND store_id = p_store ORDER BY created_at, id FOR UPDATE;
  v_before := public.store_stock_qty(p_product, p_store);

  v_left := p_qty;
  FOR v_batch IN
    SELECT sb.id, sb.quantity_remaining, sb.unit_cost
    FROM public.stock_batches sb
    CROSS JOIN LATERAL public.batch_expiry(sb.id) e
    WHERE sb.product_id = p_product AND sb.store_id = p_store AND sb.quantity_remaining > 0
      AND e.expiry_date = p_expiry AND (p_expiry < v_today OR e.auto)
    ORDER BY sb.created_at, sb.id
  LOOP
    EXIT WHEN v_left = 0;
    v_take := LEAST(v_left, v_batch.quantity_remaining);
    UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
    v_cost := coalesce(v_cost, v_batch.unit_cost);
    v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'В обекта има само % бр. с този срок', p_qty - v_left USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, notes, created_by)
    VALUES (p_product, p_store, NULL, 'correction', -p_qty, coalesce(v_cost, 0),
            coalesce(nullif(btrim(p_notes), ''), 'Изтекъл срок ' || to_char(p_expiry, 'DD.MM.YYYY')), p_user)
    RETURNING id INTO v_movement;

  UPDATE public.products SET quantity_on_hand = GREATEST(0, quantity_on_hand - p_qty) WHERE id = p_product;

  INSERT INTO public.stock_corrections
    (product_id, store_id, movement_id, old_quantity, new_quantity, difference, reason, notes, created_by)
  VALUES (p_product, p_store, v_movement, v_before, v_before - p_qty, -p_qty, 'expired',
          coalesce(nullif(btrim(p_notes), ''), 'Изтекъл срок ' || to_char(p_expiry, 'DD.MM.YYYY')), p_user);

  INSERT INTO public.expiry_checks (store_id, product_id, expiry_date, level, action, quantity, movement_id, created_by)
    VALUES (p_store, p_product, p_expiry, 0, 'written_off', p_qty, v_movement, p_user)
    RETURNING id INTO v_check;

  RETURN jsonb_build_object('movement_id', v_movement, 'check_id', v_check, 'quantity', p_qty,
                            'before', v_before, 'after', v_before - p_qty, 'unit_cost', coalesce(v_cost, 0));
END $$;

REVOKE ALL ON FUNCTION public.write_off_expired(uuid, uuid, date, integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_off_expired(uuid, uuid, date, integer, uuid, text) TO service_role;

COMMENT ON FUNCTION public.write_off_expired(uuid, uuid, date, integer, uuid, text) IS
  'Takes N expired units of one expiry date out of a store (correction + stock_corrections reason expired + expiry_checks). Server only.';
