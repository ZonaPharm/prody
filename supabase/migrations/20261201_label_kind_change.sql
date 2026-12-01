-- Видът етикет на продукт се сменя, когато стоката вече е приета (Владимир, 2026-12-01).
-- On top of 20261112_product_label_kind and the delivery migrations.
--
-- Until now the kind counted only at receipt: units of a "Пълен етикет" product waited in
-- "Етикетиране", units of a "Само цена" / "Готов" product counted as labelled at once.
-- A later change of the kind left them as they were. Now a change across "Пълен етикет"
-- (needs_label changes) is applied to the received units of every delivery that is not a
-- draft or cancelled, the same deliveries "Етикетиране" lists:
--
--   Пълен етикет → Само цена / Готов
--     Units still waiting for a label count as labelled, signed by whoever changed the
--     product; they go to the stores of the plan still short of ready units (as a tick
--     in "Етикетиране" would), the rest stays in Офис. A line with an open problem
--     ("Не е наред") is left alone: a person decides about it in "Етикетиране".
--
--   Само цена / Готов → Пълен етикет
--     Labelled units still in Офис go back to "Етикетиране": first those staying in Офис,
--     then those ready for a store but not on a trip yet (their ready count goes down
--     with them). Units that have left, or sit on a trip that has not left, keep their
--     state. At most as many units as Офис holds now (less what sits on trips that have
--     not left), newest deliveries first: the older units were sold or sent first.
--
-- Who changed it: the products row is written either by the admin's own session (product
-- form: auth.uid()) or by the server through set_products_label_kind (it passes the user).
-- With neither (old code, SQL Editor), nothing happens to the deliveries, as before.
--
--   _label_kind_changed(product, needs_label, user)  the work above; returns counts
--   products_label_kind_changed                      AFTER UPDATE trigger on products
--   set_products_label_kind(user, product_ids, kind) server writes of the kind
--
-- Additive, re-runnable. Run in staging first, then production, BEFORE the app that
-- calls set_products_label_kind (the app falls back to a plain update without it).

