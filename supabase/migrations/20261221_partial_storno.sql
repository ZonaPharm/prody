-- Частично сторно: сторно на част от бройките на един ред от продажба.
--
-- Until now a sale row (one product of a sale) could only be voided whole. A
-- customer who bought 3 and returns 1 had to have all 3 stornoed.
--
-- void_sale_units() splits the row in one transaction:
--   * the original row keeps the units the customer keeps (quantity − N);
--   * a new row with the N units returned, voided, split_from = the original.
--     Same sale group, product, store, seller, price, date and payment method,
--     so every report that sums quantity × sale_price over voided = false is
--     right without a change, and the returned row shows as „сторнирана“;
--   * the N units go back to the same store (a batch at the sale's cost and a
--     'void' movement on the new row), the product counter goes up by N;
--   * with a касов бон, the сторно receipt (only those N units, carrying the
--     original УНП) is recorded in the same transaction, on the new row.
--
-- The new row's id is made by the app (p_part), so a request sent twice
-- (double click, lost answer) is written once.
--
-- sales_profit_by_day: the 'sell' movements stay on the original row (they are
-- the stock ledger and are never changed), so its cost is now taken for the
-- units still sold only (cost × quantity / units moved).
--
-- Additive: old code reads none of it. Functions: service_role only.

-- 1 ---------------------------------------------------------------------------
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS split_from uuid REFERENCES public.sales(id);
CREATE INDEX IF NOT EXISTS sales_split_from_idx ON public.sales (split_from) WHERE split_from IS NOT NULL;
COMMENT ON COLUMN public.sales.split_from IS
  'Units returned by a partial сторно: the original row they were split from (its quantity was lowered by as many). The row itself is voided.';

