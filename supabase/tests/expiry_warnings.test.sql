-- Tests for migration 20270103_expiry_warnings: expiring stock, „Видях“, write-off
-- of expired units.
--
-- Run against STAGING only. Self-contained: every scenario makes its own synthetic
-- product (and delivery) and rolls back, so nothing is left behind.
-- Every row should read passed = true (8 rows).

create or replace function pg_temp.expiry_warnings_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_p uuid; v_s uuid; v_s2 uuid; v_u uuid; v_d uuid; v_i1 uuid; v_i2 uuid; v_j jsonb;
  v_today date := (now() at time zone 'Europe/Sofia')::date;
  v_a int; v_b int; v_q int; v_n int; v_m int; v_num numeric; v_t text; v_err text; v_err2 text; v_err3 text; v_b_bool boolean;
begin
  select id into v_u from public.users order by created_at limit 1;
  select id into v_s from public.stores where not coalesce(is_transit, false) order by name limit 1;
  select id into v_s2 from public.stores where not coalesce(is_transit, false) and id <> v_s order by name limit 1;

  -- E1 delivery lines: within 60 days and past are listed per store, date and lot with
  -- their cost; a date after 60 days, an empty batch and another store are not.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST expiry', 'inactive', 4, 9) returning id into v_p;
    insert into public.deliveries (status, created_by) values ('completed', v_u) returning id into v_d;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, lot_number, expiry_date)
      values (v_d, v_p, 3, 2, 'A1', v_today + 20) returning id into v_i1;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, expiry_date)
      values (v_d, v_p, 4, 2, v_today + 200) returning id into v_i2;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id) values
      (v_p, v_s, 2, 2, v_i1), (v_p, v_s, 1, 3, v_i1), (v_p, v_s, 4, 2, v_i2), (v_p, v_s, 0, 2, v_i1), (v_p, v_s2, 2, 2, v_i1);
    select count(*), sum(quantity), sum(cost), max(lot_number) into v_n, v_q, v_num, v_t
      from public.expiring_stock(60, v_s) where product_id = v_p;
    select count(*) into v_m from public.expiring_stock(60, null) where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E1 delivery lines: within 60 days per store/date/lot with cost';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_q = 3 and v_num = 7 and v_t = 'A1' and v_m = 2;
      detail := format('rows=%s qty=%s cost=%s lot=%s all_stores=%s', v_n, v_q, v_num, v_t, v_m);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E2 stock without a delivery line takes the product's „наличност без доставка“ date;
  -- an already past date is listed too.
  begin
    insert into public.products (name, status, price, quantity_on_hand, legacy_expiry_date, legacy_lot_number)
      values ('TEST expiry', 'inactive', 4, 5, v_today - 3, 'OLD') returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    select count(*), sum(quantity), max(expiry_date)::text, max(lot_number) into v_n, v_q, v_t, v_err
      from public.expiring_stock(0, v_s) where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E2 stock without delivery uses the product date; past dates listed';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_q = 5 and v_t = (v_today - 3)::text and v_err = 'OLD';
      detail := format('rows=%s qty=%s date=%s lot=%s', v_n, v_q, v_t, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E3 write-off takes from the batches with that date (not the oldest), writes one
  -- correction movement, a stock_corrections row (expired) and an expiry_checks row,
  -- and lowers the counter; the ledger stays equal to the batches.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST expiry', 'inactive', 4, 7) returning id into v_p;
    insert into public.deliveries (status, created_by) values ('completed', v_u) returning id into v_d;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, expiry_date)
      values (v_d, v_p, 4, 2, v_today + 300) returning id into v_i1;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, expiry_date)
      values (v_d, v_p, 3, 2.5, v_today - 1) returning id into v_i2;
    -- The good lot is OLDER: FIFO would take it first.
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id, created_at) values
      (v_p, v_s, 4, 2, v_i1, '2026-01-01'), (v_p, v_s, 3, 2.5, v_i2, '2026-02-01');
    v_j := public.write_off_expired(v_p, v_s, v_today - 1, 2, v_u, null);
    select quantity_remaining into v_a from public.stock_batches where delivery_item_id = v_i1;
    select quantity_remaining into v_b from public.stock_batches where delivery_item_id = v_i2;
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*) into v_n from public.stock_movements
      where product_id = v_p and type = 'correction' and quantity = -2 and unit_cost = 2.5 and id = (v_j->>'movement_id')::uuid;
    select count(*) into v_m from public.stock_corrections
      where product_id = v_p and reason = 'expired' and old_quantity = 7 and new_quantity = 5 and difference = -2;
    select count(*) into v_num from public.expiry_checks
      where product_id = v_p and level = 0 and action = 'written_off' and quantity = 2 and movement_id = (v_j->>'movement_id')::uuid;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E3 write-off from the expired batches, movement + correction + check';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 4 and v_b = 1 and v_q = 5 and v_n = 1 and v_m = 1 and v_num = 1;
      detail := format('good=%s expired=%s qoh=%s mv=%s corr=%s check=%s', v_a, v_b, v_q, v_n, v_m, v_num);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E4 refused: more than the store has with that date, a date not past yet, 0 units;
  -- nothing changes.
  begin
    insert into public.products (name, status, price, quantity_on_hand, legacy_expiry_date)
      values ('TEST expiry', 'inactive', 4, 2, v_today - 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 2, 1);
    begin perform public.write_off_expired(v_p, v_s, v_today - 10, 3, v_u); exception when others then v_err := sqlstate; end;
    begin perform public.write_off_expired(v_p, v_s, v_today + 1, 1, v_u); exception when others then v_err2 := sqlstate; end;
    begin perform public.write_off_expired(v_p, v_s, v_today - 10, 0, v_u); exception when others then v_err3 := sqlstate; end;
    v_b := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*) into v_n from public.stock_movements where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E4 refused: too many, not past, zero; nothing changes';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = 'P0001' and v_err2 = '22023' and v_err3 = '22023' and v_b = 2 and v_q = 2 and v_n = 0;
      detail := format('too_many=%s not_past=%s zero=%s stock=%s qoh=%s mv=%s', v_err, v_err2, v_err3, v_b, v_q, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E5 „Видях“: once per store, product, date and level; 30 is a new row after 60;
  -- 'seen' at level 0 and 'written_off' at 60 are refused.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST expiry', 'inactive', 4, 0) returning id into v_p;
    insert into public.expiry_checks (store_id, product_id, expiry_date, level, action, created_by) values (v_s, v_p, v_today + 50, 60, 'seen', v_u);
    begin
      insert into public.expiry_checks (store_id, product_id, expiry_date, level, action, created_by) values (v_s, v_p, v_today + 50, 60, 'seen', v_u);
    exception when others then v_err := sqlstate; end;
    insert into public.expiry_checks (store_id, product_id, expiry_date, level, action, created_by) values (v_s, v_p, v_today + 50, 30, 'seen', v_u);
    begin
      insert into public.expiry_checks (store_id, product_id, expiry_date, level, action) values (v_s, v_p, v_today, 0, 'seen');
    exception when others then v_err2 := sqlstate; end;
    begin
      insert into public.expiry_checks (store_id, product_id, expiry_date, level, action) values (v_s, v_p, v_today, 60, 'written_off');
    exception when others then v_err3 := sqlstate; end;
    select count(*) into v_n from public.expiry_checks where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E5 „Видях“ once per level; wrong level/action refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '23505' and v_err2 = '23514' and v_err3 = '23514' and v_n = 2;
      detail := format('dup=%s seen0=%s off60=%s rows=%s', v_err, v_err2, v_err3, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E7 his rule: a line received from expiry_auto_from() on without a date counts
  -- from the day of receipt (auto, with its line) and can be written off the same day.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST expiry', 'inactive', 4, 3) returning id into v_p;
    insert into public.deliveries (status, created_by) values ('completed', v_u) returning id into v_d;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost)
      values (v_d, v_p, 3, 2) returning id into v_i1;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id) values (v_p, v_s, 3, 2, v_i1);
    select count(*), max(expiry_date)::text, bool_and(auto), max(delivery_item_id::text) into v_n, v_t, v_b_bool, v_err
      from public.expiring_stock(60, v_s) where product_id = v_p;
    v_j := public.write_off_expired(v_p, v_s, v_today, 1, v_u);
    v_b := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E7 no date, received now: counts from today (auto), write-off today allowed';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_t = v_today::text and v_b_bool and v_err = v_i1::text and v_b = 2;
      detail := format('rows=%s date=%s auto=%s item_ok=%s stock=%s', v_n, v_t, v_b_bool, v_err = v_i1::text, v_b);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E8 a line without a date received before expiry_auto_from(): no warning.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST expiry', 'inactive', 4, 3) returning id into v_p;
    insert into public.deliveries (status, created_by) values ('completed', v_u) returning id into v_d;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost)
      values (v_d, v_p, 3, 2) returning id into v_i1;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, delivery_item_id, created_at)
      values (v_p, v_s, 3, 2, v_i1, public.expiry_auto_from() - 1);
    select count(*) into v_n from public.expiring_stock(60, v_s) where product_id = v_p;
    begin perform public.write_off_expired(v_p, v_s, public.expiry_auto_from() - 1, 1, v_u); exception when others then v_err := sqlstate; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'E8 no date, received before the rule: no warning, no write-off';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 0 and v_err = 'P0001';
      detail := format('rows=%s write_off=%s', v_n, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- E6 server only: the browser roles cannot read the table or call the functions.
  test := 'E6 server only: anon/authenticated have no access';
  passed := not has_table_privilege('authenticated', 'public.expiry_checks', 'SELECT')
    and not has_table_privilege('anon', 'public.expiry_checks', 'INSERT')
    and not has_function_privilege('authenticated', 'public.expiring_stock(integer, uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.write_off_expired(uuid, uuid, date, integer, uuid, text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.batch_expiry(uuid)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.write_off_expired(uuid, uuid, date, integer, uuid, text)', 'EXECUTE');
  detail := null;
  return next;
end $$;

select * from pg_temp.expiry_warnings_tests();
