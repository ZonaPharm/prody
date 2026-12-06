-- Tests for migration 20261218_record_sale: a till sale (no касов апарат) is
-- written in one transaction and once per sale id.
--
-- Run against STAGING only. Self-contained: every scenario makes its own
-- synthetic product and rolls back, so nothing is left behind. Every row should
-- read passed = true (9 rows).

create or replace function pg_temp.record_sale_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_p uuid; v_p2 uuid; v_s uuid; v_s2 uuid; v_u uuid; v_u2 uuid; v_g uuid;
  v_a int; v_b int; v_q int; v_n int; v_m int; v_t text; v_j jsonb; v_j2 jsonb; v_err text; v_msg text;
begin
  select id into v_u from public.users order by created_at limit 1;
  select id into v_u2 from public.users where id <> v_u order by created_at limit 1;
  select id into v_s from public.stores where not coalesce(is_transit, false) order by name limit 1;
  select id into v_s2 from public.stores where id <> v_s and not coalesce(is_transit, false) order by name limit 1;

  -- S1 a normal sale: rows, catalogue price, stock (FIFO), movements, counter, sale id noted.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2.50, 5) returning id into v_p;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale 2', 'inactive', 1.00, 3) returning id into v_p2;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at) values
      (v_p, v_s, 2, 1, '2026-01-01'), (v_p, v_s, 3, 1.5, '2026-01-02'), (v_p2, v_s, 3, 0.5, '2026-01-01');
    v_g := gen_random_uuid();
    v_j := public.record_sale(v_g, v_s, v_u, 'card', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 3, 'unit_price', 0.01),
      jsonb_build_object('product_id', v_p2, 'quantity', 1)));
    select count(*), string_agg(sale_price::text, ',' order by sale_price) into v_n, v_t from public.sales where sale_group_id = v_g;
    select string_agg(quantity_remaining::text, ',' order by created_at) into v_msg from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*) into v_m from public.stock_movements m join public.sales s on s.id = m.sale_id where s.sale_group_id = v_g and m.type = 'sell';
    select count(*) into v_a from public.sale_groups where id = v_g and payment_method = 'card' and store_id = v_s;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S1 sale: rows, catalogue price, FIFO stock, movements, counter';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 2 and v_t = '1.00,2.50' and v_msg = '0,2' and v_q = 2 and v_m = 3 and v_a = 1
                and (v_j->>'duplicate')::boolean = false and jsonb_array_length(v_j->'sale_ids') = 2;
      detail := format('rows=%s prices=%s batches=%s qoh=%s movements=%s group=%s result=%s', v_n, v_t, v_msg, v_q, v_m, v_a, v_j);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- S2 the same sale sent again (lost answer, second tap): written once.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    v_g := gen_random_uuid();
    v_j := public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    v_j2 := public.record_sale(v_g, v_s, v_u, 'card', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    select count(*) into v_n from public.sales where sale_group_id = v_g;
    v_a := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S2 same sale id twice: one sale, stock taken once';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_a = 3 and v_q = 3 and (v_j2->>'duplicate')::boolean
                and v_j2->>'payment_method' = 'cash' and v_j2->'sale_ids' = v_j->'sale_ids';
      detail := format('rows=%s stock=%s qoh=%s second=%s', v_n, v_a, v_q, v_j2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- S3 the second product is short: the whole sale is refused, nothing is kept.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 5) returning id into v_p;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST short', 'inactive', 1, 1) returning id into v_p2;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1), (v_p2, v_s, 1, 1);
    v_g := gen_random_uuid();
    begin
      perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(
        jsonb_build_object('product_id', v_p, 'quantity', 2),
        jsonb_build_object('product_id', v_p2, 'quantity', 3)));
    exception when others then v_err := sqlstate; v_msg := sqlerrm; end;
    select count(*) into v_n from public.sales where sale_group_id = v_g;
    select count(*) into v_m from public.sale_groups where id = v_g;
    v_a := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*) into v_b from public.stock_movements where product_id in (v_p, v_p2);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S3 one product short: nothing written, seller told which';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_msg like '%TEST short%1 бр.%' and v_n = 0 and v_m = 0
                and v_a = 5 and v_q = 5 and v_b = 0;
      detail := format('err=%s msg=%s rows=%s group=%s stock=%s qoh=%s movements=%s', v_err, v_msg, v_n, v_m, v_a, v_q, v_b);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_msg := null;

  -- S4 after a refused sale the same id still works (the cart was fixed, tapped again).
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 1) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 1, 1);
    v_g := gen_random_uuid();
    begin
      perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    exception when others then v_err := sqlstate; end;
    v_j := public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    select count(*) into v_n from public.sales where sale_group_id = v_g;
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S4 refused, then fixed: the same id records the sale';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_n = 1 and v_a = 0 and not (v_j->>'duplicate')::boolean;
      detail := format('first=%s rows=%s stock=%s', v_err, v_n, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null;

  -- S5 a product with no price is refused; nothing written.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST no price', 'inactive', null, 2) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 2, 1);
    v_g := gen_random_uuid();
    begin
      perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    exception when others then v_err := sqlstate; v_msg := sqlerrm; end;
    select count(*) into v_n from public.sales where product_id = v_p;
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S5 no price: refused, nothing written';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_msg like '%няма цена%' and v_n = 0 and v_a = 2;
      detail := format('err=%s msg=%s rows=%s stock=%s', v_err, v_msg, v_n, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_msg := null;

  -- S6 a sale id already used by another seller or store is refused.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 4) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 2, 1), (v_p, v_s2, 2, 1);
    v_g := gen_random_uuid();
    perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    begin
      perform public.record_sale(v_g, v_s2, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    exception when others then v_err := sqlstate; end;
    begin
      perform public.record_sale(v_g, v_s, v_u2, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    exception when others then v_t := sqlstate; end;
    v_a := public.store_stock_qty(v_p, v_s2);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S6 sale id of another store or seller: refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '23505' and (v_t = '23505' or v_u2 is null) and v_a = 2;
      detail := format('other_store=%s other_seller=%s stock_other_store=%s', v_err, v_t, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_t := null;

  -- S7 bad input: empty cart, zero quantity, unknown payment.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 2) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 2, 1);
    begin perform public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', '[]'::jsonb);
    exception when others then v_err := sqlstate; end;
    begin perform public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 0)));
    exception when others then v_t := sqlstate; end;
    begin perform public.record_sale(gen_random_uuid(), v_s, v_u, 'voucher', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    exception when others then v_msg := sqlstate; end;
    select count(*) into v_n from public.sales where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S7 empty cart, zero quantity, bad payment: refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_t = '22023' and v_msg = '22023' and v_n = 0;
      detail := format('empty=%s zero=%s payment=%s rows=%s', v_err, v_t, v_msg, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_t := null; v_msg := null;

  -- S8 the nightly ledger check sees no difference after sales, a repeat and a refusal.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST record_sale', 'inactive', 2, 6) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 6, 1);
    insert into public.stock_movements (product_id, store_id, type, quantity, unit_cost, created_by)
      values (v_p, v_s, 'restock', 6, 1, v_u);
    v_g := gen_random_uuid();
    perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    perform public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    begin
      perform public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 9)));
    exception when others then null; end;
    perform public.record_sale(gen_random_uuid(), v_s, v_u, 'card', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    select count(*) into v_n from public.stock_ledger_drift() where product_id = v_p;
    v_a := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S8 sale, repeat, refusal: no ledger drift, counter in step';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 0 and v_a = 3 and v_q = 3;
      detail := format('drift_rows=%s stock=%s qoh=%s', v_n, v_a, v_q);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- S9 only the server can call it.
  begin
    select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    and not has_function_privilege('anon', p.oid, 'EXECUTE')
                    and has_function_privilege('service_role', p.oid, 'EXECUTE'))::text
      into v_t
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'record_sale';
    test := 'S9 record_sale: server only';
    passed := v_t = 'true';
    detail := 'server_only=' || coalesce(v_t, 'missing');
    return next;
  end;
end $$;

select * from pg_temp.record_sale_tests();
