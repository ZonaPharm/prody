-- Смяна на цена: избор какво става с етикетите, одобрение от CEO, известие до
-- обектите и бройките със стара цена (Владимир, 2026-12-11).
--
-- When a product's price changes, the units already on the shelves keep stickers with
-- the old price, and stores cannot print (only Офис prints). So a price change of a
-- product with units somewhere is a choice (mode) the admin makes, and the CEO approves:
--   'labels'  Офис prints new labels for every location's units and sends them; the
--             stores stick them („Сменени“). The till sells at the new price at once.
--   'sellout' The units in each store at the change sell at the OLD price (till and
--             receipt) until that many are sold there; new stock carries the new
--             price. Офис relabels its own units (it can print).
--   'now'     The new price at once, without new labels: the units with an old
--             sticker are followed until they are sold.
--   NULL      Not chosen yet: a price written outside the form (AI assistant, import);
--             an admin chooses afterwards on „Смени на цени“.
--
-- 1. price_changes: one row per change. status: 'waiting' (proposed, products.price not
--    changed yet: the CEO approves or rejects), 'applied' (in effect), 'rejected',
--    'cancelled' (a newer proposal for the product replaced it). A newer applied change
--    closes the older applied one ('merged'); a direct write back to the price before,
--    with nothing printed yet, closes it with no new one ('reverted').
-- 2. price_change_stores: the locations with units when the change took effect, with
--    how many, and the relabel steps: printed (Офис), sent (with a shipment or
--    separately), done („Сменени“).
-- 3. price_change_acks: „Разбрах“ per person and location (every seller himself).
-- 4. products_price_changed (trigger): fills 1 and 2 whatever changed the price.
-- 5. propose / approve / reject / set mode: the server's way to change a price.
-- 6. price_old_units(row), store_prices(store), store_price(product, store),
--    old_price_units(): the units still carrying the old price, the price the till
--    charges in a store (the old one while 'sellout' units are left), the CEO list.
-- 7. record_sale: the till's sale takes store_price() instead of products.price
--    (the same as before for every product without a 'sellout' change).
--
-- Additive except 7 (one line of record_sale). Server only: RLS on, no policies; the
-- trigger function is SECURITY DEFINER because the catalogue form may still write a
-- price with the signed-in session (a product without units anywhere).

-- 1-3 -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.price_changes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id    uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  old_price     numeric(10,2),
  new_price     numeric(10,2),
  -- products.label_kind at the change: 'none' = no sticker, the notice only.
  label_kind    text,
  mode          text CONSTRAINT price_changes_mode_check CHECK (mode IS NULL OR mode IN ('labels', 'sellout', 'now')),
  status        text NOT NULL DEFAULT 'applied'
                CONSTRAINT price_changes_status_check CHECK (status IN ('waiting', 'applied', 'rejected', 'cancelled')),
  changed_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  changed_at    timestamptz NOT NULL DEFAULT now(),
  approved_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at   timestamptz,
  rejected_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  rejected_at   timestamptz,
  note          text CONSTRAINT price_changes_note_check CHECK (note IS NULL OR length(note) <= 500),
  mode_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  mode_at       timestamptz,
  closed_at     timestamptz,
  closed_reason text CONSTRAINT price_changes_closed_reason_check CHECK (closed_reason IS NULL OR closed_reason IN ('merged', 'reverted')),
  merged_into   uuid REFERENCES public.price_changes(id) ON DELETE SET NULL,
  -- A product without our sticker („Готов“) may still have a price stuck on it by hand;
  -- Prody does not know that per unit, so the admin answers once at the change:
  -- true = a price is stuck on the units (counted as 'price'), false = no price on
  -- them, NULL = asked by the product's own label kind.
  sticker_said  boolean
);

