-- A till sale without a касов апарат, recorded in ONE transaction and ONCE.
--
-- Before: POST /api/sales/group inserted the sales rows, then took the stock one
-- product at a time with sell_from_batches. A failure in between left a sale whose
-- stock never moved (одит 9.11, С-1). And the sale id was made on the server, so a
-- lost answer plus a second tap on „В брой“ recorded the same sale twice (С-2).
--
-- Now the till makes the sale id (sale_group_id) and keeps it until the sale is
-- confirmed. record_sale():
--   * notes the id in sale_groups first (the same table the fiscal till uses); if
--     it is already there, the sale was recorded: it hands back what is there and
--     writes nothing;
--   * takes the price from the catalogue, never from the browser;
--   * writes every sales row and takes its stock (sell_from_batches); if any
--     product is short, nothing at all is written and the seller sees which one.
--
-- Sales from the fiscal till keep using record_till_sale(): their receipt is
-- printed already, so they are not refused for stock.
--
-- Additive: a new function only. The app before this change does not call it.
-- Server only (service_role); the API checks who may sell where.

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

    SELECT name, price INTO v_name, v_price FROM public.products WHERE id = v_product;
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
