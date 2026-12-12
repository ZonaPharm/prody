-- A product that leaves the catalogue must not keep stock (11.12.2026).
--
-- In production 33 inactive products still held 2554 units: deactivated, or
-- replaced by another product, with their units left behind. They stay in the
-- stock totals and in the revision, and nobody knows whether they are real.
-- Deleting a product without sales took its stock with it, with no reason.
--
-- 1. A product with stock cannot be made inactive or deleted. The database
--    refuses it, whichever screen (or the AI assistant) asks. A stock batch
--    that still holds units cannot be deleted either.
-- 2. The units are cleared first, each with a reason that is kept:
--    - written off: correct_stock (already there) with a reason and an
--      explanation (the API requires the explanation);
--    - moved to another product in the same store: move_stock_to_product
--      (new), at the same cost, linked both ways in stock_corrections.
-- 3. New reasons: 'duplicate' (двойно заведен) and 'moved_to_product'.
--
-- Movements stay 'correction', so the ledger check (stock_ledger_drift) and the
-- product history read them like any other correction; the type check is not
-- touched. Functions: service_role only (the API checks who may).

-- 1 ---------------------------------------------------------------------------
-- The reason list is extended, not rewritten: any reason another migration
-- added stays.
DO $$
DECLARE
  v_def    text;
  v_braces text;
  v_list   text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
    WHERE conrelid = 'public.stock_corrections'::regclass AND conname = 'stock_corrections_reason_check';
  -- Postgres prints the list either as ARRAY['a'::text, …] or as '{a,b}'::text[].
  v_braces := substring(coalesce(v_def, '') FROM '''\{([^}]*)\}''');
  IF v_braces IS NOT NULL THEN
    SELECT array_agg(btrim(x, '"')) INTO v_list FROM unnest(string_to_array(v_braces, ',')) AS x;
  ELSE
    SELECT array_agg(m[1]) INTO v_list FROM regexp_matches(coalesce(v_def, ''), '''([^'']+)''', 'g') AS m;
  END IF;
  v_list := coalesce(v_list, ARRAY['wrong_entry', 'damaged', 'expired', 'inventory_count', 'other']);
  IF NOT 'duplicate' = ANY (v_list) THEN v_list := v_list || 'duplicate'::text; END IF;
  IF NOT 'moved_to_product' = ANY (v_list) THEN v_list := v_list || 'moved_to_product'::text; END IF;
  ALTER TABLE public.stock_corrections DROP CONSTRAINT IF EXISTS stock_corrections_reason_check;
  EXECUTE format('ALTER TABLE public.stock_corrections ADD CONSTRAINT stock_corrections_reason_check CHECK (reason = ANY (ARRAY[%s]))',
    (SELECT string_agg(quote_literal(r) || '::text', ', ') FROM unnest(v_list) AS r));
END $$;

-- The other product of a move: on the source row the product the units went
-- to, on the target row the product they came from.
ALTER TABLE public.stock_corrections
  ADD COLUMN IF NOT EXISTS related_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL;

-- 2 ---------------------------------------------------------------------------
-- Units of a product per store, as one line for a message: "Варна: 35 бр., Ботев: 2 бр.".
CREATE OR REPLACE FUNCTION public.product_stock_where(p_product uuid)
RETURNS text
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
  SELECT string_agg(x.name || ': ' || x.q || ' бр.', ', ' ORDER BY x.name)
  FROM (
    SELECT s.name, sum(b.quantity_remaining)::integer AS q
    FROM public.stock_batches b JOIN public.stores s ON s.id = b.store_id
    WHERE b.product_id = p_product AND b.quantity_remaining > 0
    GROUP BY s.name
  ) x