-- ---------------------------------------------------------------------------
-- _label_kind_changed
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._label_kind_changed(p_product_id uuid, p_needs_label boolean, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_kind     text;
  v_line     record;
  v_plan     record;
  v_labelled integer := 0;
  v_ready    integer := 0;
  v_returned integer := 0;
  v_budget   integer;
  v_office   integer;
  v_free     integer;
  v_take     integer;
  v_rest     integer;
  v_down     integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  SELECT label_kind INTO v_kind FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Продуктът не е намерен';
  END IF;

  -- The product's lines, then their plan rows, each in id order (as mark_ready).
  PERFORM 1 FROM public.delivery_items i
  JOIN public.deliveries d ON d.id = i.delivery_id
  WHERE i.product_id = p_product_id AND d.status IN ('expected', 'in_progress', 'completed')
  ORDER BY i.id
  FOR UPDATE OF i;
  PERFORM 1 FROM public.delivery_item_plan pl
  JOIN public.delivery_items i ON i.id = pl.delivery_item_id
  JOIN public.deliveries d ON d.id = i.delivery_id
  WHERE i.product_id = p_product_id AND d.status IN ('expected', 'in_progress', 'completed')
  ORDER BY pl.id
  FOR UPDATE OF pl;

  IF NOT p_needs_label THEN
    -- Пълен етикет → Само цена / Готов: what waits for a label needs none now.
    FOR v_line IN
      SELECT i.id, i.delivery_id, i.received_qty - i.labelled_qty AS qty
      FROM public.delivery_items i
      JOIN public.deliveries d ON d.id = i.delivery_id
      WHERE i.product_id = p_product_id
        AND d.status IN ('expected', 'in_progress', 'completed')
        AND i.received_qty > i.labelled_qty
        AND NOT EXISTS (
          SELECT 1 FROM public.delivery_signals sg
          WHERE sg.status = 'open'
            AND (sg.delivery_item_id = i.id
                 OR sg.shipment_line_id IN (SELECT sl.id FROM public.shipment_lines sl
                                            JOIN public.delivery_item_plan pl ON pl.id = sl.plan_id
                                            WHERE pl.delivery_item_id = i.id)))
      ORDER BY i.id
    LOOP
      UPDATE public.delivery_items SET labelled_qty = received_qty WHERE id = v_line.id;
      INSERT INTO public.delivery_events (delivery_id, delivery_item_id, type, qty, details, created_by)
      VALUES (v_line.delivery_id, v_line.id, 'labelled', v_line.qty,
              jsonb_build_object('label_kind', v_kind), p_user);
      v_labelled := v_labelled + v_line.qty;
      v_ready := v_ready + public._auto_ready_item(v_line.id, p_user);
    END LOOP;
  ELSE
    -- Само цена / Готов → Пълен етикет: labelled units still in Офис need a label.
    SELECT coalesce(sum(b.quantity_remaining), 0)::integer INTO v_budget
    FROM public.stock_batches b
    JOIN public.stores s ON s.id = b.store_id
    WHERE b.product_id = p_product_id AND s.is_warehouse AND s.is_active AND b.quantity_remaining > 0;
    -- Units on a shipment that has not left are still in Офис, but keep their labels.
    v_budget := v_budget - coalesce((
      SELECT sum(sl.qty)::integer
      FROM public.shipment_lines sl
      JOIN public.shipments sh ON sh.id = sl.shipment_id
      WHERE sl.product_id = p_product_id AND sh.status IN ('packing', 'packed')), 0);

    FOR v_line IN
      SELECT i.id, i.delivery_id, i.labelled_qty,
             coalesce((SELECT sum(pl.ready_qty) FROM public.delivery_item_plan pl
                       WHERE pl.delivery_item_id = i.id), 0)::integer AS ready
      FROM public.delivery_items i
      JOIN public.deliveries d ON d.id = i.delivery_id
      WHERE i.product_id = p_product_id
        AND d.status IN ('expected', 'in_progress', 'completed')
        AND i.labelled_qty > 0
      ORDER BY d.created_at DESC, i.id DESC
    LOOP
      EXIT WHEN v_budget <= 0;
      -- Labelled units no store has yet (Офис's share), then ready units of the plan rows
      -- that have neither left nor sit on a trip that has not left.
      v_office := GREATEST(v_line.labelled_qty - v_line.ready, 0);
      SELECT coalesce(sum(GREATEST(pl.ready_qty - pl.shipped_qty - coalesce(u.qty, 0), 0)), 0)::integer INTO v_free
      FROM public.delivery_item_plan pl
      LEFT JOIN LATERAL (
        SELECT sum(sl.qty)::integer AS qty
        FROM public.shipment_lines sl
        JOIN public.shipments sh ON sh.id = sl.shipment_id
        WHERE sl.plan_id = pl.id AND sh.status IN ('packing', 'packed')
      ) u ON true
      WHERE pl.delivery_item_id = v_line.id;

      v_take := LEAST(v_office + v_free, v_budget);
      CONTINUE WHEN v_take <= 0;

      v_rest := v_take - LEAST(v_office, v_take);
      FOR v_plan IN
        SELECT pl.id, pl.store_id,
               GREATEST(pl.ready_qty - pl.shipped_qty - coalesce(u.qty, 0), 0) AS free
        FROM public.delivery_item_plan pl
        JOIN public.stores s ON s.id = pl.store_id
        LEFT JOIN LATERAL (
          SELECT sum(sl.qty)::integer AS qty
          FROM public.shipment_lines sl
          JOIN public.shipments sh ON sh.id = sl.shipment_id
          WHERE sl.plan_id = pl.id AND sh.status IN ('packing', 'packed')
        ) u ON true
        WHERE pl.delivery_item_id = v_line.id
        ORDER BY s.name DESC, pl.id DESC
      LOOP
        EXIT WHEN v_rest <= 0;
        v_down := LEAST(v_plan.free, v_rest);
        CONTINUE WHEN v_down <= 0;
        UPDATE public.delivery_item_plan SET ready_qty = ready_qty - v_down WHERE id = v_plan.id;
        INSERT INTO public.delivery_events
          (delivery_id, delivery_item_id, plan_id, type, store_id, qty, details, created_by)
        VALUES
          (v_line.delivery_id, v_line.id, v_plan.id, 'ready', v_plan.store_id, -v_down,
           jsonb_build_object('label_kind', v_kind), p_user);
        v_rest := v_rest - v_down;
      END LOOP;

      UPDATE public.delivery_items SET labelled_qty = labelled_qty - v_take WHERE id = v_line.id;
      INSERT INTO public.delivery_events (delivery_id, delivery_item_id, type, qty, details, created_by)
      VALUES (v_line.delivery_id, v_line.id, 'labelled', -v_take,
              jsonb_build_object('label_kind', v_kind), p_user);
      v_returned := v_returned + v_take;
      v_budget := v_budget - v_take;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('labelled', v_labelled, 'ready', v_ready, 'returned', v_returned);
END;
$$;
REVOKE ALL ON FUNCTION public._label_kind_changed(uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._label_kind_changed(uuid, boolean, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Trigger: a change across "Пълен етикет" (products_sync_label_kind keeps needs_label =
-- (label_kind = 'full'), so needs_label changes exactly then).
--
-- SECURITY DEFINER: the product form writes with the admin's own session, and the
-- delivery tables take writes only from the server. The user comes from
-- set_products_label_kind (prody.actor) or from the session (auth.uid()).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.products_label_kind_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid;
BEGIN
  v_user := nullif(current_setting('prody.actor', true), '')::uuid;
  IF v_user IS NULL THEN
    v_user := auth.uid();
  END IF;
  IF v_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_user) THEN
    RETURN NULL; -- nobody to sign it: the deliveries stay as they are
  END IF;
  PERFORM public._label_kind_changed(NEW.id, NEW.needs_label, v_user);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.products_label_kind_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS products_label_kind_changed ON public.products;
CREATE TRIGGER products_label_kind_changed
  AFTER UPDATE OF needs_label, label_kind ON public.products
  FOR EACH ROW
  WHEN (OLD.needs_label IS DISTINCT FROM NEW.needs_label)
  EXECUTE FUNCTION public.products_label_kind_changed();

-- ---------------------------------------------------------------------------
-- set_products_label_kind: the server's way to change the kind (delivery form, AI
-- assistant), so the trigger knows who did it. Returns the number of products changed.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_products_label_kind(p_user uuid, p_product_ids uuid[], p_kind text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('full', 'price', 'none') THEN
    RAISE EXCEPTION 'Непознат вид етикет: %', coalesce(p_kind, '—');
  END IF;
  PERFORM set_config('prody.actor', p_user::text, true);
  UPDATE public.products SET label_kind = p_kind
  WHERE id = ANY (coalesce(p_product_ids, '{}')) AND label_kind IS DISTINCT FROM p_kind;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('prody.actor', '', true);
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.set_products_label_kind(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_products_label_kind(uuid, uuid[], text) TO service_role;
