-- Външен склад (Владимир, 2026-12-11): „За телекомплект са ни склад, те не продават, ние
-- им плащаме за съхранение … не искам да се остойностяват като продажби там, като склад
-- трябва да ги третираме.“
--
-- 1. stores.is_external_storage: a place that only keeps our stock (Телекомплект). Its
--    units are our stock at cost, as in Офис; it has no till, no sales, no plan, no low
--    stock and no place in the delivery distribution. Офис stays THE warehouse
--    (is_warehouse, exactly one: send_trip relies on it), so this is a separate flag.
-- 2. No sale can be written there: a trigger on sales refuses it, whatever screen or
--    function tries.
-- 3. confirm_shipment (replaced, otherwise exactly as in 20261203_courier_trips, which
--    is what production runs): nobody works at a външен склад, so Офис people and drivers
--    may accept its shipments. The app accepts them right after the trip leaves.
--
-- Additive: the app before this change never sets the flag, and a store without it
-- behaves exactly as before. Re-runnable; removes nothing.

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS is_external_storage boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.stores.is_external_storage IS
  'Външен склад: only keeps our stock (e.g. Телекомплект). No till, no sales, not in the delivery distribution; stock counts at cost.';

ALTER TABLE public.stores DROP CONSTRAINT IF EXISTS stores_external_storage_check;
ALTER TABLE public.stores ADD CONSTRAINT stores_external_storage_check
  CHECK (NOT is_external_storage OR (NOT coalesce(is_warehouse, false) AND NOT is_transit));

-- 2. No sales at a външен склад.
CREATE OR REPLACE FUNCTION public.sales_not_at_external_storage()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_name text;
BEGIN
  SELECT name INTO v_name FROM public.stores WHERE id = NEW.store_id AND is_external_storage;
  IF FOUND THEN
    RAISE EXCEPTION '% е външен склад: там не се записват продажби', v_name;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sales_not_at_external_storage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sales_not_at_external_storage ON public.sales;
CREATE TRIGGER sales_not_at_external_storage
  BEFORE INSERT OR UPDATE OF store_id ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.sales_not_at_external_storage();

