-- Tests for public.fix_stock_movements (migration 20261217_stock_movement_fixes).
--
-- STAGING ONLY. Self-contained: every scenario builds its own synthetic
-- product, batches and movements and rolls them back, so nothing is left
-- behind. Every row should read passed = true.

create or replace function pg_temp.stock_movement_fixes_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_seller uuid; v_a uuid; v_b uuid; v_p uuid; v_batch uuid; v_m uuid; v_sale uuid;
  v_ids uuid[]; v_fix uuid; v_fix2 uuid;
  v_qa int; v_qb int; v_qoh int; v_movs text; v_fixrow text; v_err text; v_cost text; v_def text;
begin
  select id into v_admin from public.users where role = 'admin' and is_active is not false order by created_at limit 1;
  select id into v_seller from public.users where role <> 'admin' order by created_at limit 1;
  select id into v_a from public.stores order by name limit 1;
  select id into v_b from public.stores where id <> v_a order by name limit 1;

  -- F1 undo a restock: the units go, the line stays, the fix says who and why.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 10, 2.50) returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 10, 2.50, v_admin) returning id into v_m;
    v_fix := public.fix_stock_movements(array[v_m], 0, '  Грешен продукт  ', v_admin);
    select sum(quantity_remaining) into v_qa from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_qoh from public.products where id = v_p;
    select string_agg(type || ':' || quantity || '@' || unit_cost || ':' || coalesce(notes, ''), ',' order by quantity desc) into v_movs
      from public.stock_movements where product_id = v_p;
    select kind || ':' || old_qty || '->' || new_qty || ':' || reason || ':' || (created_by = v_admin) into v_fixrow
      from public.stock_movement_fixes where id = v_fix;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F1 undo a restock';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 0 and v_qoh = 0 and v_movs = 'restock:10@2.50:,reversal:-10@2.50:Грешен продукт'
                and v_fixrow = 'restock:10->0:Грешен продукт:true';
      detail := format('stock=%s qoh=%s movements=%s fix=%s', v_qa, v_qoh, v_movs, v_fixrow);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F2 a restock typed 10 that was 1: 9 go, from the batch the restock filled first.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 15) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
      values (v_p, v_a, 5, 1.00, '2026-01-01');
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
      values (v_p, v_a, 10, 3.00, '2026-02-01') returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 10, 3.00, v_admin) returning id into v_m;
    v_fix := public.fix_stock_movements(array[v_m], 1, 'Беше 1 бр.', v_admin);
    select string_agg(quantity_remaining::text, ',' order by created_at) into v_movs from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_qoh from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F2 correct a restock 10 -> 1, from its own batch';
    if sqlerrm = 'ROLLBACK' then
      passed := v_movs = '5,1' and v_qoh = 6;
      detail := format('batches=%s qoh=%s', v_movs, v_qoh);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F3 the units were sold: the undo refuses, says how many there are, changes nothing.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 2) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 2, 1.00) returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 10, 1.00, v_admin) returning id into v_m;
    v_err := null;
    begin
      perform public.fix_stock_movements(array[v_m], 0, 'Грешка', v_admin);
    exception when others then v_err := sqlerrm;
    end;
    select sum(quantity_remaining) into v_qa from public.stock_batches where product_id = v_p;
    select count(*) into v_qb from public.stock_movement_fixes where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F3 sold units: refused, nothing changes';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'В% има 2 бр., а поправката трябва да вземе 10.%' and v_qa = 2 and v_qb = 0;
      detail := format('error=%s stock=%s fixes=%s', v_err, v_qa, v_qb);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F4 a restock typed too small: the rest arrives as a new batch at the line's cost.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 5) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 5, 4.20) returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 5, 4.20, v_admin) returning id into v_m;
    v_fix := public.fix_stock_movements(array[v_m], 8, 'Бяха 8', v_admin);
    select sum(quantity_remaining), string_agg(distinct unit_cost::text, ',') into v_qa, v_cost from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_qoh from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F4 correct a restock 5 -> 8';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 8 and v_cost = '4.20' and v_qoh = 8;
      detail := format('stock=%s cost=%s qoh=%s', v_qa, v_cost, v_qoh);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F5 a transfer of 5 that should have been 2: 3 go back, at their cost; the counter stays.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 10, 1.75);
    perform public.transfer_stock(v_p, v_a, v_b, 5, v_admin, null);
    select array_agg(id) into v_ids from public.stock_movements where product_id = v_p;
    v_fix := public.fix_stock_movements(v_ids, 2, 'Бяха 2', v_admin);
    select coalesce(sum(quantity_remaining), 0) into v_qa from public.stock_batches where product_id = v_p and store_id = v_a;
    select coalesce(sum(quantity_remaining), 0) into v_qb from public.stock_batches where product_id = v_p and store_id = v_b;
    select quantity_on_hand into v_qoh from public.products where id = v_p;
    select string_agg(distinct unit_cost::text, ',') into v_cost from public.stock_batches where product_id = v_p and quantity_remaining > 0;
    select string_agg(quantity::text, ',' order by quantity) into v_movs from public.stock_movements where fix_id = v_fix;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F5 transfer 5 -> 2: 3 back to where they came from';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 8 and v_qb = 2 and v_qoh = 10 and v_cost = '1.75' and v_movs = '-3,3';
      detail := format('from=%s to=%s qoh=%s cost=%s fix_movements=%s', v_qa, v_qb, v_qoh, v_cost, v_movs);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F6 a transfer that should have moved more: 5 -> 7.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 10, 1.00);
    perform public.transfer_stock(v_p, v_a, v_b, 5, v_admin, null);
    select array_agg(id) into v_ids from public.stock_movements where product_id = v_p;
    v_fix := public.fix_stock_movements(v_ids, 7, 'Бяха 7', v_admin);
    select coalesce(sum(quantity_remaining), 0) into v_qa from public.stock_batches where product_id = v_p and store_id = v_a;
    select coalesce(sum(quantity_remaining), 0) into v_qb from public.stock_batches where product_id = v_p and store_id = v_b;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F6 transfer 5 -> 7';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 3 and v_qb = 7;
      detail := format('from=%s to=%s', v_qa, v_qb);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F7 undo a correction that took 3 out: they come back at the correction's cost.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 4) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 4, 2.00);
    insert into public.stock_movements (product_id, store_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, 'correction', -3, 2.00, v_admin) returning id into v_m;
    v_fix := public.fix_stock_movements(array[v_m], 0, 'Не бяха повредени', v_admin);
    select sum(quantity_remaining), string_agg(distinct unit_cost::text, ',') into v_qa, v_cost from public.stock_batches where product_id = v_p;
    select quantity_on_hand into v_qoh from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F7 undo a correction of -3';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 7 and v_cost = '2.00' and v_qoh = 7;
      detail := format('stock=%s cost=%s qoh=%s', v_qa, v_cost, v_qoh);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F8 a second fix starts from the first: 10 -> 6, then 6 -> 0.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 10, 1.00) returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 10, 1.00, v_admin) returning id into v_m;
    v_fix := public.fix_stock_movements(array[v_m], 6, 'Първо', v_admin);
    v_fix2 := public.fix_stock_movements(array[v_m], 0, 'После', v_admin);
    select sum(quantity_remaining) into v_qa from public.stock_batches where product_id = v_p;
    select string_agg(old_qty || '->' || new_qty, ',' order by created_at, old_qty desc) into v_fixrow from public.stock_movement_fixes where product_id = v_p;
    v_err := null;
    begin
      perform public.fix_stock_movements(array[v_m], 0, 'Пак', v_admin);
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F8 fixes add up; the same count again is refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 0 and v_fixrow = '10->6,6->0' and v_err like 'Бройката вече е 0%';
      detail := format('stock=%s fixes=%s again=%s', v_qa, v_fixrow, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F9 refused: a sale, a fix's own movement, no reason, not an admin.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 3) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_a, 3, 1.00) returning id into v_batch;
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_a, v_admin, 1, 1.00, gen_random_uuid()) returning id into v_sale;
    perform public.sell_from_batches(v_p, v_a, 1, 1.00, v_sale, v_admin);
    select id into v_m from public.stock_movements where sale_id = v_sale;
    v_movs := '';
    begin perform public.fix_stock_movements(array[v_m], 0, 'x', v_admin);
    exception when others then v_movs := v_movs || 'sale:' || (sqlerrm like '%продажбата%') || ' '; end;

    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 3, 1.00, v_admin) returning id into v_m;
    begin perform public.fix_stock_movements(array[v_m], 0, '   ', v_admin);
    exception when others then v_movs := v_movs || 'reason:' || (sqlerrm like 'Напишете причина%') || ' '; end;
    begin perform public.fix_stock_movements(array[v_m], 0, 'x', v_seller);
    exception when others then v_movs := v_movs || 'seller:' || (sqlerrm like 'Само администратор%') || ' '; end;

    v_fix := public.fix_stock_movements(array[v_m], 1, 'x', v_admin);
    select id into v_m from public.stock_movements where fix_id = v_fix limit 1;
    begin perform public.fix_stock_movements(array[v_m], 0, 'x', v_admin);
    exception when others then v_movs := v_movs || 'fix:' || (sqlerrm like '%продажбата%'); end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F9 sale, own fix, empty reason, seller: refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_movs = 'sale:true reason:true seller:true fix:true';
      detail := v_movs;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F10 the type check keeps every older type and adds 'reversal'.
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
    where c.conrelid = 'public.stock_movements'::regclass and c.conname = 'stock_movements_type_check';
  test := 'F10 movement types: all old ones plus reversal';
  passed := v_def like '%restock%' and v_def like '%sell%' and v_def like '%transfer_in%' and v_def like '%transfer_out%'
            and v_def like '%void%' and v_def like '%correction%' and v_def like '%delivery_cancel%' and v_def like '%reversal%';
  detail := v_def;
  return next;

  -- F12 the nightly ledger check (stock_ledger_drift, from 20261217_stock_revision) stays at 0:
  -- every batch change a fix makes has its own movement.
  begin
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST fix', 'inactive', 1, 10) returning id into v_p;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
      values (v_p, v_a, 6, 2.00, '2026-01-01') returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, created_by)
      values (v_p, v_a, v_batch, 'restock', 10, 2.00, v_admin) returning id into v_m;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id, created_by)
      values (v_p, v_a, v_batch, 'transfer_out', -4, 2.00, v_b, v_admin) returning id into v_sale;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
      values (v_p, v_b, 4, 2.00, '2026-01-02') returning id into v_batch;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost, source_store_id, created_by)
      values (v_p, v_b, v_batch, 'transfer_in', 4, 2.00, v_a, v_admin) returning id into v_fix2;
    v_ids := array[v_sale, v_fix2];
    perform public.fix_stock_movements(array[v_m], 8, 'Бяха 8', v_admin);
    perform public.fix_stock_movements(v_ids, 1, 'Пратени 1', v_admin);
    perform public.fix_stock_movements(v_ids, 3, 'Пратени 3', v_admin);
    select count(*) into v_qa from public.stock_ledger_drift() d where d.product_id = v_p;
    select sum(quantity_remaining) filter (where store_id = v_a), sum(quantity_remaining) filter (where store_id = v_b)
      into v_qb, v_qoh from public.stock_batches where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'F12 fixes leave no ledger drift';
    if sqlerrm = 'ROLLBACK' then
      passed := v_qa = 0 and v_qb = 5 and v_qoh = 3;
      detail := format('drift_rows=%s from=%s to=%s', v_qa, v_qb, v_qoh);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- F11 only service_role may run it.
  test := 'F11 EXECUTE only for service_role';
  passed := not has_function_privilege('anon', 'public.fix_stock_movements(uuid[], integer, text, uuid)', 'execute')
        and not has_function_privilege('authenticated', 'public.fix_stock_movements(uuid[], integer, text, uuid)', 'execute')
        and has_function_privilege('service_role', 'public.fix_stock_movements(uuid[], integer, text, uuid)', 'execute');
  detail := null;
  return next;
end $$;

select * from pg_temp.stock_movement_fixes_tests();
