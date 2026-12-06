-- Tests for migration 20261217_stock_revision: atomic сторно and корекция,
-- ревизия (stock_count_*), and the ledger check stock_ledger_drift().
--
-- These are the discrepancy cases: each one sets up a situation where stock
-- used to go wrong (double сторно, a sale during a count, a shortage bigger
-- than what is left, a batch changed with no movement behind it) and checks
-- that the numbers still add up.
--
-- Run against STAGING only. Self-contained: every scenario makes its own
-- synthetic product and rolls back, so nothing is left behind. Every row should
-- read passed = true (15 rows).

create or replace function pg_temp.stock_revision_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_p uuid; v_s uuid; v_s2 uuid; v_u uuid; v_sale uuid; v_c uuid; v_c2 uuid;
  v_a int; v_b int; v_q int; v_n int; v_t text; v_j jsonb; v_err text; v_state text;
begin
  select id into v_u from public.users order by created_at limit 1;
  select id into v_s from public.stores where not coalesce(is_transit, false) order by name limit 1;
  select id into v_s2 from public.stores where id <> v_s and not coalesce(is_transit, false) order by name limit 1;

  -- R1 сторно twice (double click): units come back once, at the cost they left with.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 10, 1.25);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_s, v_u, 3, 2, gen_random_uuid()) returning id into v_sale;
    perform public.sell_from_batches(v_p, v_s, 3, 2, v_sale, v_u);
    perform public.void_sale(v_sale, v_u);
    begin perform public.void_sale(v_sale, v_u); exception when others then v_err := sqlstate; end;
    v_a := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select count(*), max(unit_cost)::text into v_n, v_t from public.stock_movements where sale_id = v_sale and type = 'void';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R1 сторно twice: units back once, at the sale cost';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '55000' and v_a = 10 and v_q = 10 and v_n = 1 and v_t = '1.25';
      detail := format('second=%s stock=%s qoh=%s void_movements=%s cost=%s', v_err, v_a, v_q, v_n, v_t);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null;

  -- R2 correction down takes the oldest batches first; movement, correction row and counter in step.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 8) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at) values
      (v_p, v_s, 3, 1, '2026-01-01'), (v_p, v_s, 5, 2, '2026-01-02');
    v_j := public.correct_stock(v_p, v_s, 4, 'inventory_count', 'броене', v_u);
    select string_agg(quantity_remaining::text, ',' order by created_at) into v_t from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_q from public.products where id = v_p;
    select sum(quantity) into v_n from public.stock_movements where product_id = v_p and type = 'correction';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R2 correction down: oldest first, logged, counter in step';
    if sqlerrm = 'ROLLBACK' then
      passed := v_t = '0,4' and v_q = 4 and v_n = -4 and (v_j->>'old_quantity')::int = 8
                and (v_j->>'difference')::int = -4 and v_j->>'movement_id' is not null;
      detail := format('batches=%s qoh=%s movement=%s row=%s', v_t, v_q, v_n, v_j);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R3 correction up with no stock left makes a batch at the last known cost.
  begin
    insert into public.products (name, status, price, quantity_on_hand, cost_price) values ('TEST revision', 'inactive', 2, 0, 0.9) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 0, 1.10);
    perform public.correct_stock(v_p, v_s, 2, 'inventory_count', null, v_u);
    select string_agg(quantity_remaining || '@' || unit_cost, ',' order by created_at) into v_t from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_q from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R3 correction up from 0: new batch at last cost';
    if sqlerrm = 'ROLLBACK' then
      passed := v_t = '0@1.10,2@1.10' and v_q = 2;
      detail := format('batches=%s qoh=%s', v_t, v_q);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R4 the screen showed 5, a sale made it 4: the correction refuses instead of undoing the sale.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 4) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 4, 1);
    begin perform public.correct_stock(v_p, v_s, 6, 'inventory_count', null, v_u, 5);
    exception when others then v_err := sqlstate; end;
    v_a := public.store_stock_qty(v_p, v_s);
    select count(*) into v_n from public.stock_corrections where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R4 stale correction (stock changed meanwhile) is refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '40001' and v_a = 4 and v_n = 0;
      detail := format('err=%s stock=%s corrections=%s', v_err, v_a, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null;

  -- R5 nonsense is refused: negative count, no difference.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 3) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 3, 1);
    begin perform public.correct_stock(v_p, v_s, -1, 'other', null, v_u); exception when others then v_err := sqlstate; end;
    begin perform public.correct_stock(v_p, v_s, 3, 'other', null, v_u); exception when others then v_t := sqlstate; end;
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R5 negative count and „no difference“ refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '22023' and v_t = '22023' and v_a = 3;
      detail := format('negative=%s same=%s stock=%s', v_err, v_t, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_t := null;

  -- R6 ревизия: counted 7 of 10 (3 missing), then the store sold 2 before „Потвърди“.
  -- Only the 3 missing are taken; the 2 sold stay sold: 10 - 2 - 3 = 5.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 10, 1);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c, v_p, 7, v_u);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_s, v_u, 2, 2, gen_random_uuid()) returning id into v_sale;
    perform public.sell_from_batches(v_p, v_s, 2, 2, v_sale, v_u);
    v_j := public.stock_count_apply(v_c, v_u);
    v_a := public.store_stock_qty(v_p, v_s);
    select quantity_on_hand into v_q from public.products where id = v_p;
    select string_agg(notes, ',') into v_t from public.stock_corrections where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R6 sale during the count is not counted as a shortage';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 5 and v_q = 5 and (v_j->>'minus')::int = 3 and v_t like 'Ревизия №%';
      detail := format('stock=%s qoh=%s summary=%s notes=%s', v_a, v_q, v_j, v_t);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R7 counted = system: no movement, no correction. Counted more: increase.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 4) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 4, 1);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c, v_p, 4, v_u);
    select count(*) into v_n from public.stock_movements where product_id = v_p and type = 'correction';
    perform public.stock_count_set(v_c, v_p, 6, v_u);   -- recounted: 6 after all
    v_j := public.stock_count_apply(v_c, v_u);
    v_a := public.store_stock_qty(v_p, v_s);
    select count(*) into v_b from public.stock_count_lines where count_id = v_c;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R7 same count = nothing; recount overrides; surplus added';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 0 and v_a = 6 and v_b = 1 and (v_j->>'plus')::int = 2 and (v_j->>'changed')::int = 1;
      detail := format('moves_before=%s stock=%s lines=%s summary=%s', v_n, v_a, v_b, v_j);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R8 counted 0 of 3, then 2 were sold: only the 1 left is taken, never below 0.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 3) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 3, 1);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c, v_p, 0, v_u);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_s, v_u, 2, 2, gen_random_uuid()) returning id into v_sale;
    perform public.sell_from_batches(v_p, v_s, 2, 2, v_sale, v_u);
    v_j := public.stock_count_apply(v_c, v_u);
    v_a := public.store_stock_qty(v_p, v_s);
    select min(quantity_remaining) into v_b from public.stock_batches where product_id = v_p;
    select applied_diff into v_n from public.stock_count_lines where count_id = v_c;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R8 shortage bigger than what is left stops at 0';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 0 and v_b = 0 and v_n = -1;
      detail := format('stock=%s min_batch=%s applied=%s', v_a, v_b, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R9 a closed revision cannot be applied twice or edited.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 5, 1);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c, v_p, 4, v_u);
    perform public.stock_count_apply(v_c, v_u);
    begin perform public.stock_count_apply(v_c, v_u); exception when others then v_err := sqlstate; end;
    begin perform public.stock_count_set(v_c, v_p, 1, v_u); exception when others then v_t := sqlstate; end;
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R9 applied revision: no second apply, no edits';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '55000' and v_t = '55000' and v_a = 4;
      detail := format('apply_again=%s edit=%s stock=%s', v_err, v_t, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
  v_err := null; v_t := null;

  -- R10 one open revision per store; another store gets its own; cancel frees the store.
  begin
    update public.stock_counts set status = 'cancelled' where store_id in (v_s, v_s2) and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    v_c2 := public.stock_count_start(v_s, v_u);
    v_state := (v_c = v_c2)::text;
    v_c2 := public.stock_count_start(v_s2, v_u);
    v_state := v_state || ',' || (v_c <> v_c2)::text;
    perform public.stock_count_cancel(v_c, v_u);
    v_c2 := public.stock_count_start(v_s, v_u);
    v_state := v_state || ',' || (v_c <> v_c2)::text;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R10 one open revision per store';
    if sqlerrm = 'ROLLBACK' then
      passed := v_state = 'true,true,true';
      detail := v_state;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R11 a revision of one store leaves the other store alone.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 9) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 4, 1), (v_p, v_s2, 5, 1);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c, v_p, 1, v_u);
    perform public.stock_count_apply(v_c, v_u);
    v_a := public.store_stock_qty(v_p, v_s);
    v_b := public.store_stock_qty(v_p, v_s2);
    select quantity_on_hand into v_q from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R11 other store untouched, counter = all stores';
    if sqlerrm = 'ROLLBACK' then
      passed := v_a = 1 and v_b = 5 and v_q = 6;
      detail := format('store=%s other=%s qoh=%s', v_a, v_b, v_q);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R12 every path above keeps the ledger: batches = movements.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 0) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 10, 1) returning id into v_c;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_s, v_c, 'restock', 10, 1, v_u);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_s, v_u, 2, 2, gen_random_uuid()) returning id into v_sale;
    perform public.sell_from_batches(v_p, v_s, 2, 2, v_sale, v_u);
    perform public.void_sale(v_sale, v_u);
    perform public.correct_stock(v_p, v_s, 7, 'damaged', null, v_u);
    perform public.correct_stock(v_p, v_s, 9, 'wrong_entry', null, v_u);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c2 := public.stock_count_start(v_s, v_u);
    perform public.stock_count_set(v_c2, v_p, 8, v_u);
    perform public.stock_count_apply(v_c2, v_u);
    select count(*) into v_n from public.stock_ledger_drift() d where d.product_id = v_p;
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R12 sale, сторно, corrections, ревизия: no ledger drift';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 0 and v_a = 8;
      detail := format('drift_rows=%s stock=%s', v_n, v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R13 the ledger check catches stock changed behind the app's back.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 0) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 6, 1) returning id into v_c;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_s, v_c, 'restock', 6, 1, v_u);
    update public.stock_batches set quantity_remaining = 4 where id = v_c;   -- no movement
    select drift into v_n from public.stock_ledger_drift() d where d.product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R13 batch changed with no movement is reported';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = -2;
      detail := format('drift=%s', v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R15 a shipment sent to the store but not yet there: its units are in the
  -- store's stock but not on the shelf. Counting only the shelf is no shortage.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST revision', 'inactive', 2, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_s, 10, 1);
    insert into public.deliveries (status, created_by) values ('in_progress', v_u) returning id into v_c;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, received_qty) values (v_c, v_p, 4, 1, 4) returning id into v_c2;
    insert into public.delivery_item_plan (delivery_item_id, store_id, planned_qty, ready_qty, shipped_qty)
      values (v_c2, v_s, 4, 4, 4) returning id into v_sale;
    insert into public.trips (created_by) values (v_u) returning id into v_c;
    insert into public.shipments (trip_id, store_id, status, sent_at, created_by) values (v_c, v_s, 'sent', now(), v_u) returning id into v_c;
    insert into public.shipment_lines (shipment_id, plan_id, delivery_item_id, product_id, qty) values (v_c, v_sale, v_c2, v_p, 4);
    update public.stock_counts set status = 'cancelled' where store_id = v_s and status = 'open';
    v_c := public.stock_count_start(v_s, v_u);
    v_j := public.stock_count_set(v_c, v_p, 6, v_u);
    perform public.stock_count_apply(v_c, v_u);
    v_a := public.store_stock_qty(v_p, v_s);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R15 units on the way are not a shortage';
    if sqlerrm = 'ROLLBACK' then
      passed := (v_j->>'system_qty')::int = 6 and v_a = 10;
      detail := format('expected_on_shelf=%s stock_after=%s', v_j->>'system_qty', v_a);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R14 nobody but the server can call these functions or read the revision tables.
  begin
    select bool_and(not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    and not has_function_privilege('anon', p.oid, 'EXECUTE'))
      into v_state
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('adjust_store_stock', 'store_stock_qty', 'store_on_the_way', 'correct_stock', 'void_sale',
        'stock_count_start', 'stock_count_set', 'stock_count_apply', 'stock_count_cancel', 'stock_ledger_drift');
    v_t := (not has_table_privilege('authenticated', 'public.stock_counts', 'SELECT')
            and not has_table_privilege('authenticated', 'public.stock_count_lines', 'SELECT')
            and not has_table_privilege('anon', 'public.stock_ledger_baseline', 'SELECT'))::text;
    test := 'R14 functions and tables: server only';
    passed := v_state::boolean and v_t::boolean;
    detail := format('functions=%s tables=%s', v_state, v_t);
    return next;
  end;
end $$;

select * from pg_temp.stock_revision_tests();
