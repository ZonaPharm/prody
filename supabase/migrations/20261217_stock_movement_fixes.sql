-- Fixing a wrong stock movement without breaking the stock (06.12.2026).
--
-- Владимир: the CEO and every admin may undo or correct a movement — a manual
-- restock (Зареждане), a transfer between stores, a stock correction — and the
-- stock must stay right. A movement is never removed or edited. A fix writes
-- new 'reversal' movements that take the difference back out (or put it back
-- in), through the batches, in one transaction, and a stock_movement_fixes row
-- that says who, when, why, and the count before and after. The original stays
-- in the history, marked as fixed.
--
-- Sales are fixed with сторно, deliveries with „Откажи доставката“, shipments
-- with „Поправи приемането“; this function refuses them.
--
-- If the units are no longer there (sold or sent on), the fix refuses and says
-- how many there are: nothing goes below zero. The way out then is a count.
--
-- PRODUCTION: the new type in stock_movements_type_check takes a brief
-- ACCESS EXCLUSIVE lock on stock_movements while it validates the rows, so
-- sales wait for that moment. Apply outside working hours.

-- ---------------------------------------------------------------------------
-- 1. Who fixed what
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stock_movement_fixes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id),
  -- What was fixed: restock (Зареждане), transfer, correction.
  kind text NOT NULL CHECK (kind IN ('restock', 'transfer', 'correction')),
  -- The movements of the line that was fixed (one per batch it touched).
  original_ids uuid[] NOT NULL,
  -- restock / correction: its store; transfer: the store it came from.
  store_id uuid NOT NULL REFERENCES public.stores(id),
  -- transfer: the store it went to.
  to_store_id uuid REFERENCES public.stores(id),
  -- Units of the line before and after this fix (a correction: signed).
  old_qty integer NOT NULL,
  new_qty integer NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movement_fixes_product ON public.stock_movement_fixes(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movement_fixes_originals ON public.stock_movement_fixes USING gin (original_ids);

ALTER TABLE public.stock_movement_fixes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read stock movement fixes" ON public.stock_movement_fixes;
CREATE POLICY "Admins read stock movement fixes" ON public.stock_movement_fixes
  FOR SELECT TO authenticated USING (public.is_admin());
-- No write policy: rows come only from fix_stock_movements (service key).

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS fix_id uuid REFERENCES public.stock_movement_fixes(id);
CREATE INDEX IF NOT EXISTS idx_movements_fix ON public.stock_movements(fix_id) WHERE fix_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. The movement type 'reversal'
-- ---------------------------------------------------------------------------
-- Several migrations rewrite this check. Keep every type it allows now (read
-- from the live constraint) and add 'reversal', so a type another change added
-- is never dropped.
DO $$
DECLARE
  v_def   text;
  v_types text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.stock_movements'::regclass AND c.conname = 'stock_movements_type_check';

  SELECT array_agg(DISTINCT t ORDER BY t) INTO v_types
  FROM (
    SELECT (regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g'))[1] AS t
    UNION SELECT unnest(ARRAY['restock', 'sell', 'transfer_in', 'transfer_out', 'void', 'correction', 'delivery_cancel', 'reversal'])
  ) x;

  ALTER TABLE public.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_type_check;
  EXECUTE format(
    'ALTER TABLE public.stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type = ANY (%L::text[]))',
    v_types
  );
END $$;

-- ---------------------------------------------------------------------------
-- 3. The fix
-- ---------------------------------------------------------------------------
-- p_movement_ids: every movement of the line (as „История“ groups them).
-- p_new_qty: what the line should have been. Restock / transfer: units, 0 =
-- undo. Correction: the signed change, 0 = undo.
-- Returns the stock_movement_fixes id.
CREATE OR REPLACE FUNCTION public.fix_stock_movements(
  p_movement_ids uuid[],
  p_new_qty      integer,
  p_reason       text,
  p_user         uuid
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_ids       uuid[];
  v_count     integer;
  v_product   uuid;
  v_kind      text;
  v_from      uuid;          -- restock / correction: the store; transfer: from
  v_to        uuid;          -- transfer: to
  v_cost      numeric;
  v_cur       integer;
  v_change    integer;
  v_take_from uuid;          -- the store the units leave
  v_put_to    uuid;          -- the store the units arrive in (null: nowhere)
  v_need      integer;
  v_have      integer;
  v_take      integer;
  v_batch     record;
  v_new_batch uuid;
  v_fix       uuid;
  v_store_name text;
  v_preferred uuid[];
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'Напишете причина за поправката' USING ERRCODE = '22023';
  END IF;
  IF p_new_qty IS NULL THEN
    RAISE EXCEPTION 'Липсва новата бройка' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user AND u.role = 'admin' AND u.is_active IS NOT FALSE
  ) THEN
    RAISE EXCEPTION 'Само администратор може да поправя движения' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids FROM unnest(p_movement_ids) x WHERE x IS NOT NULL;
  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'Няма избрано движение' USING ERRCODE = '22023';
  END IF;

  -- Lock the line: a second fix of the same line waits here, then sees this one.
  PERFORM 1 FROM public.stock_movements WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  SELECT count(*) INTO v_count FROM public.stock_movements WHERE id = ANY (v_ids);
  IF v_count <> array_length(v_ids, 1) THEN
    RAISE EXCEPTION 'Движението не е намерено' USING ERRCODE = '22023';
  END IF;

  -- One line: one product, one moment. The two halves of a transfer written
  -- from the browser (before 10.11.2026) are a second or two apart.
  IF (SELECT count(DISTINCT product_id) FROM public.stock_movements WHERE id = ANY (v_ids)) <> 1
     OR (SELECT max(created_at) - min(created_at) > interval '60 seconds'
         FROM public.stock_movements WHERE id = ANY (v_ids)) THEN
    RAISE EXCEPTION 'Движенията не са от един ред' USING ERRCODE = '22023';
  END IF;
  SELECT product_id INTO v_product FROM public.stock_movements WHERE id = v_ids[1];

  IF EXISTS (SELECT 1 FROM public.stock_movements WHERE id = ANY (v_ids)
             AND (delivery_id IS NOT NULL OR shipment_id IS NOT NULL OR sale_id IS NOT NULL OR fix_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Това движение се поправя от доставката, пратката или продажбата си' USING ERRCODE = '22023';
  END IF;

  -- What kind of line is it?
  IF (SELECT bool_and(type = 'restock') FROM public.stock_movements WHERE id = ANY (v_ids)) THEN
    v_kind := 'restock';
  ELSIF (SELECT bool_and(type = 'correction') FROM public.stock_movements WHERE id = ANY (v_ids)) THEN
    v_kind := 'correction';
  ELSIF (SELECT bool_and(type IN ('transfer_out', 'transfer_in')) FROM public.stock_movements WHERE id = ANY (v_ids)) THEN
    v_kind := 'transfer';
  ELSE
    RAISE EXCEPTION 'Този вид движение не се поправя оттук' USING ERRCODE = '22023';
  END IF;

  IF v_kind IN ('restock', 'correction') THEN
    IF (SELECT count(DISTINCT store_id) FROM public.stock_movements WHERE id = ANY (v_ids)) <> 1
       OR (SELECT count(DISTINCT created_at) FROM public.stock_movements WHERE id = ANY (v_ids)) <> 1 THEN
      RAISE EXCEPTION 'Движенията не са от един ред' USING ERRCODE = '22023';
    END IF;
    SELECT store_id INTO v_from FROM public.stock_movements WHERE id = v_ids[1];
    IF v_kind = 'restock' AND p_new_qty < 0 THEN
      RAISE EXCEPTION 'Бройката не може да е отрицателна' USING ERRCODE = '22023';
    END IF;
    -- Now: the line plus every earlier fix of it.
    SELECT coalesce(sum(quantity), 0) INTO v_cur FROM public.stock_movements WHERE id = ANY (v_ids);
    SELECT v_cur + coalesce(sum(r.quantity), 0) INTO v_cur
    FROM public.stock_movements r
    JOIN public.stock_movement_fixes f ON f.id = r.fix_id
    WHERE f.original_ids && v_ids AND r.store_id = v_from;
  ELSE
    IF (SELECT count(DISTINCT store_id) FROM public.stock_movements WHERE id = ANY (v_ids) AND type = 'transfer_out') <> 1
       OR (SELECT count(DISTINCT store_id) FROM public.stock_movements WHERE id = ANY (v_ids) AND type = 'transfer_in') <> 1 THEN
      RAISE EXCEPTION 'Трансферът трябва да има и двете половини' USING ERRCODE = '22023';
    END IF;
    SELECT store_id INTO v_from FROM public.stock_movements WHERE id = ANY (v_ids) AND type = 'transfer_out' LIMIT 1;
    SELECT store_id INTO v_to   FROM public.stock_movements WHERE id = ANY (v_ids) AND type = 'transfer_in'  LIMIT 1;
    IF (SELECT coalesce(sum(quantity), 0) FROM public.stock_movements WHERE id = ANY (v_ids)) <> 0
       OR EXISTS (SELECT 1 FROM public.stock_movements WHERE id = ANY (v_ids)
                  AND source_store_id IS DISTINCT FROM CASE WHEN type = 'transfer_out' THEN v_to ELSE v_from END) THEN
      RAISE EXCEPTION 'Половините на трансфера не си отговарят' USING ERRCODE = '22023';
    END IF;
    IF p_new_qty < 0 THEN
      RAISE EXCEPTION 'Бройката не може да е отрицателна' USING ERRCODE = '22023';
    END IF;
    -- Now: units that arrived, plus every earlier fix of it at the receiving store.
    SELECT coalesce(sum(quantity), 0) INTO v_cur FROM public.stock_movements WHERE id = ANY (v_ids) AND type = 'transfer_in';
    SELECT v_cur + coalesce(sum(r.quantity), 0) INTO v_cur
    FROM public.stock_movements r
    JOIN public.stock_movement_fixes f ON f.id = r.fix_id
    WHERE f.original_ids && v_ids AND r.store_id = v_to;
  END IF;

  v_change := p_new_qty - v_cur;
  IF v_change = 0 THEN
    RAISE EXCEPTION 'Бройката вече е %: няма какво да се поправи', v_cur USING ERRCODE = '22023';
  END IF;

  -- Where the units go: out of one store, into another (transfer) or nowhere.
  IF v_kind = 'transfer' THEN
    IF v_change < 0 THEN v_take_from := v_to;   v_put_to := v_from;
    ELSE                 v_take_from := v_from; v_put_to := v_to;
    END IF;
  ELSIF v_change < 0 THEN
    v_take_from := v_from; v_put_to := NULL;
  ELSE
    v_take_from := NULL;   v_put_to := v_from;
  END IF;
  v_need := abs(v_change);

  -- The cost of units that come back from nowhere: the line's own cost.
  SELECT unit_cost INTO v_cost FROM public.stock_movements
  WHERE id = ANY (v_ids) AND unit_cost IS NOT NULL ORDER BY quantity DESC, id LIMIT 1;

  INSERT INTO public.stock_movement_fixes
    (product_id, kind, original_ids, store_id, to_store_id, old_qty, new_qty, reason, created_by)
  VALUES
    (v_product, v_kind, v_ids, v_from, v_to, v_cur, p_new_qty, btrim(p_reason), p_user)
  RETURNING id INTO v_fix;

  IF v_take_from IS NOT NULL THEN
    -- Lock the store's batches in the same order as a sale does, so the two
    -- cannot deadlock, then take from the batches the line itself filled
    -- first, the rest oldest first.
    PERFORM 1 FROM public.stock_batches
    WHERE product_id = v_product AND store_id = v_take_from
    ORDER BY created_at, id FOR UPDATE;

    SELECT coalesce(sum(quantity_remaining), 0) INTO v_have FROM public.stock_batches
    WHERE product_id = v_product AND store_id = v_take_from;
    IF v_have < v_need THEN
      -- „В Офис“, „Във Варна“.
      SELECT CASE WHEN lower(left(name, 1)) IN ('в', 'ф') THEN 'Във ' ELSE 'В ' END || name
        INTO v_store_name FROM public.stores WHERE id = v_take_from;
      RAISE EXCEPTION '% има % бр., а поправката трябва да вземе %. Част от стоката вече е продадена или изпратена: пребройте я и направете ревизия.',
        v_store_name, v_have, v_need USING ERRCODE = '22023';
    END IF;

    SELECT array_agg(batch_id) INTO v_preferred FROM public.stock_movements
    WHERE id = ANY (v_ids) AND store_id = v_take_from AND batch_id IS NOT NULL;

    FOR v_batch IN
      SELECT id, quantity_remaining, unit_cost FROM public.stock_batches
      WHERE product_id = v_product AND store_id = v_take_from AND quantity_remaining > 0
      ORDER BY (id = ANY (coalesce(v_preferred, '{}'::uuid[]))) DESC, created_at, id
    LOOP
      EXIT WHEN v_need = 0;
      v_take := LEAST(v_need, v_batch.quantity_remaining);

      UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
      INSERT INTO public.stock_movements
        (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id, notes, created_by, fix_id)
      VALUES
        (v_product, v_take_from, v_batch.id, 'reversal', -v_take, v_batch.unit_cost, v_put_to, btrim(p_reason), p_user, v_fix);

      IF v_put_to IS NOT NULL THEN
        -- A transfer: the units arrive at the other store at the cost they left with.
        INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
        VALUES (v_product, v_put_to, v_take, v_batch.unit_cost, clock_timestamp())
        RETURNING id INTO v_new_batch;
        INSERT INTO public.stock_movements
          (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id, notes, created_by, fix_id)
        VALUES
          (v_product, v_put_to, v_new_batch, 'reversal', v_take, v_batch.unit_cost, v_take_from, btrim(p_reason), p_user, v_fix);
      END IF;

      v_need := v_need - v_take;
    END LOOP;
  ELSE
    -- Units come back (a restock that was too small, a correction that took
    -- too many): a new batch at the line's own cost.
    INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
    VALUES (v_product, v_put_to, v_need, coalesce(v_cost, 0), clock_timestamp())
    RETURNING id INTO v_new_batch;
    INSERT INTO public.stock_movements
      (product_id, store_id, batch_id, type, quantity, unit_cost, notes, created_by, fix_id)
    VALUES
      (v_product, v_put_to, v_new_batch, 'reversal', v_need, coalesce(v_cost, 0), btrim(p_reason), p_user, v_fix);
  END IF;

  -- The counter moves by what left or arrived overall (a transfer: nothing).
  IF v_kind <> 'transfer' THEN
    UPDATE public.products
    SET quantity_on_hand = GREATEST(0, quantity_on_hand + v_change)
    WHERE id = v_product;
  END IF;

  RETURN v_fix;
END;
$$;

REVOKE ALL ON FUNCTION public.fix_stock_movements(uuid[], integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fix_stock_movements(uuid[], integer, text, uuid) TO service_role;