-- 3. confirm_shipment (replaced): the only change is who may accept for a външен склад.
CREATE OR REPLACE FUNCTION public.confirm_shipment(p_shipment_id uuid, p_user uuid, p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user        record;
  v_trip_id     uuid;
  v_ship        record;
  v_lines       jsonb := coalesce(p_lines, '[]'::jsonb);
  v_line        record;
  v_batch       record;
  v_missing     integer;
  v_rem         integer;
  v_take        integer;
  v_removed     integer;
  v_signal      uuid;
  v_note        text;
  v_bad         record;
  v_issues      boolean := false;
  v_signals     integer := 0;
  v_removed_all integer := 0;
  v_kept_all    integer := 0;
  v_received    integer := 0;
  v_status      text;
  v_delivery    uuid;
BEGIN
  SELECT id, role, roles, store_id INTO v_user FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF jsonb_typeof(v_lines) <> 'array' THEN
    RAISE EXCEPTION 'Редовете за потвърждаване трябва да са списък';
  END IF;

  -- The trip first, as send_trip does: two shipments of one trip confirmed at
  -- once queue here, so the second sees the first and can complete the trip.
  SELECT trip_id INTO v_trip_id FROM public.shipments WHERE id = p_shipment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  PERFORM 1 FROM public.trips WHERE id = v_trip_id FOR UPDATE;

  SELECT sh.id, sh.number, sh.status, sh.trip_id, sh.store_id, s.name AS store,
         coalesce(s.is_external_storage, false) AS external INTO v_ship
  FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;

  -- A външен склад has nobody of its own: Офис and the driver who left the boxes there
  -- accept for it (the send route does it right after the trip leaves).
  IF v_user.role <> 'admin' AND v_user.store_id IS DISTINCT FROM v_ship.store_id
     AND NOT (v_ship.external AND coalesce(v_user.roles, '{}') && ARRAY['office', 'driver']::text[]) THEN
    RAISE EXCEPTION 'Само обект % или администратор може да потвърди пратка П-%',
      v_ship.store, lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.status <> 'sent' THEN
    RAISE EXCEPTION 'Пратка П-% не очаква потвърждение: тя е %', lpad(v_ship.number::text, 6, '0'),
      CASE v_ship.status WHEN 'packing' THEN 'в опаковане' WHEN 'packed' THEN 'опакована, но не е изпратена'
                         WHEN 'cancelled' THEN 'махната от курса' ELSE 'вече получена' END;
  END IF;

  -- A courier shipment the courier has not reported delivered: the store's checklist
  -- is the arrival. Its stock comes out of "При куриера" first, then the check runs
  -- on the store's batches as for any shipment.
  IF EXISTS (SELECT 1 FROM public.shipments WHERE id = p_shipment_id AND arrived_at IS NULL) THEN
    PERFORM public._arrive_shipment(p_shipment_id, p_user, 'store');
  END IF;

  PERFORM 1 FROM public.shipment_lines WHERE shipment_id = p_shipment_id ORDER BY id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
             WHERE x.line_id IS NULL OR x.received_qty IS NULL) THEN
    RAISE EXCEPTION 'Всеки ред трябва да има ред от пратката и получено количество';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
             GROUP BY x.line_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Ред от пратката се повтаря';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
             LEFT JOIN public.shipment_lines sl ON sl.id = x.line_id AND sl.shipment_id = p_shipment_id
             WHERE sl.id IS NULL) THEN
    RAISE EXCEPTION 'Ред от потвърждаването не е от тази пратка';
  END IF;
  SELECT count(*)::integer AS n, string_agg(p.name, ', ' ORDER BY p.name) AS names INTO v_bad
  FROM public.shipment_lines sl JOIN public.products p ON p.id = sl.product_id
  WHERE sl.shipment_id = p_shipment_id
    AND sl.id NOT IN (SELECT x.line_id FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text));
  IF v_bad.n > 0 THEN
    RAISE EXCEPTION 'Липсват редове от пратката: потвърдете всеки ред (% бр.: %)', v_bad.n, v_bad.names;
  END IF;
  SELECT p.name, sl.qty, x.received_qty INTO v_bad
  FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
  JOIN public.shipment_lines sl ON sl.id = x.line_id
  JOIN public.products p ON p.id = sl.product_id
  WHERE x.received_qty < 0 OR x.received_qty > sl.qty
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Получени % бр. от „%“, а са изпратени % бр.', v_bad.received_qty, v_bad.name, v_bad.qty;
  END IF;
  SELECT x.reason INTO v_bad
  FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
  JOIN public.shipment_lines sl ON sl.id = x.line_id
  WHERE x.received_qty < sl.qty
    AND nullif(btrim(x.reason), '') IS NOT NULL
    AND btrim(x.reason) NOT IN ('short', 'partial', 'damaged', 'wrong_product', 'wrong_label', 'missing', 'other')
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Непозната причина: %', v_bad.reason;
  END IF;

  FOR v_line IN
    SELECT sl.id, sl.qty, sl.product_id, sl.delivery_item_id, i.delivery_id, p.name,
           x.received_qty, coalesce(nullif(btrim(x.reason), ''), 'short') AS reason, nullif(btrim(x.note), '') AS note
    FROM jsonb_to_recordset(v_lines) AS x(line_id uuid, received_qty integer, reason text, note text)
    JOIN public.shipment_lines sl ON sl.id = x.line_id
    LEFT JOIN public.delivery_items i ON i.id = sl.delivery_item_id
    JOIN public.products p ON p.id = sl.product_id
    ORDER BY sl.product_id, sl.id
  LOOP
    UPDATE public.shipment_lines SET received_qty = v_line.received_qty WHERE id = v_line.id;
    v_received := v_received + v_line.received_qty;

    CONTINUE WHEN v_line.received_qty >= v_line.qty;

    v_issues := true;
    v_missing := v_line.qty - v_line.received_qty;
    v_rem := v_missing;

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
         v_line.delivery_id, p_shipment_id, 'Липса при получаване на П-' || lpad(v_ship.number::text, 6, '0'), p_user);
      v_rem := v_rem - v_take;
    END LOOP;

    v_removed := v_missing - v_rem;
    IF v_removed > 0 THEN
      UPDATE public.products SET quantity_on_hand = quantity_on_hand - v_removed WHERE id = v_line.product_id;
    END IF;

    v_note := v_line.note;
    IF v_rem > 0 THEN
      v_note := concat_ws('. ', v_note, format(
        'Обектът вече е продал част: от наличността са извадени %s от %s липсващи бр., не са извадени %s бр.',
        v_removed, v_missing, v_rem));
    END IF;

    INSERT INTO public.delivery_signals
      (delivery_id, delivery_item_id, shipment_id, shipment_line_id, step, reason,
       qty_expected, qty_actual, note, created_by)
    VALUES
      (v_line.delivery_id, v_line.delivery_item_id, p_shipment_id, v_line.id, 'store_receive', v_line.reason,
       v_line.qty, v_line.received_qty, v_note, p_user)
    RETURNING id INTO v_signal;

    -- removed is what resolve_signal('found') puts back.
    INSERT INTO public.delivery_events
      (delivery_id, delivery_item_id, trip_id, shipment_id, signal_id, type, store_id, qty, details, created_by)
    VALUES
      (v_line.delivery_id, v_line.delivery_item_id, v_ship.trip_id, p_shipment_id, v_signal, 'signal_raised',
       v_ship.store_id, v_missing,
       jsonb_build_object('step', 'store_receive', 'reason', v_line.reason, 'qty_expected', v_line.qty,
                          'qty_actual', v_line.received_qty, 'removed', v_removed, 'not_removed', v_rem,
                          'product_id', v_line.product_id),
       p_user);

    v_signals := v_signals + 1;
    v_removed_all := v_removed_all + v_removed;
    v_kept_all := v_kept_all + v_rem;
  END LOOP;

  v_status := CASE WHEN v_issues THEN 'received_with_issues' ELSE 'received' END;

  UPDATE public.shipments
  SET status = v_status, received_by = p_user, received_at = now()
  WHERE id = p_shipment_id;

  IF NOT EXISTS (SELECT 1 FROM public.shipments
                 WHERE trip_id = v_ship.trip_id AND status NOT IN ('received', 'received_with_issues', 'cancelled')) THEN
    UPDATE public.trips SET status = 'completed', completed_at = now() WHERE id = v_ship.trip_id;
  END IF;

  INSERT INTO public.delivery_events (trip_id, shipment_id, type, store_id, qty, details, created_by)
  SELECT v_ship.trip_id, p_shipment_id, 'store_received', v_ship.store_id, v_received,
         jsonb_build_object('number', v_ship.number, 'status', v_status, 'signals', v_signals,
                            'removed', v_removed_all, 'not_removed', v_kept_all,
                            'delivery_ids', (SELECT coalesce(jsonb_agg(DISTINCT i.delivery_id), '[]'::jsonb)
                                             FROM public.shipment_lines sl
                                             JOIN public.delivery_items i ON i.id = sl.delivery_item_id
                                             WHERE sl.shipment_id = p_shipment_id)),
         p_user;

  FOR v_delivery IN
    SELECT DISTINCT i.delivery_id
    FROM public.shipment_lines sl JOIN public.delivery_items i ON i.id = sl.delivery_item_id
    WHERE sl.shipment_id = p_shipment_id
    ORDER BY i.delivery_id
  LOOP
    PERFORM public._complete_delivery_if_done(v_delivery, p_user);
  END LOOP;

  RETURN jsonb_build_object('status', v_status, 'signals', v_signals,
                            'removed', v_removed_all, 'not_removed', v_kept_all);
END;
$$;


REVOKE ALL ON FUNCTION public.confirm_shipment(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_shipment(uuid, uuid, jsonb) TO service_role;
