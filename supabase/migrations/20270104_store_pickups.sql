-- Вземане на стока от един обект за друг (прехвърляне по предложение, одобрено от CEO).
--
-- Владимир, 2026-12-11: всяко действие е задача, за да се следи процесът, и да е ясно
-- на изпълнителя. Стъпките:
--   approved   CEO одобри: обект А трябва да отдели стоката; шофьор и ден (може да липсват:
--              тогава Офис ги избира).
--   set_aside  обект А е отделил стоката („Отделих ги“).
--   picked     шофьорът я взе („Взех ги“): чак тогава бройките минават от А в Офис
--              (transfer_stock, FIFO, в една транзакция).
--   shipped    Офис я сложи в пратка за обект Б: към чакаща пратка за Б („заедно“) или в
--              нов курс („отделно“, собствен шофьор или куриер) — add_office_stock. Оттам
--              пратката върви по познатия път: опаковане, изпращане, приемане в Б.
--   cancelled  отказано преди взимането; нищо не е мръднало.
--
-- lines: [{product_id, qty, picked_qty?}] — какво да се вземе и колко реално е взето.
-- Само за service_role: API-то проверява кой какво може.

CREATE SEQUENCE IF NOT EXISTS public.store_pickup_number_seq;

CREATE TABLE IF NOT EXISTS public.store_pickups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         integer UNIQUE NOT NULL DEFAULT nextval('public.store_pickup_number_seq'),
  from_store_id  uuid NOT NULL REFERENCES public.stores(id),
  to_store_id    uuid NOT NULL REFERENCES public.stores(id),
  status         text NOT NULL DEFAULT 'approved'
                 CONSTRAINT store_pickups_status_check CHECK (status IN ('approved', 'set_aside', 'picked', 'shipped', 'cancelled')),
  lines          jsonb NOT NULL
                 CONSTRAINT store_pickups_lines_check CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0),
  driver_id      uuid REFERENCES public.users(id),
  planned_date   date,
  -- Курсът, който и без това минава през обект А (ако е избран такъв).
  trip_id        uuid REFERENCES public.trips(id),
  suggestion_id  uuid,
  created_by     uuid NOT NULL REFERENCES public.users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  set_aside_by   uuid REFERENCES public.users(id),
  set_aside_at   timestamptz,
  picked_by      uuid REFERENCES public.users(id),
  picked_at      timestamptz,
  shipment_id    uuid REFERENCES public.shipments(id),
  shipped_by     uuid REFERENCES public.users(id),
  shipped_at     timestamptz,
  cancelled_by   uuid REFERENCES public.users(id),
  cancelled_at   timestamptz,
  cancel_reason  text CONSTRAINT store_pickups_cancel_reason_check CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  CONSTRAINT store_pickups_stores_check CHECK (from_store_id <> to_store_id)
);

CREATE INDEX IF NOT EXISTS store_pickups_open_idx ON public.store_pickups (status) WHERE status IN ('approved', 'set_aside', 'picked');

ALTER TABLE public.store_pickups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.store_pickups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.store_pickups TO service_role;
REVOKE ALL ON SEQUENCE public.store_pickup_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.store_pickup_number_seq TO service_role;

COMMENT ON TABLE public.store_pickups IS
  'Taking goods from store A for store B (a move approved by the CEO): set aside -> driver picks up (stock A -> Офис) -> into a shipment for B. Service role only.';

