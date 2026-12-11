-- Outgoing document → „Изписване към клиент“ (Владимир 11.12: „ако излиза нещо от склада
-- да изважда продуктите“). Example: a wholesale client takes 1000 бр. from Телекомплект,
-- which has 900: first 100 бр. go from Офис to Телекомплект, then all 1000 are written
-- out to the client. One button, one transaction (inbox_dispatch).
--
-- Needs 20261226_client_dispatch (PR #89) at CALL time; it can be created before it.
-- Additive only: no DROP, no DELETE.

ALTER TABLE public.inbox_documents
  ADD COLUMN IF NOT EXISTS client_dispatch_id uuid;

-- p_lines: [{product_id, qty, unit_price?}]
-- p_topup_from: where a shortfall is brought from (Офис); null = no top-up.
-- Returns {dispatch_id, number, units, topups: [{product_id, qty}]}.
CREATE OR REPLACE FUNCTION public.inbox_dispatch(
  p_user uuid, p_document uuid, p_store uuid, p_client text, p_invoice text, p_lines jsonb, p_topup_from uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_doc     record;
  v_line    record;
  v_have    integer;
  v_short   integer;
  v_topups  jsonb := '[]'::jsonb;
  v_made    jsonb;
BEGIN
  SELECT id, status, client_dispatch_id, delivery_id INTO v_doc
  FROM public.inbox_documents WHERE id = p_document FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Документът не е намерен';
  END IF;
  IF v_doc.client_dispatch_id IS NOT NULL OR v_doc.delivery_id IS NOT NULL OR v_doc.status = 'done' THEN
    RAISE EXCEPTION 'Този документ вече е обработен: стоката не се изписва втори път';
  END IF;
  IF v_doc.status <> 'read' THEN
    RAISE EXCEPTION 'Документът още не е прочетен';
  END IF;
  IF p_topup_from IS NOT NULL AND p_topup_from = p_store THEN
    p_topup_from := NULL;
  END IF;

  -- Top up the shortfall first, product by product (the same product twice counts together).
  IF p_topup_from IS NOT NULL THEN
    FOR v_line IN
      SELECT x.product_id, sum(x.qty)::integer AS qty, p.name
      FROM jsonb_to_recordset(coalesce(p_lines, '[]'::jsonb)) AS x(product_id uuid, qty integer)
      JOIN public.products p ON p.id = x.product_id
      GROUP BY x.product_id, p.name
    LOOP
      SELECT coalesce(sum(quantity_remaining), 0)::integer INTO v_have
      FROM public.stock_batches WHERE product_id = v_line.product_id AND store_id = p_store AND quantity_remaining > 0;
      v_short := v_line.qty - v_have;
      CONTINUE WHEN v_short <= 0;
      SELECT coalesce(sum(quantity_remaining), 0)::integer INTO v_have
      FROM public.stock_batches WHERE product_id = v_line.product_id AND store_id = p_topup_from AND quantity_remaining > 0;
      IF v_have < v_short THEN
        RAISE EXCEPTION 'Липсват % бр. от „%“, а в Офиса има само %', v_short, v_line.name, v_have;
      END IF;
      PERFORM public.transfer_stock(v_line.product_id, p_topup_from, p_store, v_short, p_user,
        left('Допълване за изписване към ' || coalesce(nullif(btrim(p_client), ''), 'клиент') ||
             coalesce(' по ' || nullif(btrim(p_invoice), ''), ''), 500));
      v_topups := v_topups || jsonb_build_object('product_id', v_line.product_id, 'qty', v_short);
    END LOOP;
  END IF;

  v_made := public.dispatch_to_client(p_user, p_store, p_client, p_invoice, 'От входящ документ по пощата', p_lines);

  UPDATE public.inbox_documents
  SET status = 'done', client_dispatch_id = (v_made->>'id')::uuid, done_by = p_user, done_at = now()
  WHERE id = p_document;

  RETURN jsonb_build_object('dispatch_id', v_made->>'id', 'number', (v_made->>'number')::integer,
                            'units', (v_made->>'units')::integer, 'topups', v_topups);
END;
$$;

REVOKE ALL ON FUNCTION public.inbox_dispatch(uuid, uuid, uuid, text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inbox_dispatch(uuid, uuid, uuid, text, text, jsonb, uuid) TO service_role;
