-- Tests for migration 20261221_partial_storno: сторно of part of a sale row.
--
-- Run against STAGING only. Self-contained: every scenario makes its own
-- synthetic product (and fiscal device) and rolls back, so nothing is left
-- behind. Every row should read passed = true (8 rows).

create or replace function pg_temp.partial_storno_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_p uuid; v_s uuid; v_u uuid; v_g uuid; v_sale uuid; v_part uuid; v_part2 uuid; v_dev uuid; v_orig uuid;
  v_a int; v_b int; v_q int; v_n int; v_m int; v_t text; v_j jsonb; v_j2 jsonb; v_err text; v_err2 text; v_err3 text;
  v_num numeric; v_num2 numeric; v_num3 numeric;
begin
  select id into v_u from public.users order by created_at limit 1;
  select id into v_s from public.stores where not coalesce(is_transit, false) order by name limit 1;

  -- P1 1 of 3 back: row keeps 2, a voided row of 1 split from it, stock and counter +1 at the sale cost.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 4, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at) values (v_p, v_s, 5, 1.5, '2026-01-01');
    v_g := gen_random_uuid();
    v_j := public.record_sale(v_g, v_s, v_u, 'card', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 3)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    v_part := gen_random_uuid();
    v_j := public.void_sale_units(v_sale, 1, v_u, v_part);
    select quantity into v_a from public.sales where id = v_sale and voided = false;
    select count(*) into v_n from public.sales
      where id = v_part and quantity = 1 and voided and split_from = v_sale and sale_group_id = v_g
        and payment_method = 'card' and sale_price = 4 and store_id = v_s and sold_by = v_u and voided_by = v_u;
    v_b := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*), max(unit_cost) into v_m, v_num from public.stock_movements where sale_id = v_part and type = 'void' and quantity = 1;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P1 1 of 3 back: row 2, voided row 1, stock +1 at sale cost';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 2 and v_n = 1 and v_b = 3 and v_q = 3 and v_m = 1 and v_num = 1.5 and (v_j->>'left')::int = 2;
      detail := format('row=%s part=%s stock=%s qoh=%s void_mv=%s cost=%s result=%s', v_a, v_n, v_b, v_q, v_m, v_num, v_j);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P2 the same request twice (double click, lost answer): done once.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 4, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    v_j := public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 3)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    v_part := gen_random_uuid();
    perform public.void_sale_units(v_sale, 1, v_u, v_part);
    v_j2 := public.void_sale_units(v_sale, 1, v_u, v_part);
    select quantity into v_a from public.sales where id = v_sale;
    v_b := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    begin
      perform public.void_sale_units(v_sale, 2, v_u, v_part);   -- same id, other data
    exception when others then v_err := sqlstate; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P2 same request twice: one split, stock once; reused id with other data refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 2 and v_b = 3 and v_q = 3 and (v_j2->>'duplicate')::boolean and v_err = '23505';
      detail := format('row=%s stock=%s qoh=%s second=%s reuse=%s', v_a, v_b, v_q, v_j2, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P3 refused: the whole row (that is void_sale), 0, more than sold, a voided row; nothing changes.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 4, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    v_j := public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    begin perform public.void_sale_units(v_sale, 2, v_u, gen_random_uuid()); exception when others then v_err := sqlstate; end;
    begin perform public.void_sale_units(v_sale, 0, v_u, gen_random_uuid()); exception when others then v_err2 := sqlstate; end;
    perform public.void_sale(v_sale, v_u);
    begin perform public.void_sale_units(v_sale, 1, v_u, gen_random_uuid()); exception when others then v_err3 := sqlstate; end;
    select count(*) into v_n from public.sales where split_from = v_sale;
    v_b := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P3 whole row / 0 / voided row refused, nothing split';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_err2 = '22023' and v_err3 = '55000' and v_n = 0 and v_b = 5;
      detail := format('all=%s zero=%s voided=%s splits=%s stock=%s', v_err, v_err2, v_err3, v_n, v_b);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P4 1, then 2, then the rest (void_sale) of 5: all back, no ledger drift.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 4, 6) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 6, 1) returning id into v_orig;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_s, v_orig, 'restock', 6, 1, v_u);
    v_j := public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 5)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    perform public.void_sale_units(v_sale, 1, v_u, gen_random_uuid());
    perform public.void_sale_units(v_sale, 2, v_u, gen_random_uuid());
    perform public.void_sale(v_sale, v_u);
    select count(*), sum(quantity) into v_n, v_a from public.sales where (id = v_sale or split_from = v_sale) and voided;
    v_b := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*) into v_m from public.stock_ledger_drift() d where d.product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P4 1 + 2 + rest of 5: all back, no ledger drift';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 3 and v_a = 5 and v_b = 6 and v_q = 6 and v_m = 0;
      detail := format('voided_rows=%s units=%s stock=%s qoh=%s drift_rows=%s', v_n, v_a, v_b, v_q, v_m);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P5 turnover and profit count only the units kept.
  begin
    insert into public.products (name, status, price, quantity_on_hand, cost_price) values ('TEST partial storno', 'inactive', 10, 4, 3) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 4, 3);
    -- In a store and on a day of its own, so other sales do not count.
    v_j := public.record_sale(gen_random_uuid(), v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 4)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    update public.sales set sale_date = '2001-01-01' where id = v_sale;
    perform public.void_sale_units(v_sale, 3, v_u, gen_random_uuid());
    select revenue, units into v_num, v_a from public.sales_turnover_by_day('2001-01-01', '2001-01-01') t where t.store_id = v_s;
    select revenue, cost into v_num2, v_num3 from public.sales_profit_by_day('2001-01-01', '2001-01-01') t where t.store_id = v_s;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P5 turnover and profit: only the unit kept';
    if sqlerrm = 'ROLLBACK' then
      passed := v_num = 10 and v_a = 1 and v_num2 = 10 and v_num3 = 3;
      detail := format('turnover=%s units=%s profit_revenue=%s cost=%s', v_num, v_a, v_num2, v_num3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P6 with a касов бон: the сторно receipt (N units, original УНП) recorded on the returned row.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 2.5, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    insert into public.fiscal_devices (store_id, printer_id, serial_number, is_active)
      values (v_s, 'zz999999', 'ZZ999999', false) returning id into v_dev;
    v_g := gen_random_uuid();
    v_j := public.record_sale(v_g, v_s, v_u, 'card', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 3)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    v_orig := gen_random_uuid();
    insert into public.fiscal_receipts (id, device_id, store_id, kind, sale_group_id, unp, payment_method, amount, request,
                                        receipt_number, receipt_datetime, fiscal_memory_serial, printed_at, created_by)
      values (v_orig, v_dev, v_s, 'sale', v_g, 'ZZ999999-0001-0000001', 'card', 7.5, '{}', '0000001', '2026-12-11T10:00:00', '99999999', now(), v_u);
    v_part := gen_random_uuid();
    v_part2 := gen_random_uuid();
    perform public.void_sale_units(v_sale, 2, v_u, v_part, jsonb_build_object(
      'id', v_part2, 'device_id', v_dev, 'unp', 'ZZ999999-0001-0000001', 'payment', 'cash',
      'request', jsonb_build_object('uniqueSaleNumber', 'ZZ999999-0001-0000001'),
      'receipt_number', '0000002', 'receipt_datetime', '2026-12-11T10:05:00', 'fiscal_memory_serial', '99999999',
      'confirmed_by_hand', false, 'printed_at', now(), 'original_id', v_orig, 'reason', 'refund'));
    select count(*) into v_n from public.fiscal_receipts
      where id = v_part2 and kind = 'reversal' and sale_id = v_part and original_id = v_orig and amount = 5 and sale_group_id = v_g and payment_method = 'cash';
    select quantity into v_a from public.sales where id = v_sale;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P6 касов бон: сторно receipt for the 2 units, on the returned row';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_a = 1;
      detail := format('receipt=%s row=%s', v_n, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P7 a сторно receipt that does not fit (other УНП): nothing is split, no stock back.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST partial storno', 'inactive', 2.5, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    insert into public.fiscal_devices (store_id, printer_id, serial_number, is_active)
      values (v_s, 'zz999999', 'ZZ999999', false) returning id into v_dev;
    v_g := gen_random_uuid();
    v_j := public.record_sale(v_g, v_s, v_u, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 3)));
    v_sale := (v_j->'sale_ids'->>0)::uuid;
    v_orig := gen_random_uuid();
    insert into public.fiscal_receipts (id, device_id, store_id, kind, sale_group_id, unp, payment_method, amount, request,
                                        receipt_number, receipt_datetime, fiscal_memory_serial, printed_at, created_by)
      values (v_orig, v_dev, v_s, 'sale', v_g, 'ZZ999999-0001-0000001', 'cash', 7.5, '{}', '0000001', '2026-12-11T10:00:00', '99999999', now(), v_u);
    begin
      perform public.void_sale_units(v_sale, 1, v_u, gen_random_uuid(), jsonb_build_object(
        'id', gen_random_uuid(), 'device_id', v_dev, 'unp', 'ZZ999999-0001-0000009', 'payment', 'cash',
        'request', jsonb_build_object('uniqueSaleNumber', 'ZZ999999-0001-0000009'),
        'receipt_number', '0000002', 'printed_at', now(), 'original_id', v_orig, 'reason', 'refund'));
    exception when others then v_err := sqlstate; end;
    select quantity into v_a from public.sales where id = v_sale;
    select count(*) into v_n from public.sales where split_from = v_sale;
    v_b := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'P7 wrong сторно receipt: all or nothing';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_a = 3 and v_n = 0 and v_b = 2;
      detail := format('err=%s row=%s splits=%s stock=%s', v_err, v_a, v_n, v_b);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- P8 server only.
  test := 'P8 void_sale_units: service_role only';
  passed := not has_function_privilege('anon', 'public.void_sale_units(uuid, integer, uuid, uuid, jsonb, text)', 'execute')
        and not has_function_privilege('authenticated', 'public.void_sale_units(uuid, integer, uuid, uuid, jsonb, text)', 'execute')
        and has_function_privilege('service_role', 'public.void_sale_units(uuid, integer, uuid, uuid, jsonb, text)', 'execute')
        and not has_function_privilege('authenticated', 'public.sales_profit_by_day(date, date)', 'execute');
  detail := null;
  return next;
end $$;

select * from pg_temp.partial_storno_tests();