-- ---------------------------------------------------------------------------
-- create_store_pickup: CEO одобри прехвърляне. Нищо не мърда още.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_store_pickup(
  p_user uuid, p_from uuid, p_to uuid, p_lines jsonb,
  p_driver uuid DEFAULT NULL, p_date date DEFAULT NULL, p_trip uuid DEFAULT NULL, p_suggestion uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_lines jsonb;
  v_row   record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
    RAISE EXCEPTION 'Изберете два различни обекта';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stores WHERE id IN (p_from, p_to) AND (coalesce(is_warehouse, false) OR NOT is_active))
     OR (SELECT count(*) FROM public.stores WHERE id IN (p_from, p_to)) <> 2 THEN
    RAISE EXCEPTION 'Вземане става само между активни обекти (не Офис)';
  END IF;
  IF jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Добавете поне един продукт';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS x(product_id uuid, qty integer)
             LEFT JOIN public.products p ON p.id = x.product_id
             WHERE x.product_id IS NULL OR x.qty IS NULL OR x.qty < 1 OR p.id IS NULL) THEN
    RAISE EXCEPTION 'Всеки ред трябва да има продукт и брой поне 1';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS x(product_id uuid, qty integer)
             GROUP BY x.product_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Продукт се повтаря';
  END IF;
  IF p_driver IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_driver AND is_active IS NOT FALSE) THEN
    RAISE EXCEPTION 'Шофьорът не е активен';
  END IF;
  IF p_trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trips WHERE id = p_trip AND status = 'open') THEN
    RAISE EXCEPTION 'Курсът вече е тръгнал или не съществува';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', (e.v->>'product_id')::uuid, 'qty', (e.v->>'qty')::integer) ORDER BY e.ord)
  INTO v_lines
  FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS e(v, ord);

  INSERT INTO public.store_pickups (from_store_id, to_store_id, lines, driver_id, planned_date, trip_id, suggestion_id, created_by)
  VALUES (p_from, p_to, v_lines, p_driver, p_date, p_trip, p_suggestion, p_user)
  RETURNING id, number INTO v_row;
  RETURN jsonb_build_object('id', v_row.id, 'number', v_row.number);
END $$;

-- ---------------------------------------------------------------------------
-- set_store_pickup_plan: кой и кога ще вземе (докато не е взето).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_store_pickup_plan(p_id uuid, p_user uuid, p_driver uuid, p_date date, p_trip uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE v_p record;
BEGIN
  SELECT id, status INTO v_p FROM public.store_pickups WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Вземането не е намерено'; END IF;
  IF v_p.status NOT IN ('approved', 'set_aside') THEN
    RAISE EXCEPTION 'Стоката вече е взета: шофьорът не се сменя';
  END IF;
  IF p_driver IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_driver AND is_active IS NOT FALSE) THEN
    RAISE EXCEPTION 'Шофьорът не е активен';
  END IF;
  IF p_trip IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trips WHERE id = p_trip AND status = 'open') THEN
    RAISE EXCEPTION 'Курсът вече е тръгнал или не съществува';
  END IF;
  UPDATE public.store_pickups SET driver_id = p_driver, planned_date = p_date, trip_id = p_trip WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id);
END $$;

-- ---------------------------------------------------------------------------
-- mark_store_pickup_set_aside: обект А отдели стоката.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_store_pickup_set_aside(p_id uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE v_p record;
BEGIN
  SELECT id, status INTO v_p FROM public.store_pickups WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Вземането не е намерено'; END IF;
  IF v_p.status <> 'approved' THEN
    RETURN jsonb_build_object('id', p_id, 'changed', false);
  END IF;
  UPDATE public.store_pickups SET status = 'set_aside', set_aside_by = p_user, set_aside_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'changed', true);
END $$;

