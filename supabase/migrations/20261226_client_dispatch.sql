-- Изписване към клиент (Владимир, 2026-12-11): „Изписва се към клиент да го направим, за
-- да може да се изваждат количествата“. Големите клиенти взимат поръчките си от
-- външния склад Телекомплект (понякога и от Офиса). Това не е продажба на касата: в
-- Prody се записва кой клиент, по коя фактура, кои продукти и колко бройки, и
-- бройките излизат от склада.
--
-- 1. client_dispatches (И-000001 …) и client_dispatch_lines: клиент, № на фактура,
--    бележка; редове с продукт, бройки и цена (цената не е задължителна).
-- 2. stock_movements.type 'client_dispatch' (+ client_dispatch_id): по един ред на
--    партида, извадени по FIFO; при отмяна същите бройки се връщат в същите партиди
--    с положителен ред от същия вид.
-- 3. dispatch_to_client(...) и cancel_client_dispatch(...): една транзакция всяка;
--    само от Офис или външен склад; само админ или Офис. Само за service_role.
--
-- Изписването не е продажба: не влиза в оборота на магазините, в касата и в плана.
-- Additive: nothing that exists changes behaviour. Re-runnable; removes nothing.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.client_dispatch_number_seq AS integer START 1;

CREATE TABLE IF NOT EXISTS public.client_dispatches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number        integer NOT NULL UNIQUE DEFAULT nextval('public.client_dispatch_number_seq'),
  store_id      uuid NOT NULL REFERENCES public.stores(id),
  client_name   text NOT NULL CHECK (btrim(client_name) <> '' AND char_length(client_name) <= 200),
  invoice_ref   text CHECK (invoice_ref IS NULL OR char_length(invoice_ref) <= 100),
  note          text CHECK (note IS NULL OR char_length(note) <= 1000),
  units         integer NOT NULL DEFAULT 0,
  created_by    uuid NOT NULL REFERENCES public.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid REFERENCES public.users(id),
  cancel_reason text
);
ALTER SEQUENCE public.client_dispatch_number_seq OWNED BY public.client_dispatches.number;

CREATE TABLE IF NOT EXISTS public.client_dispatch_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id uuid NOT NULL REFERENCES public.client_dispatches(id),
  product_id  uuid NOT NULL REFERENCES public.products(id),
  qty         integer NOT NULL CHECK (qty > 0),
  unit_price  numeric(10, 2) CHECK (unit_price IS NULL OR unit_price >= 0),
  UNIQUE (dispatch_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_client_dispatches_store ON public.client_dispatches(store_id, created_at);
CREATE INDEX IF NOT EXISTS idx_client_dispatch_lines_dispatch ON public.client_dispatch_lines(dispatch_id);

ALTER TABLE public.client_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_dispatch_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_dispatches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.client_dispatch_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_dispatches TO service_role;
GRANT SELECT ON public.client_dispatch_lines TO service_role;
REVOKE ALL ON SEQUENCE public.client_dispatch_number_seq FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.client_dispatches IS
  'Изписване към клиент: a big client takes goods from Офис or a външен склад (Телекомплект). Not a sale of the till.';

-- ---------------------------------------------------------------------------
-- 2. The movement type 'client_dispatch'
-- ---------------------------------------------------------------------------
ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS client_dispatch_id uuid REFERENCES public.client_dispatches(id);
CREATE INDEX IF NOT EXISTS idx_movements_client_dispatch ON public.stock_movements(client_dispatch_id)
  WHERE client_dispatch_id IS NOT NULL;

-- Several migrations rewrite this check: keep every type it allows now and add ours.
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
    UNION SELECT unnest(ARRAY['restock', 'sell', 'transfer_in', 'transfer_out', 'void', 'correction', 'delivery_cancel', 'reversal', 'client_dispatch'])
  ) x;

  ALTER TABLE public.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_type_check;
  EXECUTE format(
    'ALTER TABLE public.stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type = ANY (%L::text[]))',
    v_types
  );
