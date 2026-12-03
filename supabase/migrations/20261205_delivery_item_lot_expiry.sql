-- Партида и срок на годност на реда от доставката (по желание).
--
-- Една стока може да е на склад от няколко доставки с различен срок, затова двете
-- полета са на реда от доставката (delivery_items), а не на продукта. Всяка партида
-- в склада и в магазините вече сочи реда си (stock_batches.delivery_item_id), така
-- че каталогът показва срока на бройките, които още са налични, във всеки обект.
--
--   delivery_items.lot_number   text, по желание, до 60 знака
--   delivery_items.expiry_date  date, по желание
--   save_delivery_draft         същата функция, приема и lot_number / expiry_date на реда.
--                               Ред без тези ключове ги запазва (заявките към доставчик
--                               и старият код не ги пращат и нищо не се губи).
--   set_delivery_item_lot       поправка на партидата и срока на един ред по всяко време,
--                               и след приемане (стоката вече е по магазините).
--
-- Само добавя: две колони (празни за всичко досега), една нова функция и една
-- подменена със същото поведение плюс двете полета. Старият код работи с нея.
-- Безопасно докато магазините продават. Може да се пусне повторно.
-- Първо STAGING, после PRODUCTION, преди сливането на кода.

ALTER TABLE public.delivery_items ADD COLUMN IF NOT EXISTS lot_number text;
ALTER TABLE public.delivery_items ADD COLUMN IF NOT EXISTS expiry_date date;

ALTER TABLE public.delivery_items DROP CONSTRAINT IF EXISTS delivery_items_lot_number_check;
ALTER TABLE public.delivery_items ADD CONSTRAINT delivery_items_lot_number_check
  CHECK (lot_number IS NULL OR (length(lot_number) BETWEEN 1 AND 60 AND lot_number = btrim(lot_number)));