-- ---------------------------------------------------------------------------
-- mark_store_pickup_picked: шофьорът взе стоката. Бройките минават от А в Офис.
-- p_lines: [{product_id, qty}] колко реално е взето (0 = нищо от този ред).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_store_pickup_picked(p_id uuid, p_user uuid, p_lines jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_p      record;
  v_wh     uuid;
  v_count  integer;
  v_line   record;
  v_lines  jsonb := '[]'::jsonb;
  v_units  integer := 0;
  v_from   text;
  v_to     text;
BEGIN
  SELECT * INTO v_p FROM public.store_pickups WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Вземането не е намерено'; END IF;
  IF v_p.status NOT IN ('approved', 'set_aside') THEN
    RAISE EXCEPTION 'Това вземане вече е отбелязано';
  END IF;
  IF jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Редовете трябва да са списък';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_lines) AS x(product_id uuid, qty integer)
             WHERE x.qty IS NULL OR x.qty < 0
                OR x.product_id NOT IN (SELECT (l->>'product_id')::uuid FROM jsonb_array_elements(v_p.lines) l)) THEN
    RAISE EXCEPTION 'Бройките са за продуктите от вземането и не са отрицателни';
  END IF;

  SELECT count(*), (array_agg(id))[1] INTO v_count, v_wh FROM public.stores WHERE is_warehouse AND is_active;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Трябва да има точно един активен склад (Офис), а има %', v_count;
  END IF;
  SELECT name INTO v_from FROM public.stores WHERE id = v_p.from_store_id;
  SELECT name INTO v_to FROM public.stores WHERE id = v_p.to_store_id;

  FOR v_line IN
    SELECT (l->>'product_id')::uuid AS product_id, (l->>'qty')::integer AS planned,
           coalesce(x.qty, (l->>'qty')::integer) AS took
    FROM jsonb_array_elements(v_p.lines) l
    LEFT JOIN jsonb_to_recordset(p_lines) AS x(product_id uuid, qty integer) ON x.product_id = (l->>'product_id')::uuid
  LOOP
    IF v_line.took > 0 THEN
      PERFORM public.transfer_stock(v_line.product_id, v_p.from_store_id, v_wh, v_line.took, p_user,
        format('Вземане №%s: от %s за %s', v_p.number, v_from, v_to));
    END IF;
    v_units := v_units + v_line.took;
    v_lines := v_lines || jsonb_build_object('product_id', v_line.product_id, 'qty', v_line.planned, 'picked_qty', v_line.took);
  END LOOP;
  IF v_units = 0 THEN
    RAISE EXCEPTION 'Нищо не е взето: ако стоката я няма, откажете вземането';
  END IF;

  UPDATE public.store_pickups
  SET status = 'picked', picked_by = p_user, picked_at = now(), lines = v_lines,
      set_aside_by = coalesce(set_aside_by, p_user), set_aside_at = coalesce(set_aside_at, now())
  WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'units', v_units);
END $$;

-- ---------------------------------------------------------------------------
-- ship_store_pickup: Офис слага взетото в пратка за обект Б. p_trip = отворен курс
-- („заедно“ с това, което вече отива към Б) или NULL = нов курс („отделно“).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ship_store_pickup(p_id uuid, p_user uuid, p_trip uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_p     record;
  v_lines jsonb;
  v_res   jsonb;
BEGIN
  SELECT * INTO v_p FROM public.store_pickups WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Вземането не е намерено'; END IF;
  IF v_p.status <> 'picked' THEN
    RAISE EXCEPTION 'Първо шофьорът трябва да вземе стоката';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', l->>'product_id', 'qty', (l->>'picked_qty')::integer))
  INTO v_lines
  FROM jsonb_array_elements(v_p.lines) l WHERE coalesce((l->>'picked_qty')::integer, 0) > 0;

  v_res := public.add_office_stock(p_trip, v_p.to_store_id, p_user, v_lines);

  UPDATE public.store_pickups
  SET status = 'shipped', shipped_by = p_user, shipped_at = now(), shipment_id = (v_res->>'shipment_id')::uuid
  WHERE id = p_id;
  RETURN v_res || jsonb_build_object('pickup_id', p_id);
END $$;

-- ---------------------------------------------------------------------------
-- cancel_store_pickup: само преди взимането (нищо не е мръднало).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_store_pickup(p_id uuid, p_user uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE v_p record;
BEGIN
  SELECT id, status INTO v_p FROM public.store_pickups WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Вземането не е намерено'; END IF;
  IF v_p.status NOT IN ('approved', 'set_aside') THEN
    RAISE EXCEPTION 'Стоката вече е взета: не се отказва оттук';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Напишете причина (поне 3 знака)';
  END IF;
  UPDATE public.store_pickups
  SET status = 'cancelled', cancelled_by = p_user, cancelled_at = now(), cancel_reason = left(btrim(p_reason), 500)
  WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id);
END $$;

REVOKE ALL ON FUNCTION public.create_store_pickup(uuid, uuid, uuid, jsonb, uuid, date, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_store_pickup(uuid, uuid, uuid, jsonb, uuid, date, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.set_store_pickup_plan(uuid, uuid, uuid, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_store_pickup_plan(uuid, uuid, uuid, date, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.mark_store_pickup_set_aside(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_store_pickup_set_aside(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.mark_store_pickup_picked(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_store_pickup_picked(uuid, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.ship_store_pickup(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ship_store_pickup(uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.cancel_store_pickup(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_store_pickup(uuid, uuid, text) TO service_role;
