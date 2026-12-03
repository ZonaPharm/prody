-- Courier trips, part 2: how the boxes reach the courier, and what to take from
-- the courier when it delivers (Владимир, 2026-12-02).
--
--   Предаване: our person takes the boxes to a courier office ("dropoff", which office),
--   or the courier comes to Офис ("pickup"); the day, the hours and who is responsible.
--   That person gets it in "Задачи".
--   Вземи от куриера: when the courier brings a shipment to a store, the store also
--   takes something from the courier (a parcel, a return) and it goes on to a store
--   or Офис. The store ticks "Взех го".
--
-- Needs 20261203_courier_trips. Nothing changes for trips with our own driver.
-- Re-runnable. SECURITY INVOKER, empty search_path, service_role only.

ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_mode        text;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_user_id     uuid REFERENCES public.users(id);
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_date        date;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_from        time;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_to          time;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_office_code text;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS handover_office_name text;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS pickup_request_id    text;
ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_handover_mode_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_handover_mode_check
  CHECK (handover_mode IS NULL OR handover_mode IN ('dropoff', 'pickup'));
ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_handover_hours_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_handover_hours_check
  CHECK (handover_from IS NULL OR handover_to IS NULL OR handover_from < handover_to);

ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS collect_note        text;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS collect_to_store_id uuid REFERENCES public.stores(id);
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS collect_done_at     timestamptz;
ALTER TABLE public.shipments ADD COLUMN IF NOT EXISTS collect_done_by     uuid REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS trips_handover_user_idx ON public.trips (handover_user_id) WHERE handover_user_id IS NOT NULL;