-- ---------------------------------------------------------------------------
-- save_delivery_draft: as in 20261111_deliveries_draft_receive, plus lot_number and
-- expiry_date on each line (p_draft.items[].lot_number / .expiry_date, 'YYYY-MM-DD').
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.save_delivery_draft(
  p_delivery_id         uuid,
  p_user                uuid,
  p_expected_updated_at timestamptz,
  p_draft               jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_id      uuid := p_delivery_id;
  v_status  text;
  v_updated timestamptz;
  v_items   jsonb;
  v_item    record;
  v_item_id uuid;
  v_out     jsonb := '[]'::jsonb;
  v_bad     text;
  v_exp     text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF p_draft IS NULL OR jsonb_typeof(p_draft) <> 'object' THEN
    RAISE EXCEPTION 'Черновата трябва да е обект';
  END IF;
  v_items := coalesce(p_draft->'items', '[]'::jsonb);
  IF jsonb_typeof(v_items) <> 'array' THEN
    RAISE EXCEPTION 'Редовете на черновата трябва да са списък';
  END IF;

  -- Validate every line before writing anything.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             WHERE (e->>'product_id') IS NULL
                OR (e->>'quantity') IS NULL OR (e->>'quantity')::integer <= 0
                OR (e->>'unit_cost') IS NULL OR (e->>'unit_cost')::numeric < 0
                OR coalesce((e->>'pack_size')::integer, 1) <= 0) THEN
    RAISE EXCEPTION 'Всеки ред трябва да има продукт, количество над 0 и доставна цена 0 или повече';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             LEFT JOIN public.products p ON p.id = (e->>'product_id')::uuid
             WHERE p.id IS NULL) THEN
    RAISE EXCEPTION 'Продукт от черновата не е намерен';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             LEFT JOIN public.suppliers s ON s.id = (e->>'supplier_id')::uuid
             WHERE (e->>'supplier_id') IS NOT NULL AND s.id IS NULL) THEN
    RAISE EXCEPTION 'Доставчик от черновата не е намерен';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e, jsonb_array_elements(coalesce(e->'plan', '[]'::jsonb)) pl
             WHERE (pl->>'store_id') IS NULL OR (pl->>'planned_qty') IS NULL OR (pl->>'planned_qty')::integer < 0) THEN
    RAISE EXCEPTION 'Всеки ред от плана трябва да има обект и количество 0 или повече';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e, jsonb_array_elements(coalesce(e->'plan', '[]'::jsonb)) pl
             LEFT JOIN public.stores s ON s.id = (pl->>'store_id')::uuid
             WHERE s.id IS NULL) THEN
    RAISE EXCEPTION 'Обект от плана не е намерен';
  END IF;
  SELECT s.name INTO v_bad
  FROM jsonb_array_elements(v_items) e, jsonb_array_elements(coalesce(e->'plan', '[]'::jsonb)) pl
  JOIN public.stores s ON s.id = (pl->>'store_id')::uuid
  WHERE s.is_warehouse AND (pl->>'planned_qty')::integer > 0
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Складът % не може да е в плана: неразпределеното остава там', v_bad;
  END IF;
  SELECT p.name INTO v_bad
  FROM jsonb_array_elements(v_items) WITH ORDINALITY e(val, n)
  JOIN public.products p ON p.id = (e.val->>'product_id')::uuid,
       jsonb_array_elements(coalesce(e.val->'plan', '[]'::jsonb)) pl
  GROUP BY e.n, p.name, pl->>'store_id'
  HAVING count(*) > 1
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Обект се повтаря в плана на „%“', v_bad;
  END IF;

  -- Партида и срок на годност (по желание): партидата до 60 знака, срокът дата.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             WHERE length(btrim(coalesce(e->>'lot_number', ''))) > 60) THEN
    RAISE EXCEPTION 'Партидата е най-много 60 знака';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             WHERE nullif(btrim(coalesce(e->>'expiry_date', '')), '') IS NOT NULL
               AND (e->>'expiry_date') !~ '^(20[0-9]{2})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$') THEN
    RAISE EXCEPTION 'Срокът на годност не е дата';
  END IF;
  -- 2027-02-31 passes the pattern but is no date: say so in words, not with a cast error.
  FOR v_exp IN SELECT nullif(btrim(e->>'expiry_date'), '') FROM jsonb_array_elements(v_items) e LOOP
    IF v_exp IS NOT NULL THEN
      BEGIN
        PERFORM v_exp::date;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Срокът на годност не е истинска дата: %', v_exp;
      END;
    END IF;
  END LOOP;

  IF v_id IS NULL THEN
    INSERT INTO public.deliveries (created_by, order_ref, notes)
    VALUES (p_user, nullif(btrim(p_draft->>'order_ref'), ''), nullif(btrim(p_draft->>'notes'), ''))
    RETURNING id INTO v_id;

    INSERT INTO public.delivery_events (delivery_id, type, created_by)
    VALUES (v_id, 'created', p_user);
  ELSE
    SELECT status, updated_at INTO v_status, v_updated FROM public.deliveries WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Доставката не е намерена';
    END IF;
    IF v_status <> 'draft' THEN
      RAISE EXCEPTION 'Доставката вече не е чернова и не може да се редактира тук';
    END IF;
    IF p_expected_updated_at IS NOT NULL AND v_updated <> p_expected_updated_at THEN
      RAISE EXCEPTION 'Черновата е променена от друг човек след като я отворихте. Презаредете страницата.';
    END IF;

    -- Touching the row moves updated_at (trigger), which is what the next save compares.
    UPDATE public.deliveries
    SET order_ref = nullif(btrim(p_draft->>'order_ref'), ''),
        notes     = nullif(btrim(p_draft->>'notes'), '')
    WHERE id = v_id;
  END IF;

  -- A line id must belong to this draft.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e
             LEFT JOIN public.delivery_items i ON i.id = (e->>'id')::uuid AND i.delivery_id = v_id
             WHERE (e->>'id') IS NOT NULL AND i.id IS NULL) THEN
    RAISE EXCEPTION 'Ред от черновата не е от тази доставка';
  END IF;

  DELETE FROM public.delivery_items i
  WHERE i.delivery_id = v_id
    AND i.id NOT IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(v_items) e WHERE (e->>'id') IS NOT NULL);

  FOR v_item IN
    SELECT e.val, e.n FROM jsonb_array_elements(v_items) WITH ORDINALITY e(val, n) ORDER BY e.n
  LOOP
    v_item_id := (v_item.val->>'id')::uuid;
    IF v_item_id IS NULL THEN
      INSERT INTO public.delivery_items
        (delivery_id, product_id, supplier_id, doc_number, pack_size, quantity, unit_cost, sort_order,
         lot_number, expiry_date)
      VALUES
        (v_id, (v_item.val->>'product_id')::uuid, (v_item.val->>'supplier_id')::uuid,
         nullif(btrim(v_item.val->>'doc_number'), ''), coalesce((v_item.val->>'pack_size')::integer, 1),
         (v_item.val->>'quantity')::integer, (v_item.val->>'unit_cost')::numeric, v_item.n::integer,
         nullif(btrim(v_item.val->>'lot_number'), ''), nullif(btrim(v_item.val->>'expiry_date'), '')::date)
      RETURNING id INTO v_item_id;
    ELSE
      UPDATE public.delivery_items
      SET product_id  = (v_item.val->>'product_id')::uuid,
          supplier_id = (v_item.val->>'supplier_id')::uuid,
          doc_number  = nullif(btrim(v_item.val->>'doc_number'), ''),
          pack_size   = coalesce((v_item.val->>'pack_size')::integer, 1),
          quantity    = (v_item.val->>'quantity')::integer,
          unit_cost   = (v_item.val->>'unit_cost')::numeric,
          sort_order  = v_item.n::integer,
          lot_number  = CASE WHEN v_item.val ? 'lot_number'
                             THEN nullif(btrim(v_item.val->>'lot_number'), '') ELSE lot_number END,
          expiry_date = CASE WHEN v_item.val ? 'expiry_date'
                             THEN nullif(btrim(v_item.val->>'expiry_date'), '')::date ELSE expiry_date END
      WHERE id = v_item_id;
    END IF;

    DELETE FROM public.delivery_item_plan WHERE delivery_item_id = v_item_id;
    INSERT INTO public.delivery_item_plan (delivery_item_id, store_id, planned_qty)
    SELECT v_item_id, (pl->>'store_id')::uuid, (pl->>'planned_qty')::integer
    FROM jsonb_array_elements(coalesce(v_item.val->'plan', '[]'::jsonb)) pl
    WHERE (pl->>'planned_qty')::integer > 0;

    IF (v_item.val->>'needs_label') IS NOT NULL THEN
      UPDATE public.products
      SET needs_label = (v_item.val->>'needs_label')::boolean
      WHERE id = (v_item.val->>'product_id')::uuid
        AND needs_label IS DISTINCT FROM (v_item.val->>'needs_label')::boolean;
    END IF;

    v_out := v_out || jsonb_build_array(jsonb_build_object('key', v_item.val->'key', 'id', v_item_id));
  END LOOP;

  SELECT updated_at INTO v_updated FROM public.deliveries WHERE id = v_id;

  RETURN jsonb_build_object('id', v_id, 'updated_at', v_updated, 'items', v_out);
