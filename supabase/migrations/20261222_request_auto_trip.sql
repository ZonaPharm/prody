-- Заявка от магазин → курс без ръчна стъпка (Владимир, 2026-12-08): „след като
-- администратор провери заявката директно да се генерира курс ако всичко е налично
-- или не се промени бройката на заявеното“.
--
-- 1. stock_requests.approved_qty: the number the admin approved (NULL = as requested).
--    stock_requests.shipment_id: the shipment (П-…) the request travels in.
-- 2. approve_requests(ids, user, qty, mode): one store's requests in one transaction.
--    mode 'auto' („Одобри“): the requests are accepted; when every product is free in
--      Офис in full AND the admin changed no number, the products go straight into a
--      shipment for the store (add_office_stock) — into the store's shipment that is
--      still being packed on an open trip, else a new trip. Otherwise nothing is
--      shipped and the answer says why ('changed' / 'short').
--    mode 'trip' („Добави в курс“): the admin's own explicit step for accepted (or
--      pending) requests with the approved numbers; refuses what Офис cannot give.
--    A number 0 rejects that request.
-- 3. A trigger keeps the requests in step with their shipment: sent → „На път“ with
--    the shipped number, received by the store → „Потвърдена“ / „Частична“ with the
--    received number (again after a receipt correction), cancelled or removed from the
--    trip → back to „Приета“ without a shipment, ready for a new trip.
--
-- Additive: code before this change reads none of it. No data changes.