CREATE INDEX IF NOT EXISTS price_changes_product_idx ON public.price_changes (product_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS price_changes_open_idx ON public.price_changes (changed_at DESC) WHERE closed_at IS NULL;
-- At most one proposal waiting per product.
CREATE UNIQUE INDEX IF NOT EXISTS price_changes_one_waiting ON public.price_changes (product_id) WHERE status = 'waiting';

ALTER TABLE public.price_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.price_changes TO service_role;

COMMENT ON TABLE public.price_changes IS
  'Price changes: mode (labels / sellout / now / NULL to choose), status (waiting for the CEO / applied / rejected / cancelled). Server only.';

CREATE TABLE IF NOT EXISTS public.price_change_stores (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id        uuid NOT NULL REFERENCES public.price_changes(id) ON DELETE CASCADE,
  store_id         uuid NOT NULL REFERENCES public.stores(id),
  -- Units of the product in the location when the change took effect.
  units            integer NOT NULL CONSTRAINT price_change_stores_units_check CHECK (units > 0),
  warehouse        boolean NOT NULL DEFAULT false,
  printed_at       timestamptz,
  printed_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  sent_at          timestamptz,
  sent_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  sent_how         text CONSTRAINT price_change_stores_sent_how_check CHECK (sent_how IS NULL OR sent_how IN ('shipment', 'separate')),
  sent_shipment_id uuid REFERENCES public.shipments(id) ON DELETE SET NULL,
  done_at          timestamptz,
  done_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT price_change_stores_uq UNIQUE (change_id, store_id)
);

CREATE INDEX IF NOT EXISTS price_change_stores_store_idx ON public.price_change_stores (store_id) WHERE done_at IS NULL;

ALTER TABLE public.price_change_stores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_change_stores FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.price_change_stores TO service_role;

COMMENT ON TABLE public.price_change_stores IS
  'Locations holding the product when a price change took effect: units and the relabel steps. Server only.';

CREATE TABLE IF NOT EXISTS public.price_change_acks (
  store_row_id uuid NOT NULL REFERENCES public.price_change_stores(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  acked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_row_id, user_id)
);

ALTER TABLE public.price_change_acks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_change_acks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.price_change_acks TO service_role;

COMMENT ON TABLE public.price_change_acks IS '„Разбрах“ on a price change, per person and location. Server only.';

-- 3b --------------------------------------------------------------------------
-- Units of a product carrying a price sticker now, per active location (not the
-- transit store). Офис's units of open deliveries still waiting in „Етикетиране“
-- (received − labelled) have no sticker yet: they get the price of the day they are
-- labelled, so they are left out. Store units came labelled from Офис.
CREATE OR REPLACE FUNCTION public.price_change_units(p_product uuid)
RETURNS TABLE (store_id uuid, units integer, warehouse boolean)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  WITH unlabelled AS (
    SELECT coalesce(sum(GREATEST(i.received_qty - i.labelled_qty, 0)), 0)::integer AS qty
    FROM public.delivery_items i
    JOIN public.deliveries d ON d.id = i.delivery_id
    WHERE i.product_id = p_product AND d.status IN ('expected', 'in_progress')
  ),
  held AS (
    SELECT sb.store_id, coalesce(st.is_warehouse, false) AS warehouse, sum(sb.quantity_remaining)::integer AS qty
    FROM public.stock_batches sb
    JOIN public.stores st ON st.id = sb.store_id
    WHERE sb.product_id = p_product AND sb.quantity_remaining > 0 AND st.is_active AND NOT coalesce(st.is_transit, false)
    GROUP BY sb.store_id, st.is_warehouse
  )
  SELECT h.store_id,
         (CASE WHEN h.warehouse THEN GREATEST(h.qty - u.qty, 0) ELSE h.qty END)::integer,
         h.warehouse
  FROM held h CROSS JOIN unlabelled u
  WHERE (CASE WHEN h.warehouse THEN h.qty - u.qty ELSE h.qty END) > 0;
$$;

REVOKE ALL ON FUNCTION public.price_change_units(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.price_change_units(uuid) TO service_role;

-- 4 ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.products_price_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user      uuid;
  v_change    uuid := nullif(current_setting('prody.price_change', true), '')::uuid;
  v_prev_id   uuid;
  v_prev_old  numeric;
  v_prev_mode text;
  v_touched   boolean := false;
BEGIN
  -- Who: the server's actor (propose / approve), else the signed-in session.
  v_user := coalesce(nullif(current_setting('prody.actor', true), '')::uuid, auth.uid());
  IF v_user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_user) THEN
    v_user := NULL;
  END IF;

  -- The change in effect so far for this product.
  SELECT pc.id, pc.old_price, pc.mode INTO v_prev_id, v_prev_old, v_prev_mode
  FROM public.price_changes pc
  WHERE pc.product_id = NEW.id AND pc.status = 'applied' AND pc.closed_at IS NULL
    AND pc.id IS DISTINCT FROM v_change
  ORDER BY pc.approved_at DESC NULLS LAST, pc.changed_at DESC LIMIT 1
  FOR UPDATE;
  IF v_prev_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.price_change_stores s
      WHERE s.change_id = v_prev_id AND (s.printed_at IS NOT NULL OR s.sent_at IS NOT NULL OR s.done_at IS NOT NULL)
    ) INTO v_touched;
  END IF;

  IF v_change IS NULL THEN
    -- A price written straight to the product (not through propose/approve). Back to
    -- the price before the last change, nothing printed and no old-price selling: undo.
    IF v_prev_id IS NOT NULL AND NOT v_touched AND v_prev_mode IS DISTINCT FROM 'sellout'
       AND v_prev_old IS NOT DISTINCT FROM NEW.price THEN
      UPDATE public.price_changes SET closed_at = now(), closed_reason = 'reverted' WHERE id = v_prev_id;
      RETURN NEW;
    END IF;
    INSERT INTO public.price_changes (product_id, old_price, new_price, label_kind, status, changed_by, approved_by, approved_at)
    VALUES (NEW.id, OLD.price, NEW.price, NEW.label_kind, 'applied', v_user, v_user, now())
    RETURNING id INTO v_change;
  ELSE
    UPDATE public.price_changes
    SET status = 'applied', approved_by = coalesce(approved_by, v_user), approved_at = now(),
        old_price = OLD.price,
        label_kind = CASE WHEN NEW.label_kind = 'none' AND sticker_said THEN 'price' ELSE NEW.label_kind END
    WHERE id = v_change;
  END IF;

  IF v_prev_id IS NOT NULL THEN
    UPDATE public.price_changes SET closed_at = now(), closed_reason = 'merged', merged_into = v_change WHERE id = v_prev_id;
  END IF;

  -- Every active location with units now (not the transit store; Офис without its
  -- units still waiting for a label).
  INSERT INTO public.price_change_stores (change_id, store_id, units, warehouse)
  SELECT v_change, u.store_id, u.units, u.warehouse
  FROM public.price_change_units(NEW.id) u
  ON CONFLICT (change_id, store_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.products_price_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS products_price_changed ON public.products;
CREATE TRIGGER products_price_changed
  AFTER UPDATE OF price ON public.products
  FOR EACH ROW
  WHEN (OLD.price IS DISTINCT FROM NEW.price)
  EXECUTE FUNCTION public.products_price_changed();

COMMENT ON FUNCTION public.products_price_changed() IS
  'Writes price_changes + price_change_stores on every products.price change (propose/approve set prody.price_change).';

-- 5 ---------------------------------------------------------------------------
-- Puts a waiting change into effect: writes products.price with the change and the
-- person set for this transaction only; the trigger does the rest.
CREATE OR REPLACE FUNCTION public.apply_price_change(p_change uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_product uuid;
  v_price   numeric;
  v_status  text;
BEGIN
  SELECT product_id, new_price, status INTO v_product, v_price, v_status
  FROM public.price_changes WHERE id = p_change FOR UPDATE;
  IF v_status IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'Предложението вече не чака' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.price_changes SET approved_by = p_user WHERE id = p_change;
  PERFORM set_config('prody.price_change', p_change::text, true);
  PERFORM set_config('prody.actor', coalesce(p_user::text, ''), true);
  UPDATE public.products SET price = v_price WHERE id = v_product;
  PERFORM set_config('prody.price_change', '', true);
  PERFORM set_config('prody.actor', '', true);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_price_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_price_change(uuid, uuid) TO service_role;

-- A new price for a product with the admin's choice. p_apply: in effect now (the CEO
-- changes it, or no approval is needed for this mode); else it waits for the CEO.
-- A proposal still waiting for the same product is replaced ('cancelled').
CREATE OR REPLACE FUNCTION public.propose_price_change(
  p_user    uuid,
  p_product uuid,
  p_price   numeric,
  p_mode    text,
  p_apply   boolean,
  p_note    text DEFAULT NULL,
  p_sticker boolean DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_price numeric;
  v_kind  text;
  v_id    uuid;
BEGIN
  IF p_price IS NULL OR p_price <= 0 OR p_price >= 100000000 THEN
    RAISE EXCEPTION 'Невалидна цена' USING ERRCODE = '22023';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('labels', 'sellout', 'now') THEN
    RAISE EXCEPTION 'Изберете какво става с етикетите' USING ERRCODE = '22023';
  END IF;
  SELECT price, label_kind INTO v_price, v_kind FROM public.products WHERE id = p_product FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Продуктът не съществува' USING ERRCODE = '22023';
  END IF;
  IF v_price IS NOT DISTINCT FROM round(p_price, 2) THEN
    RAISE EXCEPTION 'Цената е същата' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'none' AND p_sticker IS NULL THEN
    RAISE EXCEPTION 'Кажете дали на бройките има залепена цена' USING ERRCODE = '22023';
  END IF;

  UPDATE public.price_changes SET status = 'cancelled', closed_at = now()
  WHERE product_id = p_product AND status = 'waiting';

  INSERT INTO public.price_changes (product_id, old_price, new_price, label_kind, sticker_said, mode, status, changed_by, note, mode_by, mode_at)
  VALUES (p_product, v_price, round(p_price, 2),
          CASE WHEN v_kind = 'none' AND p_sticker THEN 'price' ELSE v_kind END,
          CASE WHEN v_kind = 'none' THEN p_sticker END,
          p_mode, 'waiting', p_user, nullif(btrim(p_note), ''), p_user, now())
  RETURNING id INTO v_id;

  IF p_apply THEN
    PERFORM public.apply_price_change(v_id, p_user);
  END IF;
  RETURN jsonb_build_object('id', v_id, 'status', CASE WHEN p_apply THEN 'applied' ELSE 'waiting' END);
END;
$$;

REVOKE ALL ON FUNCTION public.propose_price_change(uuid, uuid, numeric, text, boolean, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.propose_price_change(uuid, uuid, numeric, text, boolean, text, boolean) TO service_role;

-- The CEO approves: only while the product still has the price the proposal started from.
CREATE OR REPLACE FUNCTION public.approve_price_change(p_change uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_product uuid;
  v_old     numeric;
  v_status  text;
  v_now     numeric;
BEGIN
  SELECT product_id, old_price, status INTO v_product, v_old, v_status
  FROM public.price_changes WHERE id = p_change FOR UPDATE;
  IF v_status IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'Предложението вече не чака' USING ERRCODE = 'P0001';
  END IF;
  SELECT price INTO v_now FROM public.products WHERE id = v_product FOR UPDATE;
  IF v_now IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'Цената е сменена междувременно. Нека админът предложи отново.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public.apply_price_change(p_change, p_user);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_price_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_price_change(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reject_price_change(p_change uuid, p_user uuid, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  UPDATE public.price_changes
  SET status = 'rejected', rejected_by = p_user, rejected_at = now(), closed_at = now(),
      note = coalesce(nullif(btrim(p_note), ''), note)
  WHERE id = p_change AND status = 'waiting';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Предложението вече не чака' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_price_change(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_price_change(uuid, uuid, text) TO service_role;

-- The choice for a change in effect without one (a price written outside the form),
-- or a change of mind before Офис printed anything.
CREATE OR REPLACE FUNCTION public.set_price_change_mode(p_change uuid, p_user uuid, p_mode text)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_status text;
  v_closed timestamptz;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('labels', 'sellout', 'now') THEN
    RAISE EXCEPTION 'Изберете какво става с етикетите' USING ERRCODE = '22023';
  END IF;
  SELECT status, closed_at INTO v_status, v_closed FROM public.price_changes WHERE id = p_change FOR UPDATE;
  IF v_status IS NULL OR v_closed IS NOT NULL OR v_status NOT IN ('applied', 'waiting') THEN
    RAISE EXCEPTION 'Цената е сменена отново. Опреснете страницата.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.price_change_stores
             WHERE change_id = p_change AND (printed_at IS NOT NULL OR sent_at IS NOT NULL OR done_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Офисът вече е отпечатал етикетите за тази смяна' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.price_changes SET mode = p_mode, mode_by = p_user, mode_at = now() WHERE id = p_change;
END;
$$;

REVOKE ALL ON FUNCTION public.set_price_change_mode(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_price_change_mode(uuid, uuid, text) TO service_role;

-- 6 ---------------------------------------------------------------------------
-- Units of a location row still carrying the old price: the units at the change,
-- less what the location sold since (сторно gives them back), never more than it
-- holds now; none once the labels were swapped or the change is over.
CREATE OR REPLACE FUNCTION public.price_old_units(p_row uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT CASE WHEN s.done_at IS NOT NULL OR c.closed_at IS NOT NULL OR c.status <> 'applied' THEN 0
    ELSE greatest(0, least(
      s.units - coalesce((
        SELECT sum(sa.quantity) FROM public.sales sa
        WHERE sa.product_id = c.product_id AND sa.store_id = s.store_id
          AND NOT coalesce(sa.voided, false) AND sa.created_at >= c.approved_at), 0),
      coalesce((
        SELECT sum(sb.quantity_remaining) FROM public.stock_batches sb
        WHERE sb.product_id = c.product_id AND sb.store_id = s.store_id), 0)))::integer
  END
  FROM public.price_change_stores s
  JOIN public.price_changes c ON c.id = s.change_id
  WHERE s.id = p_row
$$;

REVOKE ALL ON FUNCTION public.price_old_units(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.price_old_units(uuid) TO service_role;

-- The old prices a store's till still charges: 'sellout' changes in effect with old
-- units left there. Empty for almost every store and product.
CREATE OR REPLACE FUNCTION public.store_prices(p_store uuid)
RETURNS TABLE (product_id uuid, price numeric, units_left integer, change_id uuid)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT DISTINCT ON (x.product_id) x.product_id, x.old_price, x.units_left, x.id
  FROM (
    SELECT c.product_id, c.old_price, c.id, c.approved_at, public.price_old_units(s.id) AS units_left
    FROM public.price_changes c
    JOIN public.price_change_stores s ON s.change_id = c.id AND s.store_id = p_store AND NOT s.warehouse
    WHERE c.mode = 'sellout' AND c.status = 'applied' AND c.closed_at IS NULL AND c.old_price IS NOT NULL
  ) x
  WHERE x.units_left > 0
  ORDER BY x.product_id, x.approved_at DESC
$$;

REVOKE ALL ON FUNCTION public.store_prices(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_prices(uuid) TO service_role;

-- The price the till charges for a product in a store.
CREATE OR REPLACE FUNCTION public.store_price(p_product uuid, p_store uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT coalesce(
    (SELECT sp.price FROM public.store_prices(p_store) sp WHERE sp.product_id = p_product),
    (SELECT p.price FROM public.products p WHERE p.id = p_product))
$$;

REVOKE ALL ON FUNCTION public.store_price(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_price(uuid, uuid) TO service_role;

-- Every location with units still carrying the old price, for the CEO. wrong = the
-- sticker says another price than the till charges ('labels' until swapped, 'now',
-- not chosen yet, Офис in 'sellout'); not wrong = 'sellout' units sold at the old price.
CREATE OR REPLACE FUNCTION public.old_price_units()
RETURNS TABLE (
  change_id uuid, row_id uuid, product_id uuid, store_id uuid, warehouse boolean,
  mode text, old_price numeric, new_price numeric, approved_at timestamptz,
  units integer, units_left integer, wrong boolean
)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT * FROM (
    SELECT c.id, s.id, c.product_id, s.store_id, s.warehouse, c.mode, c.old_price, c.new_price, c.approved_at,
           s.units, public.price_old_units(s.id) AS units_left,
           NOT (c.mode IS NOT DISTINCT FROM 'sellout' AND NOT s.warehouse)
    FROM public.price_changes c
    JOIN public.price_change_stores s ON s.change_id = c.id
    WHERE c.status = 'applied' AND c.closed_at IS NULL AND s.done_at IS NULL
      AND coalesce(c.label_kind, 'full') <> 'none'
  ) x
  WHERE x.units_left > 0
$$;

REVOKE ALL ON FUNCTION public.old_price_units() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.old_price_units() TO service_role;

-- 7 ---------------------------------------------------------------------------
-- record_sale (20261218) with one change: the price is store_price(), the old one
-- while the store still has 'sellout' units of it, else the catalogue's as before.
CREATE OR REPLACE FUNCTION public.record_sale(
  p_group   uuid,
  p_store   uuid,
  p_user    uuid,
  p_payment text,
  p_items   jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item    jsonb;
  v_product uuid;
  v_qty     integer;
  v_name    text;
  v_price   numeric;
  v_have    integer;
  v_id      uuid;
  v_ids     uuid[] := '{}';
  v_old     record;
BEGIN
  IF p_group IS NULL OR p_store IS NULL OR p_user IS NULL THEN
    RAISE EXCEPTION 'record_sale: sale id, store and user are required' USING ERRCODE = '22023';
  END IF;
  IF p_payment IS NULL OR p_payment NOT IN ('cash', 'card') THEN
    RAISE EXCEPTION 'Невалиден начин на плащане' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Поне един продукт е задължителен' USING ERRCODE = '22023';
  END IF;

  -- The sale id goes in first. A second request with the same id waits here until
  -- the first one commits (then it is a repeat) or rolls back (then it goes ahead).
  INSERT INTO public.sale_groups (id, store_id, sold_by, payment_method, sold_at, from_offline_queue)
  VALUES (p_group, p_store, p_user, p_payment, now(), false)
  ON CONFLICT (id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT store_id, sold_by, payment_method INTO v_old FROM public.sale_groups WHERE id = p_group;
    IF v_old.store_id IS DISTINCT FROM p_store OR v_old.sold_by IS DISTINCT FROM p_user THEN
      RAISE EXCEPTION 'Този номер на продажба вече е използван за друга продажба' USING ERRCODE = '23505';
    END IF;
    SELECT coalesce(array_agg(id ORDER BY created_at, id), '{}') INTO v_ids
    FROM public.sales WHERE sale_group_id = p_group;
    RETURN jsonb_build_object(
      'duplicate', true,
      'payment_method', v_old.payment_method,
      'sale_ids', to_jsonb(v_ids));
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_product := nullif(v_item->>'product_id', '')::uuid;
    v_qty := (v_item->>'quantity')::integer;
    IF v_product IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Невалидно количество' USING ERRCODE = '22023';
    END IF;

    -- The store's price: the old one while 'sellout' units are left there.
    SELECT name, public.store_price(id, p_store) INTO v_name, v_price FROM public.products WHERE id = v_product;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Продуктът не съществува' USING ERRCODE = '22023';
    END IF;
    IF v_price IS NULL THEN
      RAISE EXCEPTION 'Продуктът "%" няма цена', v_name USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.sales
      (product_id, store_id, sold_by, quantity, sale_price, sale_date, sale_group_id, payment_method)
    VALUES
      (v_product, p_store, p_user, v_qty, v_price, (now() AT TIME ZONE 'Europe/Sofia')::date, p_group, p_payment)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;

    BEGIN
      PERFORM public.sell_from_batches(v_product, p_store, v_qty, v_price, v_id, p_user);
    EXCEPTION WHEN raise_exception THEN
      -- Not enough in this store: the whole sale is refused, nothing is kept.
      SELECT coalesce(sum(quantity_remaining), 0)::integer INTO v_have
      FROM public.stock_batches
      WHERE product_id = v_product AND store_id = p_store AND quantity_remaining > 0;
      RAISE EXCEPTION 'Недостатъчна наличност за "%": % бр. в този обект', v_name, v_have
        USING ERRCODE = '22023';
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'duplicate', false,
    'payment_method', p_payment,
    'sale_ids', to_jsonb(v_ids));
END $$;

REVOKE ALL ON FUNCTION public.record_sale(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_sale(uuid, uuid, uuid, text, jsonb) TO service_role;