END;
$$;

REVOKE ALL ON FUNCTION public.save_delivery_draft(uuid, uuid, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_delivery_draft(uuid, uuid, timestamptz, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- set_delivery_item_lot: the lot and expiry of one delivery line, at any stage of the
-- delivery (a draft too). Empty text clears. Returns {id, lot_number, expiry_date}.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_delivery_item_lot(
  p_item_id     uuid,
  p_user        uuid,
  p_lot_number  text,
  p_expiry_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_lot text := nullif(btrim(coalesce(p_lot_number, '')), '');
  v_row record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF length(v_lot) > 60 THEN
    RAISE EXCEPTION 'Партидата е най-много 60 знака';
  END IF;
  IF p_expiry_date IS NOT NULL AND (p_expiry_date < date '2000-01-01' OR p_expiry_date > date '2099-12-31') THEN
    RAISE EXCEPTION 'Срокът на годност не е истинска дата';
  END IF;

  UPDATE public.delivery_items
  SET lot_number = v_lot, expiry_date = p_expiry_date
  WHERE id = p_item_id
  RETURNING id, lot_number, expiry_date INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Редът от доставката не е намерен';
  END IF;

  RETURN jsonb_build_object('id', v_row.id, 'lot_number', v_row.lot_number, 'expiry_date', v_row.expiry_date);
END;
$$;

REVOKE ALL ON FUNCTION public.set_delivery_item_lot(uuid, uuid, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_delivery_item_lot(uuid, uuid, text, date) TO service_role;