ALTER TABLE public.stock_requests
  ADD COLUMN IF NOT EXISTS approved_qty integer,
  ADD COLUMN IF NOT EXISTS shipment_id uuid REFERENCES public.shipments(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_requests_approved_qty_check') THEN
    ALTER TABLE public.stock_requests
      ADD CONSTRAINT stock_requests_approved_qty_check CHECK (approved_qty IS NULL OR approved_qty >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS stock_requests_shipment_idx
  ON public.stock_requests (shipment_id) WHERE shipment_id IS NOT NULL;

COMMENT ON COLUMN public.stock_requests.approved_qty IS
  'What the admin approved (NULL = the requested number).';
COMMENT ON COLUMN public.stock_requests.shipment_id IS
  'The shipment (П-…) this request travels in; set by approve_requests, cleared when the shipment is cancelled.';

-- ---------------------------------------------------------------------------
-- approve_requests
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.approve_requests(p_ids uuid[], p_user uuid, p_qty jsonb, p_mode text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_mode     text := coalesce(p_mode, 'auto');
  v_qty      jsonb := coalesce(p_qty, '{}'::jsonb);
  v_ids      uuid[];
  v_found    integer;
  v_stores   integer;
  v_store    uuid;
  v_changed  boolean;
  v_lines    jsonb;
  v_short    jsonb;
  v_first    record;
  v_trip     uuid;
  v_res      jsonb;
  v_made     boolean := false;
  v_reason   text;
  v_error    text;
  v_r        record;
  v_note     text;
  v_accepted integer := 0;
  v_rejected integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат потребител';
  END IF;
  IF v_mode NOT IN ('auto', 'trip') THEN
    RAISE EXCEPTION 'Непознат начин: %', v_mode;
  END IF;
  v_ids := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_ids, '{}'::uuid[])) AS x WHERE x IS NOT NULL);
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Изберете заявка';
  END IF;
  IF jsonb_typeof(v_qty) <> 'object' THEN
    RAISE EXCEPTION 'Бройките трябва да са по заявка';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(v_qty) e
             WHERE jsonb_typeof(e.value) <> 'number' OR (e.value)::text !~ '^[0-9]+$'
                OR (e.value)::text::numeric > 100000) THEN
    RAISE EXCEPTION 'Бройката трябва да е цяло число от 0 до 100000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_qty) AS k(key) WHERE k.key NOT IN (SELECT x::text FROM unnest(v_ids) AS x)) THEN
    RAISE EXCEPTION 'Бройка за заявка, която не е избрана';
  END IF;

  -- The requests, locked, in one order (two admins on the same batch queue here).
  PERFORM 1 FROM public.stock_requests WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;

  SELECT count(*), count(DISTINCT store_id), (array_agg(store_id))[1]
    INTO v_found, v_stores, v_store
  FROM public.stock_requests WHERE id = ANY (v_ids);
  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Заявката не е намерена';
  END IF;
  IF v_stores <> 1 THEN
    RAISE EXCEPTION 'Заявките трябва да са за един обект';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_requests WHERE id = ANY (v_ids) AND shipment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Заявката вече е в курс';
  END IF;
  IF v_mode = 'auto' AND EXISTS (SELECT 1 FROM public.stock_requests WHERE id = ANY (v_ids) AND status <> 'pending') THEN
    RAISE EXCEPTION 'Може да одобрите само чакащи заявки';
  END IF;
  IF v_mode = 'trip' AND EXISTS (SELECT 1 FROM public.stock_requests WHERE id = ANY (v_ids) AND status NOT IN ('pending', 'accepted')) THEN
    RAISE EXCEPTION 'В курс се добавят само чакащи или приети заявки';
  END IF;

  -- The number for each request: the admin's now, else the one approved before, else
  -- the requested one. "Changed" = any of them differs from what the store asked for.
  SELECT bool_or(w.want <> w.requested_qty)
    INTO v_changed
  FROM (SELECT q.requested_qty,
               coalesce((v_qty ->> q.id::text)::integer, q.approved_qty, q.requested_qty) AS want
        FROM public.stock_requests q WHERE q.id = ANY (v_ids)) w;

  -- One line per product (the same product asked twice goes as one line).
  SELECT coalesce(jsonb_agg(jsonb_build_object('product_id', t.product_id, 'qty', t.qty) ORDER BY t.product_id), '[]'::jsonb)
    INTO v_lines
  FROM (SELECT q.product_id,
               sum(coalesce((v_qty ->> q.id::text)::integer, q.approved_qty, q.requested_qty))::integer AS qty
        FROM public.stock_requests q WHERE q.id = ANY (v_ids)
        GROUP BY q.product_id) t
  WHERE t.qty > 0;

  -- What Офис cannot give in full now.
  SELECT coalesce(jsonb_agg(jsonb_build_object('product_id', l.product_id, 'name', p.name,
                                               'want', l.qty, 'free', coalesce(f.free, 0)) ORDER BY p.name), '[]'::jsonb)
    INTO v_short
  FROM jsonb_to_recordset(v_lines) AS l(product_id uuid, qty integer)
  JOIN public.products p ON p.id = l.product_id
  LEFT JOIN public.office_free_stock(
    ARRAY(SELECT y.product_id FROM jsonb_to_recordset(v_lines) AS y(product_id uuid, qty integer))) f
    ON f.product_id = l.product_id
  WHERE l.qty > coalesce(f.free, 0);

  IF jsonb_array_length(v_lines) = 0 THEN
    v_reason := 'nothing';
  ELSIF v_mode = 'auto' AND v_changed THEN
    v_reason := 'changed';
  ELSIF jsonb_array_length(v_short) > 0 THEN
    IF v_mode = 'trip' THEN
      SELECT * INTO v_first FROM jsonb_to_recordset(v_short) AS s(name text, want integer, free integer) LIMIT 1;
      RAISE EXCEPTION 'Няма толкова „%“ в Офис: искате % бр., свободни % бр.', v_first.name, v_first.want, v_first.free;
    END IF;
    v_reason := 'short';
  END IF;

  IF v_reason IS NULL THEN
    -- The store's shipment still being packed on an open trip, else a new trip.
    SELECT t.id INTO v_trip
    FROM public.trips t JOIN public.shipments s ON s.trip_id = t.id
    WHERE t.status = 'open' AND s.store_id = v_store AND s.status = 'packing'
    ORDER BY t.created_at DESC, t.id
    LIMIT 1;

    IF v_mode = 'trip' THEN
      v_res := public.add_office_stock(v_trip, v_store, p_user, v_lines);
      v_made := true;
    ELSE
      -- Approving never fails because of the trip: if Офис changed in the meantime the
      -- requests are still approved and the answer says why no trip was made.
      BEGIN
        v_res := public.add_office_stock(v_trip, v_store, p_user, v_lines);
        v_made := true;
      EXCEPTION WHEN others THEN
        v_reason := 'error';
        v_error := SQLERRM;
      END;
    END IF;
  END IF;

  FOR v_r IN
    SELECT q.id, q.status, q.requested_qty,
           coalesce((v_qty ->> q.id::text)::integer, q.approved_qty, q.requested_qty) AS want
    FROM public.stock_requests q WHERE q.id = ANY (v_ids) ORDER BY q.created_at, q.id
  LOOP
    IF v_r.want = 0 THEN
      UPDATE public.stock_requests
      SET status = 'rejected', approved_qty = 0, updated_at = now()
      WHERE id = v_r.id;
      INSERT INTO public.request_events (request_id, status, user_id, notes, meta)
      VALUES (v_r.id, 'rejected', p_user, format('Отказана: одобрени 0 от %s бр.', v_r.requested_qty),
              jsonb_build_object('approved_qty', 0));
      v_rejected := v_rejected + 1;
      CONTINUE;
    END IF;

    UPDATE public.stock_requests
    SET status = 'accepted',
        accepted_at = coalesce(accepted_at, now()),
        approved_qty = v_r.want,
        shipment_id = CASE WHEN v_made THEN (v_res ->> 'shipment_id')::uuid ELSE NULL END,
        updated_at = now()
    WHERE id = v_r.id;

    v_note := CASE WHEN v_r.status = 'pending' THEN 'Одобрена' ELSE 'Добавена в курс' END
      || format(': %s бр.', v_r.want)
      || CASE WHEN v_r.want <> v_r.requested_qty THEN format(' (заявени %s)', v_r.requested_qty) ELSE '' END
      || CASE WHEN v_made THEN format('. Курс К-%s, пратка П-%s',
                                      lpad((v_res ->> 'trip_number'), 6, '0'), lpad((v_res ->> 'shipment_number'), 6, '0'))
              ELSE '' END;
    INSERT INTO public.request_events (request_id, status, user_id, notes, meta)
    VALUES (v_r.id, 'accepted', p_user, v_note,
            jsonb_build_object('approved_qty', v_r.want, 'trip_id', v_res ->> 'trip_id',
                               'shipment_id', v_res ->> 'shipment_id', 'auto', v_mode = 'auto'));
    v_accepted := v_accepted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'store_id', v_store,
    'accepted', v_accepted,
    'rejected', v_rejected,
    'changed', coalesce(v_changed, false),
    'trip_made', v_made,
    'reason', v_reason,
    'error', v_error,
    'short', v_short,
    'trip_id', v_res ->> 'trip_id',
    'trip_number', (v_res ->> 'trip_number')::integer,
    'new_trip', coalesce((v_res ->> 'new_trip')::boolean, false),
    'shipment_id', v_res ->> 'shipment_id',
    'shipment_number', (v_res ->> 'shipment_number')::integer,
    'reopened', coalesce((v_res ->> 'reopened')::boolean, false),
    'units', coalesce((v_res ->> 'units')::integer, 0));