ALTER TABLE public.delivery_events DROP CONSTRAINT IF EXISTS delivery_events_type_check;
ALTER TABLE public.delivery_events ADD CONSTRAINT delivery_events_type_check
  CHECK (type IN ('created', 'saved', 'received', 'plan_changed', 'ready', 'trip_created',
                  'packed', 'sent', 'store_received', 'signal_raised', 'signal_resolved',
                  'cancelled', 'completed', 'labelled', 'trip_changed', 'unpacked', 'office_added',
                  'carrier_set', 'waybill_set', 'arrived',
                  'handover_set', 'pickup_requested', 'collect_set', 'collected',
                  -- 20261202_store_receipt_correction (PR #46) rewrites the same list: keep its type.
                  'receipt_corrected'));

-- ---------------------------------------------------------------------------
-- set_trip_handover: how an open courier trip reaches the courier.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_trip_handover(
  p_trip_id uuid, p_user uuid, p_mode text, p_person uuid, p_date date,
  p_from time, p_to time, p_office_code text, p_office_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_trip   record;
  v_mode   text := nullif(btrim(coalesce(p_mode, '')), '');
  v_code   text := nullif(btrim(coalesce(p_office_code, '')), '');
  v_office text := nullif(btrim(coalesce(p_office_name, '')), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF v_mode IS NOT NULL AND v_mode NOT IN ('dropoff', 'pickup') THEN
    RAISE EXCEPTION 'Непознат начин на предаване: %', v_mode;
  END IF;
  IF p_person IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_person AND is_active IS NOT FALSE) THEN
    RAISE EXCEPTION 'Отговорникът не е намерен или акаунтът му е спрян';
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from >= p_to THEN
    RAISE EXCEPTION 'Часът „от“ трябва да е преди часа „до“';
  END IF;
  IF v_mode = 'pickup' THEN
    v_code := NULL;
    v_office := NULL;
  END IF;

  SELECT id, number, status, carrier INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Курсът не е намерен';
  END IF;
  IF v_trip.carrier IS NULL THEN
    RAISE EXCEPTION 'Курс К-% е с наш шофьор: няма предаване на куриер', lpad(v_trip.number::text, 6, '0');
  END IF;
  IF v_trip.status <> 'open' THEN
    RAISE EXCEPTION 'Курс К-% не се променя: той е тръгнал', lpad(v_trip.number::text, 6, '0');
  END IF;

  UPDATE public.trips
  SET handover_mode = v_mode, handover_user_id = p_person, handover_date = p_date,
      handover_from = p_from, handover_to = p_to,
      handover_office_code = v_code, handover_office_name = v_office
  WHERE id = p_trip_id;

  INSERT INTO public.delivery_events (trip_id, type, details, created_by)
  VALUES (p_trip_id, 'handover_set',
          jsonb_build_object('mode', v_mode, 'person', p_person, 'date', p_date, 'from', p_from, 'to', p_to,
                             'office_code', v_code, 'office', v_office),
          p_user);

  RETURN jsonb_build_object('trip_id', p_trip_id, 'mode', v_mode);
END;
$$;

-- ---------------------------------------------------------------------------
-- set_trip_pickup_request: the courier was asked to come (its request number).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_trip_pickup_request(p_trip_id uuid, p_user uuid, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_trip record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  SELECT id, number, status, carrier INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Курсът не е намерен';
  END IF;
  IF v_trip.carrier IS NULL THEN
    RAISE EXCEPTION 'Курс К-% е с наш шофьор: няма предаване на куриер', lpad(v_trip.number::text, 6, '0');
  END IF;

  UPDATE public.trips SET pickup_request_id = coalesce(nullif(btrim(coalesce(p_request_id, '')), ''), 'заявен')
  WHERE id = p_trip_id;
  INSERT INTO public.delivery_events (trip_id, type, details, created_by)
  VALUES (p_trip_id, 'pickup_requested', jsonb_build_object('request_id', p_request_id), p_user);
  RETURN jsonb_build_object('trip_id', p_trip_id, 'request_id', p_request_id);
END;
$$;

-- ---------------------------------------------------------------------------
-- set_shipment_collect: what the store takes from the courier at delivery, and
-- where it goes. An empty note clears it. Not after it was taken.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_shipment_collect(p_shipment_id uuid, p_user uuid, p_note text, p_to_store uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_ship record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;

  SELECT sh.id, sh.number, sh.status, sh.store_id, sh.collect_done_at, t.carrier INTO v_ship
  FROM public.shipments sh JOIN public.trips t ON t.id = sh.trip_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  IF v_ship.carrier IS NULL THEN
    RAISE EXCEPTION 'Пратка П-% е с наш шофьор: няма какво да се взема от куриер', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.status = 'cancelled' THEN
    RAISE EXCEPTION 'Пратка П-% е махната от курса', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.collect_done_at IS NOT NULL THEN
    RAISE EXCEPTION 'При пратка П-% вече е взето от куриера: не се променя', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Описанието е до 300 знака';
  END IF;
  IF v_note IS NOT NULL AND p_to_store IS NULL THEN
    RAISE EXCEPTION 'Изберете къде отива взетото';
  END IF;
  IF p_to_store IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.stores WHERE id = p_to_store AND is_active AND NOT is_transit
  ) THEN
    RAISE EXCEPTION 'Обектът, където отива взетото, не е намерен';
  END IF;

  UPDATE public.shipments
  SET collect_note = v_note, collect_to_store_id = CASE WHEN v_note IS NULL THEN NULL ELSE p_to_store END
  WHERE id = p_shipment_id;

  INSERT INTO public.delivery_events (shipment_id, trip_id, type, store_id, details, created_by)
  SELECT id, trip_id, 'collect_set', store_id,
         jsonb_build_object('note', v_note, 'to_store_id', CASE WHEN v_note IS NULL THEN NULL ELSE p_to_store END), p_user
  FROM public.shipments WHERE id = p_shipment_id;

  RETURN jsonb_build_object('shipment_id', p_shipment_id, 'note', v_note);
END;
$$;

-- ---------------------------------------------------------------------------
-- mark_shipment_collected: the store took it from the courier ("Взех го").
-- A user of the shipment's store or an admin, as with the checklist.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_shipment_collected(p_shipment_id uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user record;
  v_ship record;
BEGIN
  SELECT id, role, store_id INTO v_user FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;

  SELECT sh.id, sh.number, sh.status, sh.store_id, sh.collect_note, sh.collect_done_at, s.name AS store INTO v_ship
  FROM public.shipments sh JOIN public.stores s ON s.id = sh.store_id
  WHERE sh.id = p_shipment_id
  FOR UPDATE OF sh;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Пратката не е намерена';
  END IF;
  IF v_user.role <> 'admin' AND v_user.store_id IS DISTINCT FROM v_ship.store_id THEN
    RAISE EXCEPTION 'Само обект % или администратор може да отбележи взетото от куриера', v_ship.store;
  END IF;
  IF v_ship.collect_note IS NULL THEN
    RAISE EXCEPTION 'При пратка П-% няма какво да се взема от куриера', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.status NOT IN ('sent', 'received', 'received_with_issues') THEN
    RAISE EXCEPTION 'Пратка П-% още не е изпратена', lpad(v_ship.number::text, 6, '0');
  END IF;
  IF v_ship.collect_done_at IS NOT NULL THEN
    RETURN jsonb_build_object('shipment_id', p_shipment_id, 'collected', false);
  END IF;

  UPDATE public.shipments SET collect_done_at = now(), collect_done_by = p_user WHERE id = p_shipment_id;
  INSERT INTO public.delivery_events (shipment_id, trip_id, type, store_id, details, created_by)
  SELECT id, trip_id, 'collected', store_id,
         jsonb_build_object('note', collect_note, 'to_store_id', collect_to_store_id), p_user
  FROM public.shipments WHERE id = p_shipment_id;

  RETURN jsonb_build_object('shipment_id', p_shipment_id, 'collected', true);
END;
$$;

REVOKE ALL ON FUNCTION public.set_trip_handover(uuid, uuid, text, uuid, date, time, time, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_trip_handover(uuid, uuid, text, uuid, date, time, time, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.set_trip_pickup_request(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_trip_pickup_request(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.set_shipment_collect(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shipment_collect(uuid, uuid, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.mark_shipment_collected(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_shipment_collected(uuid, uuid) TO service_role;
