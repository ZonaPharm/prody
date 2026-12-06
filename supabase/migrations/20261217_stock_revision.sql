-- Stock revision (ревизия), atomic void and correction, and a nightly ledger check.
--
-- 1. Every change to stock in one database transaction.
--    Сторно (/api/sales/void) and корекция (/api/inventory/correct) changed the
--    batches from JS: read, compute, write, each step a separate call whose
--    result was not checked. Two clicks on „Сторно“ in quick succession both saw
--    voided = false and returned the units twice. A correction typed while the
--    store was selling wrote back a total read before the sale, undoing it.
--    void_sale and correct_stock lock what they change and do it all or nothing.
--
-- 2. Ревизия: an admin counts a whole store on one screen. Each line keeps the
--    system quantity AT THE MOMENT it was counted, so a sale made while the
--    count is going on is not counted as a shortage: on „Потвърди“ only
--    counted − system-at-count is applied to the stock as it is then. Lines are
--    applied as ordinary corrections ('correction' movement + stock_corrections,
--    reason inventory_count), so the product history shows them like any other.
--
-- 3. stock_ledger_drift(): for every product and store, the batches must equal
--    the sum of the stock movements. Before 30 August 2026 sales wrote no
--    movement, so today's difference is frozen once into stock_ledger_baseline;
--    the nightly check reports only drift that appears after this migration —
--    a change to the batches with no movement behind it.
--
-- No new movement type: stock_movements_type_check is not touched.
-- All functions: SECURITY INVOKER, service_role only (the API checks who may).

-- 1 ---------------------------------------------------------------------------
-- Adds p_delta units of a product to a store's batches (negative: takes them,
-- oldest first) and writes one 'correction' movement. Batches are locked in
-- (created_at, id) order like sell_from_batches, so it cannot deadlock with a
-- sale. Taking more than the store holds raises. Returns the movement id.
CREATE OR REPLACE FUNCTION public.adjust_store_stock(
  p_product uuid,
  p_store   uuid,
  p_delta   integer,
  p_user    uuid,
  p_notes   text
) RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_batch    record;
  v_left     integer;
  v_take     integer;
  v_cost     numeric;
  v_newest   uuid;
  v_movement uuid;
BEGIN
  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'delta must not be zero' USING ERRCODE = '22023';
  END IF;

  IF p_delta < 0 THEN
    v_left := -p_delta;
    FOR v_batch IN
      SELECT id, quantity_remaining, unit_cost FROM public.stock_batches
      WHERE product_id = p_product AND store_id = p_store AND quantity_remaining > 0
      ORDER BY created_at, id
      FOR UPDATE
    LOOP
      EXIT WHEN v_left = 0;
      v_take := LEAST(v_left, v_batch.quantity_remaining);
      UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
      v_cost := coalesce(v_cost, v_batch.unit_cost);
      v_left := v_left - v_take;
    END LOOP;
    IF v_left > 0 THEN
      RAISE EXCEPTION 'Недостатъчна наличност: липсват % бр.', v_left USING ERRCODE = 'P0001';
    END IF;
  ELSE
    -- Added to the newest batch with stock (its cost), else a new batch at the
    -- product's last known cost.
    SELECT id, unit_cost INTO v_newest, v_cost FROM public.stock_batches
      WHERE product_id = p_product AND store_id = p_store AND quantity_remaining > 0
      ORDER BY created_at DESC, id DESC LIMIT 1
      FOR UPDATE;
    IF v_newest IS NOT NULL THEN
      UPDATE public.stock_batches SET quantity_remaining = quantity_remaining + p_delta WHERE id = v_newest;
    ELSE
      SELECT coalesce(
               (SELECT unit_cost FROM public.stock_batches WHERE product_id = p_product
                 ORDER BY created_at DESC, id DESC LIMIT 1),
               (SELECT cost_price FROM public.products WHERE id = p_product),
               0)
        INTO v_cost;
      INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
        VALUES (p_product, p_store, p_delta, v_cost) RETURNING id INTO v_newest;
    END IF;
  END IF;

  INSERT INTO public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, notes, created_by)
    VALUES (p_product, p_store, CASE WHEN p_delta > 0 THEN v_newest END, 'correction', p_delta,
            coalesce(v_cost, 0), p_notes, p_user)
    RETURNING id INTO v_movement;

  -- Relative, in the same transaction, like sell_from_batches.
  UPDATE public.products SET quantity_on_hand = GREATEST(0, quantity_on_hand + p_delta) WHERE id = p_product;

  RETURN v_movement;
