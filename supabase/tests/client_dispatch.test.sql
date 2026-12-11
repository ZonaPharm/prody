-- Tests for migration 20261226_client_dispatch (изписване към клиент).
--
-- Run against STAGING only, after 20261225_external_storage and this migration.
-- Self-contained: a synthetic store '__TEST външен склад__' and product
-- 'TEST client dispatch'; every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Every row should read passed = true.

create or replace function pg_temp.cdx_stock(p_product uuid, p_store uuid)
returns int language sql as $$
  select coalesce(sum(quantity_remaining), 0)::int from public.stock_batches where product_id = p_product and store_id = p_store $$;

create or replace function pg_temp.cdx_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_seller uuid; v_shop uuid; v_ext uuid; v_p uuid; v_p2 uuid;
  v_r jsonb; v_r2 jsonb; v_n int; v_n2 int; v_err text; v_err2 text; v_err3 text; v_ok boolean;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_seller from public.users where role <> 'admin' and is_active is not false order by created_at limit 1;
  select id into v_shop from public.stores where is_active and not coalesce(is_warehouse, false)
    and not is_external_storage order by name limit 1;

  test := 'D0 fixtures';
  passed := v_admin is not null and v_seller is not null and v_shop is not null;
  detail := '';
  return next;

  -- D1 a dispatch takes the units FIFO over two batches; the counter follows; numbers and lines.
  begin
    insert into public.stores (name, is_active, is_external_storage) values ('__TEST външен склад__', true, true) returning id into v_ext;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST client dispatch', 'inactive', 1, 15) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
      values (v_p, v_ext, 10, 1, now() - interval '2 days'), (v_p, v_ext, 5, 2, now() - interval '1 day');
    v_r := public.dispatch_to_client(v_admin, v_ext, '  Аптека Здраве ', 'Ф-123', null,
      jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 8, 'unit_price', 3.5),
                        jsonb_build_object('product_id', v_p, 'qty', 4)));
    v_n := pg_temp.cdx_stock(v_p, v_ext);
    v_ok := (select quantity_on_hand from public.products where id = v_p) = 3
        and (select count(*) from public.stock_movements where client_dispatch_id = (v_r->>'id')::uuid and type = 'client_dispatch') = 2
        and (select sum(quantity) from public.stock_movements where client_dispatch_id = (v_r->>'id')::uuid) = -12
        and (select client_name from public.client_dispatches where id = (v_r->>'id')::uuid) = 'Аптека Здраве'
        and (select qty from public.client_dispatch_lines where dispatch_id = (v_r->>'id')::uuid) = 12;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'D1 dispatch: 12 of 15 out, FIFO, counter, one line per product';
    if sqlerrm = 'ROLLBACK' then
      passed := (v_r->>'units')::int = 12 and v_n = 3 and v_ok;
      detail := format('r=%s left=%s ok=%s', v_r, v_n, v_ok);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- D2 refused: more than there is, a store that sells, no client, a seller.
  begin
    insert into public.stores (name, is_active, is_external_storage) values ('__TEST външен склад__', true, true) returning id into v_ext;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST client dispatch', 'inactive', 1, 2) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_ext, 2, 1);
    begin perform public.dispatch_to_client(v_admin, v_ext, 'К', null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 3)));
      v_err := 'no error'; exception when others then v_err := sqlerrm; end;
    begin perform public.dispatch_to_client(v_admin, v_shop, 'К', null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
      v_err2 := 'no error'; exception when others then v_err2 := sqlerrm; end;
    begin perform public.dispatch_to_client(v_admin, v_ext, '  ', null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
      v_err3 := 'no error'; exception when others then v_err3 := sqlerrm; end;
    update public.users set roles = array['seller'] where id = v_seller;
    begin perform public.dispatch_to_client(v_seller, v_ext, 'К', null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
      detail := 'no error'; exception when others then detail := sqlerrm; end;
    v_n := pg_temp.cdx_stock(v_p, v_ext);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'D2 refused: too many, a store, no client, a seller; nothing moved';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = 'В __TEST външен склад__ има 2 бр. от „TEST client dispatch“, а се изписват 3'
                and v_err2 like 'Изписване към клиент става от Офиса или от външен склад, не от %'
                and v_err3 = 'Напишете клиента'
                and detail = 'Изписване към клиент правят администратор или Офис'
                and v_n = 2;
      detail := format('%s | %s | %s | %s | left=%s', v_err, v_err2, v_err3, detail, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- D3 an Офис person dispatches; cancel puts the units back into the same batches, once.
  begin
    insert into public.stores (name, is_active, is_external_storage) values ('__TEST външен склад__', true, true) returning id into v_ext;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST client dispatch', 'inactive', 1, 6) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_ext, 6, 1);
    update public.users set roles = array['office'] where id = v_seller;
    v_r := public.dispatch_to_client(v_seller, v_ext, 'Клиент', null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 6)));
    v_n := pg_temp.cdx_stock(v_p, v_ext);
    begin perform public.cancel_client_dispatch((v_r->>'id')::uuid, v_admin, ''); v_err := 'no error';
    exception when others then v_err := sqlerrm; end;
    v_r2 := public.cancel_client_dispatch((v_r->>'id')::uuid, v_admin, 'грешен клиент');
    v_n2 := pg_temp.cdx_stock(v_p, v_ext);
    begin perform public.cancel_client_dispatch((v_r->>'id')::uuid, v_admin, 'пак'); v_err2 := 'no error';
    exception when others then v_err2 := sqlerrm; end;
    v_ok := (select quantity_on_hand from public.products where id = v_p) = 6
        and (select sum(quantity) from public.stock_movements where client_dispatch_id = (v_r->>'id')::uuid) = 0
        and (select cancelled_at is not null from public.client_dispatches where id = (v_r->>'id')::uuid);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'D3 Офис dispatches; cancel needs a reason, puts all back, only once';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 0 and v_n2 = 6 and v_ok and (v_r2->>'units')::int = 6
                and v_err = 'Напишете защо се отменя' and v_err2 like 'Изписване И-% вече е отменено';
      detail := format('after=%s back=%s ok=%s | %s | %s', v_n, v_n2, v_ok, v_err, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'D4 grants: service_role only; tables closed to the browser';
  passed := has_function_privilege('service_role', 'public.dispatch_to_client(uuid, uuid, text, text, text, jsonb)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.dispatch_to_client(uuid, uuid, text, text, text, jsonb)', 'EXECUTE')
            and not has_function_privilege('anon', 'public.cancel_client_dispatch(uuid, uuid, text)', 'EXECUTE')
            and not has_table_privilege('authenticated', 'public.client_dispatches', 'SELECT')
            and not has_table_privilege('anon', 'public.client_dispatch_lines', 'SELECT');
  detail := '';
  return next;
end $$;

select * from pg_temp.cdx_tests();