-- 2 ---------------------------------------------------------------------------
-- p_fiscal (only for a sale with a касов бон): the сторно receipt as printed,
-- {"id", "device_id", "unp", "payment", "request", "receipt_number",
--  "receipt_datetime", "fiscal_memory_serial", "confirmed_by_hand",
--  "printed_at", "original_id", "reason"}.
CREATE OR REPLACE FUNCTION public.void_sale_units(
  p_sale     uuid,
  p_quantity integer,
  p_user     uuid,
  p_part     uuid,
  p_fiscal   jsonb DEFAULT NULL,
  p_note     text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_sale  public.sales;
  v_part  public.sales;
  v_cost  numeric;
  v_batch uuid;
BEGIN
  IF p_part IS NULL THEN
    RAISE EXCEPTION 'p_part is required' USING ERRCODE = '22023';
  END IF;

  -- Sent again: already done, nothing changes.
  SELECT * INTO v_part FROM public.sales WHERE id = p_part;
  IF FOUND THEN
    IF v_part.split_from IS DISTINCT FROM p_sale OR v_part.quantity <> p_quantity THEN
      RAISE EXCEPTION 'Този номер на сторно вече е използван' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('sale_id', p_sale, 'part_id', p_part, 'quantity', v_part.quantity, 'duplicate', true);
  END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Продажбата не е намерена' USING ERRCODE = 'P0002';
  END IF;
  IF v_sale.voided IS TRUE THEN
    RAISE EXCEPTION 'Продажбата вече е сторнирана' USING ERRCODE = '55000';
  END IF;
  -- The whole row goes through void_sale; here only a part of it.
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity >= v_sale.quantity THEN
    RAISE EXCEPTION 'Може да се сторнират от 1 до % бр.', v_sale.quantity - 1 USING ERRCODE = '22023';
  END IF;

  UPDATE public.sales SET quantity = quantity - p_quantity WHERE id = p_sale;

  -- A copy of the row (every column, also ones added later) for the units returned.
  INSERT INTO public.sales
  SELECT (jsonb_populate_record(NULL::public.sales, to_jsonb(v_sale) || jsonb_build_object(
    'id', p_part,
    'quantity', p_quantity,
    'voided', true,
    'voided_at', now(),
    'voided_by', p_user,
    'split_from', p_sale,
    'notes', coalesce(p_note, 'Частично сторно')))).*
  RETURNING * INTO v_part;

  -- Back at what the units cost when sold (the original row's 'sell' movements).
  SELECT round(sum(-m.quantity * m.unit_cost) / NULLIF(sum(-m.quantity), 0), 2) INTO v_cost
    FROM public.stock_movements m WHERE m.sale_id = p_sale AND m.type = 'sell';
  IF v_cost IS NULL THEN
    SELECT cost_price INTO v_cost FROM public.products WHERE id = v_sale.product_id;
  END IF;

  INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
    VALUES (v_sale.product_id, v_sale.store_id, p_quantity, coalesce(v_cost, 0))
    RETURNING id INTO v_batch;

  INSERT INTO public.stock_movements
    (product_id, store_id, batch_id, type, quantity, unit_cost, unit_price, sale_id, notes, created_by)
  VALUES
    (v_sale.product_id, v_sale.store_id, v_batch, 'void', p_quantity, coalesce(v_cost, 0),
     v_sale.sale_price, p_part,
     format('Частично сторно: %s от %s бр. — връщане на склад', p_quantity, v_sale.quantity), p_user);

  UPDATE public.products SET quantity_on_hand = quantity_on_hand + p_quantity WHERE id = v_sale.product_id;

  IF p_fiscal IS NOT NULL THEN
    PERFORM public.fiscal_record_receipt(
      (p_fiscal->>'id')::uuid,
      (p_fiscal->>'device_id')::uuid,
      p_user,
      'reversal',
      v_sale.sale_group_id,
      p_fiscal->>'unp',
      p_fiscal->>'payment',
      round(v_sale.sale_price * p_quantity, 2),
      p_fiscal->'request',
      p_fiscal->>'receipt_number',
      p_fiscal->>'receipt_datetime',
      p_fiscal->>'fiscal_memory_serial',
      coalesce((p_fiscal->>'confirmed_by_hand')::boolean, false),
      (p_fiscal->>'printed_at')::timestamptz,
      (p_fiscal->>'original_id')::uuid,
      p_part,
      p_fiscal->>'reason');
  END IF;

  RETURN jsonb_build_object('sale_id', p_sale, 'part_id', p_part, 'quantity', p_quantity,
                            'left', v_sale.quantity - p_quantity, 'duplicate', false);
END $$;

REVOKE ALL ON FUNCTION public.void_sale_units(uuid, integer, uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_sale_units(uuid, integer, uuid, uuid, jsonb, text) TO service_role;

-- 3 ---------------------------------------------------------------------------
-- As in 20261202_ceo_role_turnover, except the cost of a row whose 'sell'
-- movements moved more units than it now holds (part of it stornoed): only
-- the share of the units still sold.
CREATE OR REPLACE FUNCTION public.sales_profit_by_day(p_from date, p_to date)
RETURNS TABLE (sale_date date, store_id uuid, sold_by uuid, revenue numeric, revenue_with_cost numeric, cost numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH s AS (
    SELECT s.id, s.sale_date, s.store_id, s.sold_by, s.quantity,
           s.quantity * s.sale_price AS revenue,
           CASE WHEN p.cost_price > 0 THEN p.cost_price END AS fallback
    FROM public.sales s
    LEFT JOIN public.products p ON p.id = s.product_id
    WHERE s.voided = false
      AND s.sale_date BETWEEN p_from AND p_to
  ),
  mv AS (
    SELECT m.sale_id,
           sum(abs(m.quantity)) AS units,
           sum(abs(m.quantity) * coalesce(CASE WHEN m.unit_cost > 0 THEN m.unit_cost END, s.fallback)) AS cost,
           bool_or(coalesce(CASE WHEN m.unit_cost > 0 THEN m.unit_cost END, s.fallback) IS NULL) AS unknown
    FROM public.stock_movements m
    JOIN s ON s.id = m.sale_id
    WHERE m.type = 'sell'
    GROUP BY m.sale_id
  ),
  line AS (
    SELECT s.sale_date, s.store_id, s.sold_by, s.revenue,
           CASE
             WHEN coalesce(mv.unknown, false) THEN NULL
             WHEN s.quantity - coalesce(mv.units, 0) > 0 AND s.fallback IS NULL THEN NULL
             WHEN mv.units > s.quantity THEN mv.cost * s.quantity / mv.units
             ELSE coalesce(mv.cost, 0) + greatest(s.quantity - coalesce(mv.units, 0), 0) * coalesce(s.fallback, 0)
           END AS line_cost
    FROM s
    LEFT JOIN mv ON mv.sale_id = s.id
  )
  SELECT l.sale_date, l.store_id, l.sold_by,
         sum(l.revenue),
         coalesce(sum(l.revenue) FILTER (WHERE l.line_cost IS NOT NULL), 0),
         coalesce(sum(l.line_cost), 0)
  FROM line l
  GROUP BY l.sale_date, l.store_id, l.sold_by
$$;

REVOKE ALL ON FUNCTION public.sales_profit_by_day(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_profit_by_day(date, date) TO service_role;