$$;
REVOKE ALL ON FUNCTION public.product_stock_where(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.product_stock_where(uuid) TO service_role;

-- Refuses „Неактивен“ and delete while the product holds units anywhere.
-- HINT 'product_has_stock' lets the app show the „Първо разчистете“ dialog.
CREATE OR REPLACE FUNCTION public.products_stock_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_where text;
BEGIN
  v_where := public.product_stock_where(OLD.id);
  IF v_where IS NOT NULL THEN
    RAISE EXCEPTION 'Продуктът има наличност (%). Първо я преместете към друг продукт или я отпишете с причина.', v_where
      USING ERRCODE = 'P0001', HINT = 'product_has_stock';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.products_stock_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS products_stock_guard_status ON public.products;
CREATE TRIGGER products_stock_guard_status
  BEFORE UPDATE OF status ON public.products
  FOR EACH ROW
  WHEN (OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active')
  EXECUTE FUNCTION public.products_stock_guard();

DROP TRIGGER IF EXISTS products_stock_guard_delete ON public.products;
CREATE TRIGGER products_stock_guard_delete
  BEFORE DELETE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.products_stock_guard();

-- A batch with units is never deleted: its units are written off or moved.
-- (A product delete cascades to its batches only after the check above found
-- them all empty.)
CREATE OR REPLACE FUNCTION public.stock_batches_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION 'Партида с наличност (% бр.) не се изтрива. Отпишете бройките с причина.', OLD.quantity_remaining
    USING ERRCODE = 'P0001', HINT = 'product_has_stock';
END $$;
REVOKE ALL ON FUNCTION public.stock_batches_delete_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS stock_batches_delete_guard ON public.stock_batches;
CREATE TRIGGER stock_batches_delete_guard
  BEFORE DELETE ON public.stock_batches
  FOR EACH ROW
  WHEN (OLD.quantity_remaining > 0)
  EXECUTE FUNCTION public.stock_batches_delete_guard();

-- 3 ---------------------------------------------------------------------------
-- Moves p_qty units of p_from to p_to in one store: oldest batches first, each
-- at its own cost, as a new batch of p_to. One 'correction' movement per side
-- and batch, one stock_corrections row per side (reason moved_to_product,
-- linked by related_product_id), both counters. All or nothing.
-- p_expected (optional): the quantity the person saw; changed since → 40001.
CREATE OR REPLACE FUNCTION public.move_stock_to_product(
  p_from     uuid,
  p_to       uuid,
  p_store    uuid,
  p_qty      integer,
  p_notes    text,
  p_user     uuid,
  p_expected integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_from_name text;
  v_to_name   text;
  v_to_status text;
  v_now       integer;
  v_to_now    integer;
  v_left      integer;
  v_take      integer;
  v_batch     record;
  v_new_batch uuid;
  v_mov       uuid;
  v_from_mov  uuid;
  v_to_mov    uuid;
  v_notes     text := btrim(coalesce(p_notes, ''));
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
    RAISE EXCEPTION 'Изберете друг продукт' USING ERRCODE = '22023';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Невалидна бройка' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_notes) < 3 THEN
    RAISE EXCEPTION 'Напишете защо се местят бройките' USING ERRCODE = '22023';
  END IF;

  SELECT name INTO v_from_name FROM public.products WHERE id = p_from;
  SELECT name, status INTO v_to_name, v_to_status FROM public.products WHERE id = p_to;
  IF v_from_name IS NULL OR v_to_name IS NULL THEN
    RAISE EXCEPTION 'Продуктът не съществува' USING ERRCODE = '22023';
  END IF;
  IF v_to_status <> 'active' THEN
    RAISE EXCEPTION 'Бройките се местят само към активен продукт' USING ERRCODE = '22023';
  END IF;

  -- Both products' batches in the store, in one fixed order: a sale locks one
  -- product's batches by (created_at, id), another move the same pair.
  PERFORM 1 FROM public.stock_batches
    WHERE product_id IN (p_from, p_to) AND store_id = p_store
    ORDER BY product_id, created_at, id FOR UPDATE;

  v_now := public.store_stock_qty(p_from, p_store);
  v_to_now := public.store_stock_qty(p_to, p_store);
  IF p_expected IS NOT NULL AND p_expected <> v_now THEN
    RAISE EXCEPTION 'Наличността се промени: сега е % бр.', v_now USING ERRCODE = '40001';
  END IF;
  IF p_qty > v_now THEN
    RAISE EXCEPTION 'Недостатъчна наличност: в обекта има % бр.', v_now USING ERRCODE = 'P0001';
  END IF;

  v_left := p_qty;
  FOR v_batch IN
    SELECT id, quantity_remaining, unit_cost FROM public.stock_batches
    WHERE product_id = p_from AND store_id = p_store AND quantity_remaining > 0
    ORDER BY created_at, id
  LOOP
    EXIT WHEN v_left = 0;
    v_take := LEAST(v_left, v_batch.quantity_remaining);
    UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
    INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
      VALUES (p_to, p_store, v_take, v_batch.unit_cost) RETURNING id INTO v_new_batch;

    INSERT INTO public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, notes, created_by)
      VALUES (p_from, p_store, v_batch.id, 'correction', -v_take, coalesce(v_batch.unit_cost, 0),
              'Преместено към „' || v_to_name || '“: ' || v_notes, p_user)
      RETURNING id INTO v_mov;
    v_from_mov := coalesce(v_from_mov, v_mov);
    INSERT INTO public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, notes, created_by)
      VALUES (p_to, p_store, v_new_batch, 'correction', v_take, coalesce(v_batch.unit_cost, 0),
              'Преместено от „' || v_from_name || '“: ' || v_notes, p_user)
      RETURNING id INTO v_mov;
    v_to_mov := coalesce(v_to_mov, v_mov);

    v_left := v_left - v_take;
  END LOOP;

  UPDATE public.products SET quantity_on_hand = GREATEST(0, quantity_on_hand - p_qty) WHERE id = p_from;
  UPDATE public.products SET quantity_on_hand = quantity_on_hand + p_qty WHERE id = p_to;

  INSERT INTO public.stock_corrections
    (product_id, store_id, movement_id, old_quantity, new_quantity, difference, reason, notes, created_by, related_product_id)
  VALUES
    (p_from, p_store, v_from_mov, v_now, v_now - p_qty, -p_qty, 'moved_to_product', v_notes, p_user, p_to),
    (p_to, p_store, v_to_mov, v_to_now, v_to_now + p_qty, p_qty, 'moved_to_product', v_notes, p_user, p_from);

  RETURN jsonb_build_object(
    'moved', p_qty,
    'from_left', v_now - p_qty,
    'to_now', v_to_now + p_qty,
    'from_name', v_from_name,
    'to_name', v_to_name
  );
END $$;

REVOKE ALL ON FUNCTION public.move_stock_to_product(uuid, uuid, uuid, integer, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_stock_to_product(uuid, uuid, uuid, integer, text, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.move_stock_to_product(uuid, uuid, uuid, integer, text, uuid, integer) IS
  'Moves units of one product to another in the same store (same cost), with an explanation, linked both ways in stock_corrections. Server only.';