END $$;

-- ---------------------------------------------------------------------------
-- 3. dispatch_to_client
-- ---------------------------------------------------------------------------
-- p_lines: [{product_id, qty, unit_price?}]; the same product twice counts together.
CREATE OR REPLACE FUNCTION public.dispatch_to_client(
  p_user uuid, p_store uuid, p_client text, p_invoice text, p_note text, p_lines jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user     record;
  v_store    record;
  v_lines    jsonb := coalesce(p_lines, '[]'::jsonb);
  v_line     record;
  v_batch    record;
  v_have     integer;
  v_rem      integer;
  v_take     integer;
  v_id       uuid;
  v_number   integer;
  v_units    integer := 0;
  v_client   text := nullif(btrim(coalesce(p_client, '')), '');
BEGIN
  SELECT id, role, roles, is_active INTO v_user FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_user.is_active IS FALSE THEN
    RAISE EXCEPTION 'Непознат или спрян потребител';
  END IF;
  IF v_user.role <> 'admin' AND NOT (coalesce(v_user.roles, '{}') && ARRAY['office']::text[]) THEN
    RAISE EXCEPTION 'Изписване към клиент правят администратор или Офис';
  END IF;

  SELECT id, name, is_active, coalesce(is_warehouse, false) AS warehouse, is_external_storage AS external
  INTO v_store FROM public.stores WHERE id = p_store;
  IF NOT FOUND OR NOT v_store.is_active THEN
    RAISE EXCEPTION 'Обектът не е намерен';
  END IF;
  IF NOT (v_store.warehouse OR v_store.external) THEN
    RAISE EXCEPTION 'Изписване към клиент става от Офиса или от външен склад, не от %', v_store.name;
  END IF;
  IF v_client IS NULL THEN
    RAISE EXCEPTION 'Напишете клиента';
  END IF;
  IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'Добавете поне един продукт';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS x(product_id uuid, qty integer, unit_price numeric)
             WHERE x.product_id IS NULL OR x.qty IS NULL OR x.qty <= 0 OR x.unit_price < 0) THEN
    RAISE EXCEPTION 'Всеки ред трябва да има продукт и бройки над 0';
  END IF;

  INSERT INTO public.client_dispatches (store_id, client_name, invoice_ref, note, created_by)
  VALUES (p_store, left(v_client, 200), left(nullif(btrim(coalesce(p_invoice, '')), ''), 100),
          left(nullif(btrim(coalesce(p_note, '')), ''), 1000), p_user)
  RETURNING id, number INTO v_id, v_number;

  FOR v_line IN
    SELECT x.product_id, sum(x.qty)::integer AS qty, max(x.unit_price) AS unit_price, p.name
    FROM jsonb_to_recordset(v_lines) AS x(product_id uuid, qty integer, unit_price numeric)
    JOIN public.products p ON p.id = x.product_id
    GROUP BY x.product_id, p.name
    ORDER BY x.product_id
  LOOP
    SELECT coalesce(sum(quantity_remaining), 0)::integer INTO v_have
    FROM public.stock_batches
    WHERE product_id = v_line.product_id AND store_id = p_store AND quantity_remaining > 0;
    IF v_have < v_line.qty THEN
      RAISE EXCEPTION 'В % има % бр. от „%“, а се изписват %', v_store.name, v_have, v_line.name, v_line.qty;
    END IF;

    INSERT INTO public.client_dispatch_lines (dispatch_id, product_id, qty, unit_price)
    VALUES (v_id, v_line.product_id, v_line.qty, v_line.unit_price);

    v_rem := v_line.qty;
    FOR v_batch IN
      SELECT id, quantity_remaining, unit_cost
      FROM public.stock_batches
      WHERE product_id = v_line.product_id AND store_id = p_store AND quantity_remaining > 0
      ORDER BY created_at, id
      FOR UPDATE
    LOOP
      EXIT WHEN v_rem = 0;
      v_take := LEAST(v_rem, v_batch.quantity_remaining);
      UPDATE public.stock_batches SET quantity_remaining = quantity_remaining - v_take WHERE id = v_batch.id;
      INSERT INTO public.stock_movements
        (product_id, store_id, batch_id, type, quantity, unit_cost, unit_price, notes, created_by, client_dispatch_id)
      VALUES
        (v_line.product_id, p_store, v_batch.id, 'client_dispatch', -v_take, v_batch.unit_cost, v_line.unit_price,
         'Изписване И-' || lpad(v_number::text, 6, '0') || ' към ' || left(v_client, 200), p_user, v_id);
      v_rem := v_rem - v_take;
    END LOOP;
    IF v_rem > 0 THEN
      RAISE EXCEPTION 'В % няма достатъчно от „%“', v_store.name, v_line.name;
    END IF;

    UPDATE public.products SET quantity_on_hand = quantity_on_hand - v_line.qty WHERE id = v_line.product_id;
    v_units := v_units + v_line.qty;
  END LOOP;

  UPDATE public.client_dispatches SET units = v_units WHERE id = v_id;
  RETURN jsonb_build_object('id', v_id, 'number', v_number, 'units', v_units);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. cancel_client_dispatch: the same units back into the same batches.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_client_dispatch(p_dispatch uuid, p_user uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_user   record;
  v_d      record;
  v_m      record;
  v_units  integer := 0;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT id, role, roles, is_active INTO v_user FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_user.is_active IS FALSE THEN
    RAISE EXCEPTION 'Непознат или спрян потребител';
  END IF;
  IF v_user.role <> 'admin' AND NOT (coalesce(v_user.roles, '{}') && ARRAY['office']::text[]) THEN
    RAISE EXCEPTION 'Изписване към клиент отменят администратор или Офис';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'Напишете защо се отменя';
  END IF;

  SELECT id, number, store_id, client_name, cancelled_at INTO v_d
  FROM public.client_dispatches WHERE id = p_dispatch FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Изписването не е намерено';
  END IF;
  IF v_d.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Изписване И-% вече е отменено', lpad(v_d.number::text, 6, '0');
  END IF;

  FOR v_m IN
    SELECT m.product_id, m.batch_id, -m.quantity AS qty, m.unit_cost, m.unit_price
    FROM public.stock_movements m
    WHERE m.client_dispatch_id = p_dispatch AND m.type = 'client_dispatch' AND m.quantity < 0
    ORDER BY m.product_id, m.batch_id
  LOOP
    UPDATE public.stock_batches SET quantity_remaining = quantity_remaining + v_m.qty WHERE id = v_m.batch_id;
    UPDATE public.products SET quantity_on_hand = quantity_on_hand + v_m.qty WHERE id = v_m.product_id;
    INSERT INTO public.stock_movements
      (product_id, store_id, batch_id, type, quantity, unit_cost, unit_price, notes, created_by, client_dispatch_id)
    VALUES
      (v_m.product_id, v_d.store_id, v_m.batch_id, 'client_dispatch', v_m.qty, v_m.unit_cost, v_m.unit_price,
       'Отменено изписване И-' || lpad(v_d.number::text, 6, '0') || ': ' || left(v_reason, 200), p_user, p_dispatch);
    v_units := v_units + v_m.qty;
  END LOOP;

  UPDATE public.client_dispatches
  SET cancelled_at = now(), cancelled_by = p_user, cancel_reason = left(v_reason, 500)
  WHERE id = p_dispatch;
  RETURN jsonb_build_object('id', p_dispatch, 'number', v_d.number, 'units', v_units);
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_to_client(uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_to_client(uuid, uuid, text, text, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.cancel_client_dispatch(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_client_dispatch(uuid, uuid, text) TO service_role;
