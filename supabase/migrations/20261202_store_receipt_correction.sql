-- Поправка на приемане в магазин (Владимир, 2026-12-02).
-- On top of every delivery migration up to 20261117_cancel_delivery_from_stores.
--
-- The case: Бургас got 10 of a product, 1 was missing. The seller typed 1 (the missing
-- count) where the checklist asked how many arrived, so the acceptance recorded 1
-- received and 9 missing: 9 units left the store's stock and a signal went to the
-- admins. The admin had no way to fix the numbers: "Намерено в обекта" puts back all 9.
--
-- correct_store_receipt lets an admin set, per line of an accepted shipment, how many
-- really arrived, with a reason. For each line whose number changes:
--
--   more arrived   the units taken out at acceptance come back into the store (a new
--                  batch at the line's cost, a +'correction' movement with the
--                  delivery and shipment, the products counter). Only what is still
--                  out can come back: what confirm_shipment and later corrections took
--                  out, minus what "Намерено" or corrections already put back (the
--                  shipment's 'correction' movements for the product in that store).
--   fewer arrived  the difference leaves the store FIFO, as at acceptance. When the
--                  store has already sold them, what is not there is written in the log.
--   the line       shipment_lines.received_qty = the new number.
--   the signal     the line's open store signal gets the new qty_actual. When nothing
--                  is missing any more it is closed as 'recounted' ("Грешно въведено").
--                  When something is missing now and there is no open signal, a new
--                  one is opened (reason 'short'), so an admin still decides on it.
--   the log        one 'receipt_corrected' event per changed line: from, to, returned,
--                  removed, not_removed, the reason and who did it.
--   the shipment   received_with_issues while any line is short, otherwise received.
--
-- resolve_signal is replaced so that "Намерено в обекта" after a correction puts back
-- only what is still missing and still out of stock, never more:
--   least(removed at acceptance, qty_expected − qty_actual, net still out).
-- Without a correction this equals the old number.
--
-- Re-runnable. Same rules as the other delivery functions: SECURITY INVOKER, empty
-- search_path, fully qualified names, Bulgarian messages, service_role only.

ALTER TABLE public.delivery_signals DROP CONSTRAINT IF EXISTS delivery_signals_resolution_check;
ALTER TABLE public.delivery_signals ADD CONSTRAINT delivery_signals_resolution_check
  CHECK (resolution IN ('corrected', 'returned_to_supplier', 'found', 'other', 'recounted'));

ALTER TABLE public.delivery_events DROP CONSTRAINT IF EXISTS delivery_events_type_check;
ALTER TABLE public.delivery_events ADD CONSTRAINT delivery_events_type_check
  CHECK (type IN ('created', 'saved', 'received', 'plan_changed', 'ready', 'trip_created',
                  'packed', 'sent', 'store_received', 'signal_raised', 'signal_resolved',
                  'cancelled', 'completed', 'labelled', 'trip_changed', 'unpacked', 'office_added',
                  -- the courier migrations' kinds (20261203_courier_trips, 20261204_courier_handover):
                  -- every migration that rewrites this check must keep all kinds of the others.
                  'carrier_set', 'waybill_set', 'arrived',
                  'handover_set', 'pickup_requested', 'collect_set', 'collected',
                  'receipt_corrected'));

-- ---------------------------------------------------------------------------
-- _shipment_units_out: units of a product that a shipment's acceptance took out of
-- the store and that are still out (taken − put back), never below 0.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._shipment_units_out(p_shipment_id uuid, p_product_id uuid, p_store_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT GREATEST(-coalesce(sum(m.quantity), 0), 0)::integer
  FROM public.stock_movements m
  WHERE m.shipment_id = p_shipment_id AND m.product_id = p_product_id
    AND m.store_id = p_store_id AND m.type = 'correction'
$$;
REVOKE ALL ON FUNCTION public._shipment_units_out(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._shipment_units_out(uuid, uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- resolve_signal: as in 20261112_deliveries_office_stock, except how many units
-- "Намерено в обекта" puts back (see the header).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.resolve_signal(p_signal_id uuid, p_user uuid, p_resolution text, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_role    text;
  v_sig     record;
  v_ship    record;
  v_product uuid;
  v_cost    numeric;
  v_item_id uuid;
  v_back    integer := 0;
  v_batch   uuid;
  v_short   integer;
  v_qty     integer;
  v_recv    integer;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_role <> 'admin' THEN
    RAISE EXCEPTION 'Само администратор може да решава сигнали';
  END IF;
  IF p_resolution IS NULL OR p_resolution NOT IN ('corrected', 'returned_to_supplier', 'found', 'other') THEN
    RAISE EXCEPTION 'Непознато решение: %', coalesce(p_resolution, 'нищо');
  END IF;

  SELECT * INTO v_sig FROM public.delivery_signals WHERE id = p_signal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Сигналът не е намерен';
  END IF;
  IF v_sig.status <> 'open' THEN
    RAISE EXCEPTION 'Сигналът вече е решен';
  END IF;

  IF v_sig.step = 'store_receive' AND p_resolution = 'found' THEN
    SELECT coalesce((e.details ->> 'removed')::integer, v_sig.qty_expected - v_sig.qty_actual) INTO v_back
    FROM public.delivery_events e
    WHERE e.signal_id = p_signal_id AND e.type = 'signal_raised'
    ORDER BY e.created_at
    LIMIT 1;
    IF NOT FOUND THEN
      v_back := v_sig.qty_expected - v_sig.qty_actual;
    END IF;

    SELECT sh.number, sh.store_id INTO v_ship FROM public.shipments sh WHERE sh.id = v_sig.shipment_id;
    IF v_sig.delivery_item_id IS NOT NULL THEN
      SELECT i.product_id, i.unit_cost, i.id INTO v_product, v_cost, v_item_id
      FROM public.delivery_items i WHERE i.id = v_sig.delivery_item_id;
    ELSE
      -- An Office line: the product from the line (or the log, if the line is gone),
      -- the cost from what the shipment brought into the store.
      SELECT sl.product_id INTO v_product FROM public.shipment_lines sl WHERE sl.id = v_sig.shipment_line_id;
      IF v_product IS NULL THEN
        SELECT (e.details ->> 'product_id')::uuid INTO v_product
        FROM public.delivery_events e
        WHERE e.signal_id = p_signal_id AND e.type = 'signal_raised'
        ORDER BY e.created_at LIMIT 1;
      END IF;
      IF v_product IS NULL THEN
        RAISE EXCEPTION 'Продуктът на сигнала не е намерен';
      END IF;
      SELECT round(sum(m.quantity * m.unit_cost) / nullif(sum(m.quantity), 0), 4) INTO v_cost
      FROM public.stock_movements m
      WHERE m.shipment_id = v_sig.shipment_id AND m.product_id = v_product
        AND m.type = 'transfer_in' AND m.store_id = v_ship.store_id;
    END IF;

    -- After a correction ("Поправи приемането"): only what is still missing and
    -- still out of the store's stock comes back.
    v_back := LEAST(v_back,
                    GREATEST(coalesce(v_sig.qty_expected, 0) - coalesce(v_sig.qty_actual, 0), 0),
                    public._shipment_units_out(v_sig.shipment_id, v_product, v_ship.store_id));

    IF v_back > 0 THEN
      INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id)
      VALUES (v_product, v_ship.store_id, v_back, coalesce(v_cost, 0), v_item_id)
      RETURNING id INTO v_batch;

      INSERT INTO public.stock_movements
        (product_id, store_id, batch_id, type, quantity, unit_cost, delivery_id, shipment_id, notes, created_by)
      VALUES
        (v_product, v_ship.store_id, v_batch, 'correction', v_back, coalesce(v_cost, 0),
         v_sig.delivery_id, v_sig.shipment_id,
         'Намерени след липса при получаване на П-' || lpad(v_ship.number::text, 6, '0'), p_user);

      UPDATE public.products SET quantity_on_hand = quantity_on_hand + v_back WHERE id = v_product;
    END IF;
  END IF;

  -- A 'receive' signal resolved as returned_to_supplier closes the item's
  -- shortfall: _complete_delivery_if_done no longer waits for those units.
  -- The event records how many units that was. The item is read without a
  -- lock: receive_delivery locks the delivery before its items, and taking
  -- the item first here would invert that order.
  IF v_sig.step = 'receive' AND p_resolution = 'returned_to_supplier' AND v_sig.delivery_item_id IS NOT NULL THEN
    SELECT i.quantity, i.received_qty INTO v_qty, v_recv
    FROM public.delivery_items i WHERE i.id = v_sig.delivery_item_id;
    IF v_recv < v_qty THEN
      v_short := v_qty - v_recv;
    END IF;
  END IF;

  UPDATE public.delivery_signals
  SET status = 'resolved', resolution = p_resolution, resolution_note = p_note,
      resolved_by = p_user, resolved_at = now()
  WHERE id = p_signal_id;

  INSERT INTO public.delivery_events
    (delivery_id, delivery_item_id, shipment_id, signal_id, type, qty, details, created_by)
  VALUES
    (v_sig.delivery_id, v_sig.delivery_item_id, v_sig.shipment_id, p_signal_id, 'signal_resolved', v_back,
     jsonb_build_object('resolution', p_resolution, 'note', p_note, 'returned_to_store', v_back)
       || CASE WHEN v_short IS NOT NULL
               THEN jsonb_build_object('shortfall_closed', v_short, 'quantity', v_qty, 'received_qty', v_recv)
               ELSE '{}'::jsonb END,
     p_user);

  IF v_sig.delivery_id IS NOT NULL THEN
    PERFORM public._complete_delivery_if_done(v_sig.delivery_id, p_user);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_signal(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_signal(uuid, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- correct_store_receipt: an admin fixes how many units of each line arrived.
--   p_lines  [{line_id, received_qty}], only the lines to change (others stay)
--   p_note   why (required, at least 3 characters): goes into the log and signals
-- Returns {changed, returned, removed, not_removed, status}.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.correct_store_receipt(p_shipment_id uuid, p_user uuid, p_lines jsonb, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_role      text;
  v_ship      record;
  v_lines     jsonb := coalesce(p_lines, '[]'::jsonb);
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_bad       record;
  v_line      record;
  v_old       integer;
  v_delta     integer;
  v_out       integer;
  v_back      integer;
  v_cost      numeric;
  v_batch     record;
  v_batch_id  uuid;
  v_rem       integer;
  v_take      integer;
  v_removed   integer;
  v_signal    record;
  v_new_sig   uuid;
  v_label     text;
  v_changed   integer := 0;
  v_ret_all   integer := 0;
  v_rem_all   integer := 0;
  v_kept_all  integer := 0;
  v_status    text;
  v_delivery  uuid;
  v_deliveries uuid[] := '{}';
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_role <> 'admin' THEN
    RAISE EXCEPTION 'Само администратор може да поправя приемане';
  END IF;
  IF v_note IS NULL OR length(v_note) < 3 THEN
    RAISE EXCEPTION 'Напишете защо поправяте (поне 3 знака)';
  END IF;
  IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'Няма редове за поправка';
  END IF;

  -- The trip first, as confirm_shipment does.
  PERFORM 1 FROM public.trips t JOIN public.shipments sh ON sh.trip_id = t.id
  WHERE sh.id = p_shipment_id FOR UPDATE OF t;

  SELECT sh.id, sh.number, sh.status, sh.trip_id, sh.store_id, s.name AS store INTO v_ship
  FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  v_label := 'П-' || lpad(v_ship.number::text, 6, '0');
  IF v_ship.status NOT IN ('received', 'received_with_issues') THEN
    RAISE EXCEPTION 'Пратка % още не е приета от обекта: няма какво да се поправя', v_label;
  END IF;

  PERFORM 1 FROM public.shipment_lines WHERE shipment_id = p_shipment_id ORDER BY id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer)
             WHERE x.line_id IS NULL OR x.received_qty IS NULL) THEN
    RAISE EXCEPTION 'Всеки ред трябва да има ред от пратката и получено количество';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer)
             GROUP BY x.line_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Ред от пратката се повтаря';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer)
             LEFT JOIN public.shipment_lines sl ON sl.id = x.line_id AND sl.shipment_id = p_shipment_id
             WHERE sl.id IS NULL) THEN
    RAISE EXCEPTION 'Ред от поправката не е от тази пратка';
  END IF;
  SELECT p.name, sl.qty, x.received_qty INTO v_bad
  FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer)
  JOIN public.shipment_lines sl ON sl.id = x.line_id
  JOIN public.products p ON p.id = sl.product_id
  WHERE x.received_qty < 0 OR x.received_qty > sl.qty
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Получени % бр. от „%“, а са изпратени % бр.', v_bad.received_qty, v_bad.name, v_bad.qty;
  END IF;

  FOR v_line IN
    SELECT sl.id, sl.qty, sl.received_qty, sl.product_id, sl.delivery_item_id, i.delivery_id, i.unit_cost,
           p.name, x.received_qty AS new_qty
    FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer)
    JOIN public.shipment_lines sl ON sl.id = x.line_id
    LEFT JOIN public.delivery_items i ON i.id = sl.delivery_item_id
    JOIN public.products p ON p.id = sl.product_id
    ORDER BY sl.product_id, sl.id
  LOOP
    v_old := coalesce(v_line.received_qty, v_line.qty);
    CONTINUE WHEN v_line.new_qty = v_old;

    v_delta := v_line.new_qty - v_old;
    v_back := 0;
    v_removed := 0;
    v_rem := 0;

    IF v_delta > 0 THEN
      -- More arrived than recorded: what acceptance took out comes back.
      v_out := public._shipment_units_out(p_shipment_id, v_line.product_id, v_ship.store_id);
      v_back := LEAST(v_delta, v_out);
      IF v_back > 0 THEN
        IF v_line.delivery_item_id IS NOT NULL THEN
          v_cost := v_line.unit_cost;
        ELSE
          SELECT round(sum(m.quantity * m.unit_cost) / nullif(sum(m.quantity), 0), 4) INTO v_cost
          FROM public.stock_movements m
          WHERE m.shipment_id = p_shipment_id AND m.product_id = v_line.product_id
            AND m.type = 'transfer_in' AND m.store_id = v_ship.store_id;
        END IF;

        INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id)
        VALUES (v_line.product_id, v_ship.store_id, v_back, coalesce(v_cost, 0), v_line.delivery_item_id)
        RETURNING id INTO v_batch_id;

        INSERT INTO public.stock_movements
          (product_id, store_id, batch_id, type, quantity, unit_cost, delivery_id, shipment_id, notes, created_by)
        VALUES
          (v_line.product_id, v_ship.store_id, v_batch_id, 'correction', v_back, coalesce(v_cost, 0),
           v_line.delivery_id, p_shipment_id, 'Поправено приемане на ' || v_label || ': ' || v_note, p_user);

        UPDATE public.products SET quantity_on_hand = quantity_on_hand + v_back WHERE id = v_line.product_id;
      END IF;
    ELSE
      -- Fewer arrived than recorded: the difference leaves the store, FIFO.
      v_rem := -v_delta;
      FOR v_batch IN
        SELECT id, quantity_remaining, unit_cost
        FROM public.stock_batches
        WHERE product_id = v_line.product_id AND store_id = v_ship.store_id AND quantity_remaining > 0
        ORDER BY created_at, id
        FOR UPDATE
      LOOP
        EXIT WHEN v_rem = 0;
        v_take := LEAST(v_rem, v_batch.quantity_remaining);
        UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
        INSERT INTO public.stock_movements
          (product_id, store_id, batch_id, type, quantity, unit_cost, delivery_id, shipment_id, notes, created_by)
        VALUES
          (v_line.product_id, v_ship.store_id, v_batch.id, 'correction', -v_take, v_batch.unit_cost,
           v_line.delivery_id, p_shipment_id, 'Поправено приемане на ' || v_label || ': ' || v_note, p_user);
        v_rem := v_rem - v_take;
      END LOOP;
      v_removed := -v_delta - v_rem;
      IF v_removed > 0 THEN
        UPDATE public.products SET quantity_on_hand = quantity_on_hand - v_removed WHERE id = v_line.product_id;
      END IF;
    END IF;

    UPDATE public.shipment_lines SET received_qty = v_line.new_qty WHERE id = v_line.id;

    -- The line's signal.
    SELECT * INTO v_signal FROM public.delivery_signals
    WHERE shipment_line_id = v_line.id AND step = 'store_receive' AND status = 'open'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      IF v_line.new_qty >= v_line.qty THEN
        UPDATE public.delivery_signals
        SET qty_actual = v_line.new_qty, status = 'resolved', resolution = 'recounted',
            resolution_note = v_note, resolved_by = p_user, resolved_at = now()
        WHERE id = v_signal.id;
        INSERT INTO public.delivery_events
          (delivery_id, delivery_item_id, shipment_id, signal_id, type, qty, details, created_by)
        VALUES
          (v_signal.delivery_id, v_signal.delivery_item_id, p_shipment_id, v_signal.id, 'signal_resolved', v_back,
           jsonb_build_object('resolution', 'recounted', 'note', v_note, 'returned_to_store', v_back), p_user);
      ELSE
        UPDATE public.delivery_signals SET qty_actual = v_line.new_qty WHERE id = v_signal.id;
      END IF;
      v_new_sig := v_signal.id;
    ELSIF v_line.new_qty < v_line.qty THEN
      INSERT INTO public.delivery_signals
        (delivery_id, delivery_item_id, shipment_id, shipment_line_id, step, reason,
         qty_expected, qty_actual, note, created_by)
      VALUES
        (v_line.delivery_id, v_line.delivery_item_id, p_shipment_id, v_line.id, 'store_receive', 'short',
         v_line.qty, v_line.new_qty, 'Поправено приемане: ' || v_note, p_user)
      RETURNING id INTO v_new_sig;
      INSERT INTO public.delivery_events
        (delivery_id, delivery_item_id, trip_id, shipment_id, signal_id, type, store_id, qty, details, created_by)
      VALUES
        (v_line.delivery_id, v_line.delivery_item_id, v_ship.trip_id, p_shipment_id, v_new_sig, 'signal_raised',
         v_ship.store_id, v_line.qty - v_line.new_qty,
         jsonb_build_object('step', 'store_receive', 'reason', 'short', 'qty_expected', v_line.qty,
                            'qty_actual', v_line.new_qty, 'removed', v_removed, 'not_removed', v_rem,
                            'product_id', v_line.product_id, 'correction', true),
         p_user);
    ELSE
      v_new_sig := NULL;
    END IF;

    INSERT INTO public.delivery_events
      (delivery_id, delivery_item_id, trip_id, shipment_id, signal_id, type, store_id, qty, details, created_by)
    VALUES
      (v_line.delivery_id, v_line.delivery_item_id, v_ship.trip_id, p_shipment_id, v_new_sig, 'receipt_corrected',
       v_ship.store_id, v_delta,
       jsonb_build_object('line_id', v_line.id, 'product_id', v_line.product_id, 'number', v_ship.number,
                          'qty', v_line.qty, 'from', v_old, 'to', v_line.new_qty,
                          'returned', v_back, 'removed', v_removed, 'not_removed', v_rem,
                          'not_returned', GREATEST(v_delta, 0) - v_back, 'note', v_note),
       p_user);

    v_changed := v_changed + 1;
    v_ret_all := v_ret_all + v_back;
    v_rem_all := v_rem_all + v_removed;
    v_kept_all := v_kept_all + v_rem;
    IF v_line.delivery_id IS NOT NULL AND NOT v_line.delivery_id = ANY (v_deliveries) THEN
      v_deliveries := v_deliveries || v_line.delivery_id;
    END IF;
  END LOOP;

  IF v_changed = 0 THEN
    RAISE EXCEPTION 'Няма промяна: бройките са същите като при приемането';
  END IF;

  v_status := CASE WHEN EXISTS (SELECT 1 FROM public.shipment_lines
                                WHERE shipment_id = p_shipment_id AND coalesce(received_qty, qty) < qty)
                   THEN 'received_with_issues' ELSE 'received' END;
  UPDATE public.shipments SET status = v_status WHERE id = p_shipment_id;

  FOREACH v_delivery IN ARRAY v_deliveries LOOP
    PERFORM public._complete_delivery_if_done(v_delivery, p_user);
  END LOOP;

  RETURN jsonb_build_object('changed', v_changed, 'returned', v_ret_all, 'removed', v_rem_all,
                            'not_removed', v_kept_all, 'status', v_status);
END;
$$;
REVOKE ALL ON FUNCTION public.correct_store_receipt(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_store_receipt(uuid, uuid, jsonb, text) TO service_role;