END $$;

REVOKE ALL ON FUNCTION public.adjust_store_stock(uuid, uuid, integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_store_stock(uuid, uuid, integer, uuid, text) TO service_role;

-- Current quantity of a product in a store, from the batches.
CREATE OR REPLACE FUNCTION public.store_stock_qty(p_product uuid, p_store uuid)
RETURNS integer
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
  SELECT coalesce(sum(quantity_remaining), 0)::integer FROM public.stock_batches
  WHERE product_id = p_product AND store_id = p_store AND quantity_remaining > 0
$$;
REVOKE ALL ON FUNCTION public.store_stock_qty(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_stock_qty(uuid, uuid) TO service_role;

-- Units sent to a store and not yet received there. A sent shipment's stock is
-- already in the store's batches (sellable on sending) but not on its shelf
-- until it arrives, so a count compares the shelf with stock minus these.
CREATE OR REPLACE FUNCTION public.store_on_the_way(p_product uuid, p_store uuid)
RETURNS integer
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
  SELECT coalesce(sum(l.qty), 0)::integer
  FROM public.shipment_lines l JOIN public.shipments s ON s.id = l.shipment_id
  WHERE l.product_id = p_product AND s.store_id = p_store AND s.status = 'sent'
$$;
REVOKE ALL ON FUNCTION public.store_on_the_way(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_on_the_way(uuid, uuid) TO service_role;

-- 2 ---------------------------------------------------------------------------
-- „Инвентаризация“ (one product): set the store's quantity to p_actual. The
-- difference is taken against the stock as it is under the lock, not as the
-- screen last showed it. p_expected (optional): the quantity the person saw;
-- if the stock changed since (a sale), the function refuses with 40001 and the
-- screen shows the new number instead of silently overwriting.
CREATE OR REPLACE FUNCTION public.correct_stock(
  p_product  uuid,
  p_store    uuid,
  p_actual   integer,
  p_reason   text,
  p_notes    text,
  p_user     uuid,
  p_expected integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_now      integer;
  v_diff     integer;
  v_movement uuid;
  v_row      public.stock_corrections;
BEGIN
  IF p_actual IS NULL OR p_actual < 0 THEN
    RAISE EXCEPTION 'Невалидна бройка' USING ERRCODE = '22023';
  END IF;

  -- Lock the product's batches in the store first, so no sale moves them
  -- between reading and writing.
  PERFORM 1 FROM public.stock_batches
    WHERE product_id = p_product AND store_id = p_store ORDER BY created_at, id FOR UPDATE;
  v_now := public.store_stock_qty(p_product, p_store);

  IF p_expected IS NOT NULL AND p_expected <> v_now THEN
    RAISE EXCEPTION 'Наличността се промени: сега е % бр.', v_now USING ERRCODE = '40001';
  END IF;

  v_diff := p_actual - v_now;
  IF v_diff = 0 THEN
    RAISE EXCEPTION 'Няма разлика в наличностите' USING ERRCODE = '22023';
  END IF;

  v_movement := public.adjust_store_stock(p_product, p_store, v_diff, p_user, p_notes);

  INSERT INTO public.stock_corrections
    (product_id, store_id, movement_id, old_quantity, new_quantity, difference, reason, notes, created_by)
  VALUES (p_product, p_store, v_movement, v_now, p_actual, v_diff, p_reason, p_notes, p_user)
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END $$;

REVOKE ALL ON FUNCTION public.correct_stock(uuid, uuid, integer, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_stock(uuid, uuid, integer, text, text, uuid, integer) TO service_role;

-- 3 ---------------------------------------------------------------------------
-- Сторно of one sale row: marks it voided and puts the units back in its store,
-- once. A second call (double click, retry) raises 'already voided' and changes
-- nothing. The units go back at the cost they left with (the sale's 'sell'
-- movements), else the product's cost, else 0.
CREATE OR REPLACE FUNCTION public.void_sale(
  p_sale uuid,
  p_user uuid,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_sale  public.sales;
  v_cost  numeric;
  v_batch uuid;
BEGIN
  UPDATE public.sales SET voided = true, voided_at = now(), voided_by = p_user
    WHERE id = p_sale AND voided IS NOT TRUE
    RETURNING * INTO v_sale;
  IF v_sale.id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.sales WHERE id = p_sale) THEN
      RAISE EXCEPTION 'Продажбата вече е сторнирана' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'Продажбата не е намерена' USING ERRCODE = 'P0002';
  END IF;

  SELECT round(sum(-m.quantity * m.unit_cost) / NULLIF(sum(-m.quantity), 0), 2) INTO v_cost
    FROM public.stock_movements m WHERE m.sale_id = p_sale AND m.type = 'sell';
  IF v_cost IS NULL THEN
    SELECT cost_price INTO v_cost FROM public.products WHERE id = v_sale.product_id;
  END IF;

  INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
    VALUES (v_sale.product_id, v_sale.store_id, v_sale.quantity, coalesce(v_cost, 0))
    RETURNING id INTO v_batch;

  INSERT INTO public.stock_movements
    (product_id, store_id, batch_id, type, quantity, unit_cost, unit_price, sale_id, notes, created_by)
  VALUES
    (v_sale.product_id, v_sale.store_id, v_batch, 'void', v_sale.quantity, coalesce(v_cost, 0),
     v_sale.sale_price, v_sale.id, coalesce(p_note, 'Сторнирана продажба — връщане на склад'), p_user);

  UPDATE public.products SET quantity_on_hand = quantity_on_hand + v_sale.quantity WHERE id = v_sale.product_id;

  RETURN jsonb_build_object('sale_id', v_sale.id, 'product_id', v_sale.product_id,
                            'store_id', v_sale.store_id, 'quantity', v_sale.quantity);
END $$;

REVOKE ALL ON FUNCTION public.void_sale(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_sale(uuid, uuid, text) TO service_role;

-- 4 ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.stock_count_number_seq;

CREATE TABLE IF NOT EXISTS public.stock_counts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number       integer UNIQUE NOT NULL DEFAULT nextval('public.stock_count_number_seq'),
  store_id     uuid NOT NULL REFERENCES public.stores(id),
  status       text NOT NULL DEFAULT 'open'
               CONSTRAINT stock_counts_status_check CHECK (status IN ('open', 'applied', 'cancelled')),
  notes        text,
  started_by   uuid NOT NULL REFERENCES public.users(id),
  started_at   timestamptz NOT NULL DEFAULT now(),
  closed_by    uuid REFERENCES public.users(id),
  closed_at    timestamptz,
  -- Filled on „Потвърди“: lines counted, lines changed, units +/−.
  summary      jsonb
);
-- One open revision per store at a time.
CREATE UNIQUE INDEX IF NOT EXISTS stock_counts_one_open_per_store
  ON public.stock_counts (store_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.stock_count_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id     uuid NOT NULL REFERENCES public.stock_counts(id) ON DELETE CASCADE,
  product_id   uuid NOT NULL REFERENCES public.products(id),
  counted_qty  integer NOT NULL CONSTRAINT stock_count_lines_counted_check CHECK (counted_qty >= 0),
  -- What should be on the shelf when this line was last counted: the store's
  -- stock minus what is on the way to it (store_on_the_way).
  system_qty   integer NOT NULL,
  counted_by   uuid NOT NULL REFERENCES public.users(id),
  counted_at   timestamptz NOT NULL DEFAULT now(),
  -- Filled on „Потвърди“.
  applied_diff integer,
  movement_id  uuid REFERENCES public.stock_movements(id),
  CONSTRAINT stock_count_lines_product_key UNIQUE (count_id, product_id)
);
CREATE INDEX IF NOT EXISTS stock_count_lines_product_idx ON public.stock_count_lines (product_id);

ALTER TABLE public.stock_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_count_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_counts, public.stock_count_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_counts, public.stock_count_lines TO service_role;
COMMENT ON TABLE public.stock_counts IS 'Ревизия: a full count of one store by an admin. Written only by the stock_count_* functions.';

-- Starts a revision of a store, or returns the one already open there.
CREATE OR REPLACE FUNCTION public.stock_count_start(p_store uuid, p_user uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.stock_counts WHERE store_id = p_store AND status = 'open';
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.stock_counts (store_id, started_by) VALUES (p_store, p_user)
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN  -- started by someone else a moment ago
    SELECT id INTO v_id FROM public.stock_counts WHERE store_id = p_store AND status = 'open';
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.stock_count_start(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_count_start(uuid, uuid) TO service_role;

-- Writes what was counted for one product (NULL clears the line). Keeps what
-- should be on the shelf at this moment next to it. Returns the line, or NULL
-- if cleared.
CREATE OR REPLACE FUNCTION public.stock_count_set(p_count uuid, p_product uuid, p_qty integer, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_count public.stock_counts;
  v_line  public.stock_count_lines;
BEGIN
  SELECT * INTO v_count FROM public.stock_counts WHERE id = p_count FOR SHARE;
  IF v_count.id IS NULL THEN RAISE EXCEPTION 'Ревизията не е намерена' USING ERRCODE = 'P0002'; END IF;
  IF v_count.status <> 'open' THEN RAISE EXCEPTION 'Ревизията е приключена' USING ERRCODE = '55000'; END IF;

  IF p_qty IS NULL THEN
    DELETE FROM public.stock_count_lines WHERE count_id = p_count AND product_id = p_product;
    RETURN NULL;
  END IF;
  IF p_qty < 0 OR p_qty > 100000 THEN RAISE EXCEPTION 'Невалидна бройка' USING ERRCODE = '22023'; END IF;

  INSERT INTO public.stock_count_lines (count_id, product_id, counted_qty, system_qty, counted_by)
  VALUES (p_count, p_product, p_qty,
          public.store_stock_qty(p_product, v_count.store_id) - public.store_on_the_way(p_product, v_count.store_id),
          p_user)
  ON CONFLICT (count_id, product_id) DO UPDATE
    SET counted_qty = EXCLUDED.counted_qty, system_qty = EXCLUDED.system_qty,
        counted_by = EXCLUDED.counted_by, counted_at = now()
  RETURNING * INTO v_line;
  RETURN to_jsonb(v_line);
END $$;
REVOKE ALL ON FUNCTION public.stock_count_set(uuid, uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_count_set(uuid, uuid, integer, uuid) TO service_role;

-- „Потвърди“: applies every counted line whose count differs from the system
-- quantity at count time. The difference is added to the stock as it is now
-- (sales since the count stay sold); never below 0. One transaction: all lines
-- or none.
CREATE OR REPLACE FUNCTION public.stock_count_apply(p_count uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_count   public.stock_counts;
  v_line    record;
  v_now     integer;
  v_diff    integer;
  v_new     integer;
  v_mv      uuid;
  v_note    text;
  v_changed integer := 0;
  v_plus    integer := 0;
  v_minus   integer := 0;
  v_lines   integer := 0;
  v_summary jsonb;
BEGIN
  SELECT * INTO v_count FROM public.stock_counts WHERE id = p_count FOR UPDATE;
  IF v_count.id IS NULL THEN RAISE EXCEPTION 'Ревизията не е намерена' USING ERRCODE = 'P0002'; END IF;
  IF v_count.status <> 'open' THEN RAISE EXCEPTION 'Ревизията вече е приключена' USING ERRCODE = '55000'; END IF;

  v_note := 'Ревизия №' || v_count.number;

  FOR v_line IN
    SELECT * FROM public.stock_count_lines WHERE count_id = p_count ORDER BY product_id
  LOOP
    v_lines := v_lines + 1;
    v_diff := v_line.counted_qty - v_line.system_qty;
    IF v_diff = 0 THEN
      UPDATE public.stock_count_lines SET applied_diff = 0 WHERE id = v_line.id;
      CONTINUE;
    END IF;

    PERFORM 1 FROM public.stock_batches
      WHERE product_id = v_line.product_id AND store_id = v_count.store_id ORDER BY created_at, id FOR UPDATE;
    v_now := public.store_stock_qty(v_line.product_id, v_count.store_id);
    v_new := GREATEST(0, v_now + v_diff);
    v_diff := v_new - v_now;   -- clamped: a shortage cannot take more than is left

    IF v_diff = 0 THEN
      UPDATE public.stock_count_lines SET applied_diff = 0 WHERE id = v_line.id;
      CONTINUE;
    END IF;

    v_mv := public.adjust_store_stock(v_line.product_id, v_count.store_id, v_diff, p_user, v_note);
    INSERT INTO public.stock_corrections
      (product_id, store_id, movement_id, old_quantity, new_quantity, difference, reason, notes, created_by)
    VALUES (v_line.product_id, v_count.store_id, v_mv, v_now, v_new, v_diff, 'inventory_count', v_note, p_user);
    UPDATE public.stock_count_lines SET applied_diff = v_diff, movement_id = v_mv WHERE id = v_line.id;

    v_changed := v_changed + 1;
    IF v_diff > 0 THEN v_plus := v_plus + v_diff; ELSE v_minus := v_minus - v_diff; END IF;
  END LOOP;

  v_summary := jsonb_build_object('number', v_count.number, 'lines', v_lines, 'changed', v_changed,
                                  'plus', v_plus, 'minus', v_minus);
  UPDATE public.stock_counts SET status = 'applied', closed_by = p_user, closed_at = now(), summary = v_summary
    WHERE id = p_count;
  RETURN v_summary;
END $$;
REVOKE ALL ON FUNCTION public.stock_count_apply(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_count_apply(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.stock_count_cancel(p_count uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  UPDATE public.stock_counts SET status = 'cancelled', closed_by = p_user, closed_at = now()
    WHERE id = p_count AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'Ревизията не е отворена' USING ERRCODE = '55000'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.stock_count_cancel(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_count_cancel(uuid, uuid) TO service_role;

-- 5 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_ledger_baseline (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  store_id   uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  offset_qty integer NOT NULL,
  noted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, store_id)
);
ALTER TABLE public.stock_ledger_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_ledger_baseline FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_ledger_baseline TO service_role;
COMMENT ON TABLE public.stock_ledger_baseline IS
  'Batches minus movements per product and store when 20261217_stock_revision ran (sales before 30.08.2026 wrote no movement). stock_ledger_drift() reports only change after it.';

-- Frozen once: a re-run keeps the first values.
INSERT INTO public.stock_ledger_baseline (product_id, store_id, offset_qty)
SELECT product_id, store_id, sum(q)::integer FROM (
  SELECT product_id, store_id, quantity_remaining AS q FROM public.stock_batches
  UNION ALL
  SELECT product_id, store_id, -quantity FROM public.stock_movements
) x
GROUP BY product_id, store_id
HAVING sum(q) <> 0
ON CONFLICT (product_id, store_id) DO NOTHING;

-- Product/store pairs whose batches no longer equal their movements (plus the
-- baseline): stock changed with no movement behind it, or a movement with no change.
CREATE OR REPLACE FUNCTION public.stock_ledger_drift()
RETURNS TABLE (product_id uuid, store_id uuid, batches integer, movements integer, baseline integer, drift integer)
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
  WITH b AS (SELECT product_id, store_id, sum(quantity_remaining)::integer q FROM public.stock_batches GROUP BY 1, 2),
       m AS (SELECT product_id, store_id, sum(quantity)::integer q FROM public.stock_movements GROUP BY 1, 2),
       j AS (
         SELECT coalesce(b.product_id, m.product_id, l.product_id) AS product_id,
                coalesce(b.store_id, m.store_id, l.store_id) AS store_id,
                coalesce(b.q, 0) AS batches, coalesce(m.q, 0) AS movements, coalesce(l.offset_qty, 0) AS baseline
         FROM b
         FULL JOIN m ON m.product_id = b.product_id AND m.store_id = b.store_id
         FULL JOIN public.stock_ledger_baseline l
           ON l.product_id = coalesce(b.product_id, m.product_id) AND l.store_id = coalesce(b.store_id, m.store_id)
       )
  SELECT product_id, store_id, batches, movements, baseline, batches - movements - baseline AS drift
  FROM j WHERE batches - movements - baseline <> 0
$$;
REVOKE ALL ON FUNCTION public.stock_ledger_drift() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stock_ledger_drift() TO service_role;