END;
$$;

REVOKE ALL ON FUNCTION public.approve_requests(uuid[], uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_requests(uuid[], uuid, jsonb, text) TO service_role;

-- ---------------------------------------------------------------------------
-- The requests follow their shipment.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._requests_follow_shipment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_no text := lpad(NEW.number::text, 6, '0');
BEGIN
  IF NEW.status = 'sent' AND OLD.status IS DISTINCT FROM 'sent' THEN
    -- Shipped = the approved number, as far as the product's line covers it (requests
    -- of one product share the line, oldest first).
    WITH r AS (
      SELECT q.id, q.product_id, coalesce(q.approved_qty, q.requested_qty) AS want,
             coalesce(sum(coalesce(q.approved_qty, q.requested_qty)) OVER (
               PARTITION BY q.product_id ORDER BY q.created_at, q.id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
      FROM public.stock_requests q
      WHERE q.shipment_id = NEW.id AND q.status = 'accepted'
    ), l AS (
      SELECT product_id, sum(qty)::integer AS qty
      FROM public.shipment_lines WHERE shipment_id = NEW.id GROUP BY product_id
    ), u AS (
      UPDATE public.stock_requests q
      SET status = 'in_transit',
          in_transit_at = coalesce(NEW.sent_at, now()),
          shipped_qty = greatest(0, least(r.want, coalesce(l.qty, 0) - r.before)),
          updated_at = now()
      FROM r LEFT JOIN l ON l.product_id = r.product_id
      WHERE q.id = r.id
      RETURNING q.id, q.shipped_qty
    )
    INSERT INTO public.request_events (request_id, status, user_id, notes, meta)
    SELECT u.id, 'in_transit', NEW.sent_by, format('Тръгна с пратка П-%s: %s бр.', v_no, u.shipped_qty),
           jsonb_build_object('shipment_id', NEW.id, 'shipped_qty', u.shipped_qty)
    FROM u;

  ELSIF NEW.status IN ('received', 'received_with_issues') THEN
    -- Received = what the store counted on the product's line, shared oldest first.
    -- Runs again after a receipt correction (the status is written again), and only
    -- touches requests whose numbers change.
    WITH r AS (
      SELECT q.id, q.product_id,
             coalesce(q.shipped_qty, q.approved_qty, q.requested_qty) AS shipped,
             coalesce(sum(coalesce(q.shipped_qty, q.approved_qty, q.requested_qty)) OVER (
               PARTITION BY q.product_id ORDER BY q.created_at, q.id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
      FROM public.stock_requests q
      WHERE q.shipment_id = NEW.id AND q.status IN ('accepted', 'in_transit', 'confirmed', 'partial')
    ), l AS (
      SELECT product_id, sum(coalesce(received_qty, qty))::integer AS got
      FROM public.shipment_lines WHERE shipment_id = NEW.id GROUP BY product_id
    ), n AS (
      SELECT r.id, r.shipped,
             greatest(0, least(r.shipped, coalesce(l.got, 0) - r.before))::integer AS got
      FROM r LEFT JOIN l ON l.product_id = r.product_id
    ), u AS (
      UPDATE public.stock_requests q
      SET status = CASE WHEN n.got >= n.shipped THEN 'confirmed' ELSE 'partial' END,
          shipped_qty = coalesce(q.shipped_qty, n.shipped),
          in_transit_at = coalesce(q.in_transit_at, NEW.sent_at),
          received_qty = n.got,
          confirmed_at = coalesce(NEW.received_at, now()),
          confirmed_by = NEW.received_by,
          updated_at = now()
      FROM n
      WHERE q.id = n.id
        AND (q.status, q.received_qty) IS DISTINCT FROM
            (CASE WHEN n.got >= n.shipped THEN 'confirmed' ELSE 'partial' END, n.got)
      RETURNING q.id, q.status, q.received_qty, q.shipped_qty
    )
    INSERT INTO public.request_events (request_id, status, user_id, notes, meta)
    SELECT u.id, u.status, NEW.received_by,
           CASE WHEN u.status = 'confirmed'
                THEN format('Магазинът прие пратка П-%s: %s бр.', v_no, u.received_qty)
                ELSE format('Магазинът прие пратка П-%s: %s от %s бр.', v_no, u.received_qty, u.shipped_qty) END,
           jsonb_build_object('shipment_id', NEW.id, 'received_qty', u.received_qty)
    FROM u;

  ELSIF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    WITH u AS (
      UPDATE public.stock_requests q
      SET shipment_id = NULL, updated_at = now()
      WHERE q.shipment_id = NEW.id AND q.status = 'accepted'
      RETURNING q.id
    )
    INSERT INTO public.request_events (request_id, status, user_id, notes, meta)
    SELECT u.id, 'accepted', NULL, format('Пратка П-%s е отказана: заявката чака нов курс', v_no),
           jsonb_build_object('shipment_id', NEW.id)
    FROM u;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._requests_follow_shipment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS shipments_requests_follow ON public.shipments;
CREATE TRIGGER shipments_requests_follow
  AFTER UPDATE OF status ON public.shipments
  FOR EACH ROW EXECUTE FUNCTION public._requests_follow_shipment();
