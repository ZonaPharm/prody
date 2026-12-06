-- Пратки с куриер (Владимир, 2026-12-02). On top of the delivery migrations up to
-- 20261117_cancel_delivery_from_stores.
--
-- A trip (К-…) is carried either by our own driver, as now, or by a courier company
-- (Спиди, Еконт, Пиджън). With a courier every shipment (П-…) has its own waybill, and
-- the stock does not go straight into the store: it waits "при куриера" (a hidden
-- place, a stores row with is_transit) until the courier reports it delivered or the
-- store accepts it, whichever comes first. Then it moves into the store and sells
-- there. The store still ticks its checklist as now.
--
-- The shipment keeps status 'sent' until the checklist, as now; arrived_at says whether
-- it reached the store ("Получена"):
--   own driver  arrived_at = sent_at (stock in the store at once, as before)
--   courier     arrived_at null while "при куриера"; set by _arrive_shipment
--
--   stores        city, post_code, street, phone, contact_name: the address a courier
--                 needs; is_transit marks the one hidden place "При куриера" (inactive,
--                 not a warehouse, so no store list shows it).
--   trips         carrier: null = own driver, or 'speedy' | 'econt' | 'pigeon'.
--   shipments     carrier (the trip's, set on sending), waybill_number, carrier_price, carrier_status (+ _at), arrived_at,
--                 arrived_by, arrival_source ('send' | 'courier' | 'store' | 'admin').
--   stock_batches transit_shipment_id: which shipment a batch "при куриера" belongs to.
--
--   set_trip_carrier       who carries an open trip
--   set_shipment_waybill   the waybill number and price of a courier shipment
--   send_trip (replaced)   courier: waybills required, stock to "При куриера"
--   _arrive_shipment       "при куриера" → the store, one transfer pair per batch
--   mark_shipment_arrived  the courier delivered it (later from the courier's API; an
--                          admin by hand until then)
--   confirm_shipment (replaced) a shipment still "при куриера" arrives first
--
-- Nothing changes for trips with our own driver. Re-runnable. Same rules as the other
-- delivery functions: SECURITY INVOKER, empty search_path, fully qualified names,
-- Bulgarian messages for anything the user can fix, service_role only.

ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS city         text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS post_code    text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS street       text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS phone        text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS contact_name text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS is_transit   boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS stores_one_transit ON public.stores (is_transit) WHERE is_transit;

INSERT INTO public.stores (name, is_active, is_warehouse, is_transit)
SELECT 'При куриера', false, false, true
WHERE NOT EXISTS (SELECT 1 FROM public.stores WHERE is_transit);

-- The hidden place is never switched on and never a warehouse: then every list of
-- active stores, every till and send_trip's warehouse check pass it by.
ALTER TABLE public.stores DROP CONSTRAINT IF EXISTS stores_transit_check;
ALTER TABLE public.stores ADD CONSTRAINT stores_transit_check
  CHECK (NOT is_transit OR (NOT is_active AND NOT coalesce(is_warehouse, false)));

ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS carrier text;
ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_carrier_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_carrier_check
  CHECK (carrier IS NULL OR carrier IN ('speedy', 'econt', 'pigeon'));

-- carrier is the trip's, copied when it leaves: the store reads its shipments, not trips.
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS carrier           text;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS waybill_number    text;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS carrier_price     numeric(10, 2);
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS carrier_status    text;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS carrier_status_at timestamptz;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS arrived_at        timestamptz;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS arrived_by        uuid REFERENCES public.users(id);
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS arrival_source    text;
ALTER TABLE public.shipments DROP CONSTRAINT IF EXISTS shipments_carrier_check;
ALTER TABLE public.shipments ADD CONSTRAINT shipments_carrier_check
  CHECK (carrier IS NULL OR carrier IN ('speedy', 'econt', 'pigeon'));
ALTER TABLE public.shipments DROP CONSTRAINT IF EXISTS shipments_carrier_price_check;
ALTER TABLE public.shipments ADD CONSTRAINT shipments_carrier_price_check
  CHECK (carrier_price IS NULL OR carrier_price >= 0);
ALTER TABLE public.shipments DROP CONSTRAINT IF EXISTS shipments_arrival_source_check;
ALTER TABLE public.shipments ADD CONSTRAINT shipments_arrival_source_check
  CHECK (arrival_source IS NULL OR arrival_source IN ('send', 'courier', 'store', 'admin'));

-- Shipments that left with our own driver before this migration reached the store
-- when they were sent.
UPDATE public.shipments
SET arrived_at = sent_at, arrived_by = sent_by, arrival_source = 'send'
WHERE arrived_at IS NULL AND sent_at IS NOT NULL;

ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS transit_shipment_id uuid REFERENCES public.shipments(id);
CREATE INDEX IF NOT EXISTS stock_batches_transit_shipment_idx
  ON public.stock_batches (transit_shipment_id) WHERE transit_shipment_id IS NOT NULL;

ALTER TABLE public.delivery_events DROP CONSTRAINT IF EXISTS delivery_events_type_check;
ALTER TABLE public.delivery_events ADD CONSTRAINT delivery_events_type_check
  CHECK (type IN ('created', 'saved', 'received', 'plan_changed', 'ready', 'trip_created',
                  'packed', 'sent', 'store_received', 'signal_raised', 'signal_resolved',
                  'cancelled', 'completed', 'labelled', 'trip_changed', 'unpacked', 'office_added',
                  'carrier_set', 'waybill_set', 'arrived',
                  -- 20261202_store_receipt_correction (PR #46) rewrites the same list: keep its type.
                  'receipt_corrected'));

-- ---------------------------------------------------------------------------
-- set_trip_carrier: who carries an open trip. null = our own driver.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_trip_carrier(p_trip_id uuid, p_user uuid, p_carrier text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_trip    record;
  v_carrier text := nullif(btrim(coalesce(p_carrier, '')), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF v_carrier IS NOT NULL AND v_carrier NOT IN ('speedy', 'econt', 'pigeon') THEN
    RAISE EXCEPTION 'Непознат куриер: %', v_carrier;
  END IF;

  SELECT id, number, status, carrier INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Курсът не е намерен';
  END IF;
  IF v_trip.status <> 'open' THEN
    RAISE EXCEPTION 'Курс К-% не се променя: той е тръгнал', lpad(v_trip.number::text, 6, '0');
  END IF;

  IF v_trip.carrier IS DISTINCT FROM v_carrier THEN
    -- A courier carries it: no driver of ours is planned for it any more.
    UPDATE public.trips
    SET carrier = v_carrier,
        planned_driver_id = CASE WHEN v_carrier IS NULL THEN planned_driver_id END
    WHERE id = p_trip_id;
    INSERT INTO public.delivery_events (trip_id, type, details, created_by)
    VALUES (p_trip_id, 'carrier_set', jsonb_build_object('from', v_trip.carrier, 'to', v_carrier), p_user);
  END IF;

  RETURN jsonb_build_object('trip_id', p_trip_id, 'carrier', v_carrier);
END;
$$;

-- ---------------------------------------------------------------------------
-- set_shipment_waybill: the waybill of one shipment on a courier trip, typed by hand
-- for now (later filled from the courier's API). It can be corrected until the
-- shipment reaches the store. An empty number clears it while the trip is open.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_shipment_waybill(p_shipment_id uuid, p_user uuid, p_number text, p_price numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_ship   record;
  v_number text := nullif(btrim(coalesce(p_number, '')), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF p_price IS NOT NULL AND p_price < 0 THEN
    RAISE EXCEPTION 'Цената на товарителницата не може да е отрицателна';
  END IF;
  IF v_number IS NOT NULL AND (length(v_number) > 40 OR v_number !~ '^[A-Za-z0-9-]+$') THEN
    RAISE EXCEPTION 'Номерът на товарителницата може да има само цифри, латински букви и тире (до 40)';
  END IF;

  SELECT sh.id, sh.number, sh.status, sh.trip_id, sh.arrived_at, sh.waybill_number, t.carrier, t.status AS trip_status
    INTO v_ship
  FROM public.shipments sh JOIN public.trips t ON t.id = sh.trip_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  IF v_ship.carrier IS NULL THEN
    RAISE EXCEPTION 'Пратка П-% е с наш шофьор: няма товарителница', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.status IN ('cancelled', 'received', 'received_with_issues') OR v_ship.arrived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Пратка П-% вече е получена: товарителницата не се променя', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_number IS NULL AND v_ship.trip_status <> 'open' THEN
    RAISE EXCEPTION 'Пратка П-% е изпратена: товарителницата може да се поправи, но не и да се махне',
      lpad(v_ship.number::text, 6, '0');
  END IF;

  UPDATE public.shipments SET waybill_number = v_number, carrier_price = p_price WHERE id = p_shipment_id;

  INSERT INTO public.delivery_events (trip_id, shipment_id, type, details, created_by)
  VALUES (v_ship.trip_id, p_shipment_id, 'waybill_set',
          jsonb_build_object('number', v_number, 'price', p_price, 'previous', v_ship.waybill_number,
                             'carrier', v_ship.carrier), p_user);

  RETURN jsonb_build_object('shipment_id', p_shipment_id, 'waybill_number', v_number, 'carrier_price', p_price);
END;
$$;

-- ---------------------------------------------------------------------------
-- send_trip (replaced): as in 20261112_deliveries_office_stock; on a courier trip every
-- shipment needs its waybill and the stock goes to "При куриера", one batch per
-- shipment (transit_shipment_id), instead of straight into the store.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.send_trip(p_trip_id uuid, p_driver uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_trip     record;
  v_wh       uuid;
  v_wh_name  text;
  v_wh_count integer;
  v_ships    integer;
  v_bad      record;
  v_prod     record;
  v_line     record;
  v_batch    record;
  v_avail    integer;
  v_rem      integer;
  v_take     integer;
  v_new      uuid;
  v_units    integer := 0;
  v_batches  integer := 0;
  v_transit  uuid;
  v_target   uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_driver) THEN
    RAISE EXCEPTION 'Непознат шофьор (потребител)';
  END IF;

  SELECT id, number, status, carrier INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Курсът не е намерен';
  END IF;
  IF v_trip.status <> 'open' THEN
    RAISE EXCEPTION 'Курс К-% вече е тръгнал', lpad(v_trip.number::text, 6, '0');
  END IF;

  SELECT count(*), (array_agg(id))[1], (array_agg(name))[1] INTO v_wh_count, v_wh, v_wh_name
  FROM public.stores WHERE is_warehouse AND is_active;
  IF v_wh_count <> 1 THEN
    RAISE EXCEPTION 'Трябва да има точно един активен склад (обект с is_warehouse), а има %', v_wh_count;
  END IF;

  PERFORM 1 FROM public.shipments WHERE trip_id = p_trip_id ORDER BY id FOR UPDATE;
  SELECT count(*) INTO v_ships FROM public.shipments WHERE trip_id = p_trip_id AND status <> 'cancelled';
  IF v_ships = 0 THEN
    RAISE EXCEPTION 'Курс К-% няма пратки', lpad(v_trip.number::text, 6, '0');
  END IF;

  SELECT sh.number, s.name AS store INTO v_bad
  FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
  WHERE sh.trip_id = p_trip_id AND sh.status NOT IN ('packed', 'cancelled')
  ORDER BY s.name LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Пратка П-% за % още не е опакована', lpad(v_bad.number::text, 6, '0'), v_bad.store;
  END IF;

  -- A courier trip: every shipment needs its waybill, and the stock waits "при куриера".
  IF v_trip.carrier IS NOT NULL THEN
    SELECT sh.number, s.name AS store INTO v_bad
    FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
    WHERE sh.trip_id = p_trip_id AND sh.status <> 'cancelled' AND nullif(btrim(sh.waybill_number), '') IS NULL
    ORDER BY s.name LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Пратка П-% за % няма товарителница', lpad(v_bad.number::text, 6, '0'), v_bad.store;
    END IF;
    SELECT id INTO v_transit FROM public.stores WHERE is_transit;
    IF v_transit IS NULL THEN
      RAISE EXCEPTION 'Липсва мястото „При куриера“ (обект с is_transit)';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.shipment_lines sl JOIN public.shipments sh ON sh.id = sl.shipment_id
                 WHERE sh.trip_id = p_trip_id) THEN
    RAISE EXCEPTION 'Курс К-% няма нито един ред', lpad(v_trip.number::text, 6, '0');
  END IF;

  PERFORM 1 FROM public.delivery_item_plan pl
  WHERE pl.id IN (SELECT sl.plan_id FROM public.shipment_lines sl
                  JOIN public.shipments sh ON sh.id = sl.shipment_id
                  WHERE sh.trip_id = p_trip_id AND sl.plan_id IS NOT NULL)
  ORDER BY pl.id
  FOR UPDATE;

  SELECT d.number, d.status INTO v_bad
  FROM public.shipment_lines sl
  JOIN public.shipments sh ON sh.id = sl.shipment_id
  JOIN public.delivery_items i ON i.id = sl.delivery_item_id
  JOIN public.deliveries d ON d.id = i.delivery_id
  WHERE sh.trip_id = p_trip_id AND d.status NOT IN ('expected', 'in_progress')
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Доставка Д-% в курса е %: махнете я от пратките', lpad(v_bad.number::text, 6, '0'),
      CASE v_bad.status WHEN 'completed' THEN 'приключена' WHEN 'cancelled' THEN 'отказана' ELSE v_bad.status END;
  END IF;

  SELECT p.name AS product, s.name AS store, pl.ready_qty, pl.shipped_qty, x.qty INTO v_bad
  FROM (SELECT sl.plan_id, sum(sl.qty)::integer AS qty
        FROM public.shipment_lines sl JOIN public.shipments sh ON sh.id = sl.shipment_id
        WHERE sh.trip_id = p_trip_id AND sl.plan_id IS NOT NULL GROUP BY sl.plan_id) x
  JOIN public.delivery_item_plan pl ON pl.id = x.plan_id
  JOIN public.delivery_items i ON i.id = pl.delivery_item_id
  JOIN public.products p ON p.id = i.product_id
  JOIN public.stores s ON s.id = pl.store_id
  WHERE pl.shipped_qty + x.qty > pl.ready_qty
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Изпращане над готовото за „%“ към %: готови % бр., вече изпратени % бр., сега % бр.',
      v_bad.product, v_bad.store, v_bad.ready_qty, v_bad.shipped_qty, v_bad.qty;
  END IF;

  FOR v_prod IN
    SELECT sl.product_id, p.name, sum(sl.qty)::integer AS need
    FROM public.shipment_lines sl
    JOIN public.shipments sh ON sh.id = sl.shipment_id
    JOIN public.products p ON p.id = sl.product_id
    WHERE sh.trip_id = p_trip_id
    GROUP BY sl.product_id, p.name
    ORDER BY sl.product_id
  LOOP
    PERFORM 1 FROM public.stock_batches
    WHERE product_id = v_prod.product_id AND store_id = v_wh AND quantity_remaining > 0
    ORDER BY created_at, id
    FOR UPDATE;
    SELECT coalesce(sum(quantity_remaining), 0) INTO v_avail
    FROM public.stock_batches WHERE product_id = v_prod.product_id AND store_id = v_wh;
    IF v_avail < v_prod.need THEN
      RAISE EXCEPTION 'Недостатъчна наличност в % за „%“: нужни % бр., налични % бр.',
        v_wh_name, v_prod.name, v_prod.need, v_avail;
    END IF;

    FOR v_line IN
      SELECT sl.id, sl.qty, sl.plan_id, sl.delivery_item_id, i.delivery_id, sh.id AS shipment_id, sh.store_id
      FROM public.shipment_lines sl
      JOIN public.shipments sh ON sh.id = sl.shipment_id
      JOIN public.stores s ON s.id = sh.store_id
      LEFT JOIN public.delivery_items i ON i.id = sl.delivery_item_id
      WHERE sh.trip_id = p_trip_id AND sl.product_id = v_prod.product_id
      ORDER BY s.name, sl.id
    LOOP
      v_rem := v_line.qty;
      FOR v_batch IN
        SELECT id, quantity_remaining, unit_cost
        FROM public.stock_batches
        WHERE product_id = v_prod.product_id AND store_id = v_wh AND quantity_remaining > 0
        ORDER BY created_at, id
        FOR UPDATE
      LOOP
        EXIT WHEN v_rem = 0;
        v_take := LEAST(v_rem, v_batch.quantity_remaining);
        v_target := coalesce(v_transit, v_line.store_id);

        UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;

        INSERT INTO public.stock_movements
          (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id,
           delivery_id, shipment_id, created_by)
        VALUES
          (v_prod.product_id, v_wh, v_batch.id, 'transfer_out', -v_take, v_batch.unit_cost, v_line.store_id,
           v_line.delivery_id, v_line.shipment_id, p_driver);

        INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id,
                                          transit_shipment_id, created_at)
        VALUES (v_prod.product_id, v_target, v_take, v_batch.unit_cost, v_line.delivery_item_id,
                CASE WHEN v_transit IS NOT NULL THEN v_line.shipment_id END, clock_timestamp())
        RETURNING id INTO v_new;

        INSERT INTO public.stock_movements
          (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id,
           delivery_id, shipment_id, created_by)
        VALUES
          (v_prod.product_id, v_target, v_new, 'transfer_in', v_take, v_batch.unit_cost, v_wh,
           v_line.delivery_id, v_line.shipment_id, p_driver);

        v_rem := v_rem - v_take;
        v_batches := v_batches + 1;
      END LOOP;

      IF v_rem > 0 THEN
        -- Cannot happen after the check above; kept so a bug cannot ship short.
        RAISE EXCEPTION 'Недостатъчна наличност в % за „%“: липсват % бр.', v_wh_name, v_prod.name, v_rem;
      END IF;

      IF v_line.plan_id IS NOT NULL THEN
        UPDATE public.delivery_item_plan SET shipped_qty = shipped_qty + v_line.qty WHERE id = v_line.plan_id;
      END IF;
      v_units := v_units + v_line.qty;
    END LOOP;
  END LOOP;

  -- Own driver: the stock is in the store from now on ("получена" at once). Courier:
  -- it waits "при куриера" until the courier delivers or the store accepts it.
  UPDATE public.shipments
  SET status = 'sent', sent_by = p_driver, sent_at = now(), carrier = v_trip.carrier,
      arrived_at = CASE WHEN v_transit IS NULL THEN now() END,
      arrived_by = CASE WHEN v_transit IS NULL THEN p_driver END,
      arrival_source = CASE WHEN v_transit IS NULL THEN 'send' END
  WHERE trip_id = p_trip_id AND status = 'packed';

  UPDATE public.trips
  SET status = 'departed', driver_id = p_driver, departed_at = now()
  WHERE id = p_trip_id;

  INSERT INTO public.delivery_events (trip_id, shipment_id, type, store_id, qty, details, created_by)
  SELECT sh.trip_id, sh.id, 'sent', sh.store_id, sum(sl.qty)::integer,
         jsonb_build_object('number', sh.number, 'lines', count(*), 'box_count', sh.box_count,
                            'delivery_ids', coalesce(jsonb_agg(DISTINCT i.delivery_id)
                                                       FILTER (WHERE i.delivery_id IS NOT NULL), '[]'::jsonb),
                            'office_units', coalesce(sum(sl.qty) FILTER (WHERE sl.plan_id IS NULL), 0),
                            'carrier', v_trip.carrier, 'waybill', sh.waybill_number),
         p_driver
  FROM public.shipments sh
  JOIN public.shipment_lines sl ON sl.shipment_id = sh.id
  LEFT JOIN public.delivery_items i ON i.id = sl.delivery_item_id
  WHERE sh.trip_id = p_trip_id
  GROUP BY sh.id;

  RETURN jsonb_build_object('trip_id', p_trip_id, 'number', v_trip.number, 'shipments', v_ships,
                            'units', v_units, 'batches', v_batches, 'carrier', v_trip.carrier);
END;
$$;

-- ---------------------------------------------------------------------------
-- _arrive_shipment: a courier shipment reaches its store. Every batch it has "при
-- куриера" moves into the store at the same cost (transfer_out from "При куриера",
-- transfer_in to the store, both with the shipment and its delivery); from then on it
-- sells there. Does nothing for a shipment that has arrived already. Called by
-- mark_shipment_arrived and confirm_shipment, inside their transaction.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._arrive_shipment(p_shipment_id uuid, p_user uuid, p_source text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_ship    record;
  v_transit uuid;
  v_batch   record;
  v_new     uuid;
  v_units   integer := 0;
BEGIN
  IF p_source IS NULL OR p_source NOT IN ('courier', 'store', 'admin') THEN
    RAISE EXCEPTION 'Непознат начин на получаване: %', p_source;
  END IF;

  SELECT sh.id, sh.number, sh.status, sh.store_id, sh.trip_id, sh.arrived_at, t.carrier INTO v_ship
  FROM public.shipments sh JOIN public.trips t ON t.id = sh.trip_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  IF v_ship.arrived_at IS NOT NULL THEN
    RETURN 0;
  END IF;
  IF v_ship.status <> 'sent' THEN
    RAISE EXCEPTION 'Пратка П-% не е на път', lpad(v_ship.number::text, 6, '0');
  END IF;

  SELECT id INTO v_transit FROM public.stores WHERE is_transit;

  FOR v_batch IN
    SELECT b.id, b.product_id, b.quantity_remaining, b.unit_cost, b.delivery_item_id, i.delivery_id
    FROM public.stock_batches b
    LEFT JOIN public.delivery_items i ON i.id = b.delivery_item_id
    WHERE b.transit_shipment_id = p_shipment_id AND b.store_id = v_transit AND b.quantity_remaining > 0
    ORDER BY b.product_id, b.created_at, b.id
    FOR UPDATE OF b
  LOOP
    UPDATE public.stock_batches SET quantity_remaining = 0 WHERE id = v_batch.id;

    INSERT INTO public.stock_movements
      (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id,
       delivery_id, shipment_id, created_by)
    VALUES
      (v_batch.product_id, v_transit, v_batch.id, 'transfer_out', -v_batch.quantity_remaining, v_batch.unit_cost,
       v_ship.store_id, v_batch.delivery_id, p_shipment_id, p_user);

    INSERT INTO public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id, created_at)
    VALUES (v_batch.product_id, v_ship.store_id, v_batch.quantity_remaining, v_batch.unit_cost, v_batch.delivery_item_id,
            clock_timestamp())
    RETURNING id INTO v_new;

    INSERT INTO public.stock_movements
      (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id,
       delivery_id, shipment_id, created_by)
    VALUES
      (v_batch.product_id, v_ship.store_id, v_new, 'transfer_in', v_batch.quantity_remaining, v_batch.unit_cost,
       v_transit, v_batch.delivery_id, p_shipment_id, p_user);

    v_units := v_units + v_batch.quantity_remaining;
  END LOOP;

  UPDATE public.shipments
  SET arrived_at = now(), arrived_by = p_user, arrival_source = p_source
  WHERE id = p_shipment_id;

  INSERT INTO public.delivery_events (trip_id, shipment_id, type, store_id, qty, details, created_by)
  VALUES (v_ship.trip_id, p_shipment_id, 'arrived', v_ship.store_id, v_units,
          jsonb_build_object('number', v_ship.number, 'source', p_source, 'carrier', v_ship.carrier), p_user);

  RETURN v_units;
END;
$$;

-- ---------------------------------------------------------------------------
-- mark_shipment_arrived: the courier delivered a shipment ("Получена"). The stock goes
-- into the store; the store still ticks its checklist. p_source 'courier' (from the
-- courier's status) or 'admin' (by hand). A shipment that has arrived already is left
-- as it is.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_shipment_arrived(p_shipment_id uuid, p_user uuid, p_source text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_ship  record;
  v_units integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('courier', 'admin') THEN
    RAISE EXCEPTION 'Непознат начин на получаване: %', p_source;
  END IF;

  -- The trip first, in the same order as confirm_shipment.
  SELECT sh.trip_id INTO v_ship FROM public.shipments sh WHERE sh.id = p_shipment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  PERFORM 1 FROM public.trips WHERE id = v_ship.trip_id FOR UPDATE;

  SELECT sh.id, sh.number, sh.status, sh.arrived_at, t.carrier INTO v_ship
  FROM public.shipments sh JOIN public.trips t ON t.id = sh.trip_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF v_ship.carrier IS NULL THEN
    RAISE EXCEPTION 'Пратка П-% е с наш шофьор: тя е в магазина от тръгването', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.arrived_at IS NOT NULL THEN
    RETURN jsonb_build_object('shipment_id', p_shipment_id, 'arrived', false, 'units', 0);
  END IF;
  IF v_ship.status <> 'sent' THEN
    RAISE EXCEPTION 'Пратка П-% не е на път', lpad(v_ship.number::text, 6, '0');
  END IF;

  v_units := public._arrive_shipment(p_shipment_id, p_user, p_source);
  RETURN jsonb_build_object('shipment_id', p_shipment_id, 'arrived', true, 'units', v_units);
END;
$$;

-- ---------------------------------------------------------------------------
-- confirm_shipment (replaced): as in 20261112_deliveries_office_stock; a courier shipment
-- still "при куриера" arrives first (_arrive_shipment, source 'store').
-- ---------------------------------------------------------------------------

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
  SELECT id, role, store_id INTO v_user FROM public.users WHERE id = p_user;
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

  SELECT sh.id, sh.number, sh.status, sh.trip_id, sh.store_id, s.name AS store INTO v_ship
  FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;

  IF v_user.role <> 'admin' AND v_user.store_id IS DISTINCT FROM v_ship.store_id THEN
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

REVOKE ALL ON FUNCTION public.set_trip_carrier(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_trip_carrier(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.set_shipment_waybill(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shipment_waybill(uuid, uuid, text, numeric) TO service_role;
REVOKE ALL ON FUNCTION public.send_trip(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_trip(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public._arrive_shipment(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._arrive_shipment(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.mark_shipment_arrived(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_shipment_arrived(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.confirm_shipment(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_shipment(uuid, uuid, jsonb) TO service_role;
