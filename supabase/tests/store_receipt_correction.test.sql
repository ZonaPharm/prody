-- Tests for migration 20261202_store_receipt_correction (correct_store_receipt: an admin
-- fixes how many units of a store's shipment really arrived; resolve_signal "Намерено"
-- puts back only what is still missing after a correction).
--
-- Run against STAGING only (SQL Editor or psql on ruhhsixmqusnpiajkbxe), after the
-- migration. Self-contained like the other delivery tests: synthetic products named
-- 'TEST deliveries', every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Every row should read passed = true.

-- A saved delivery of a new product: 20 units at cost 2, plan 6 for store A and 4 for
-- store B, all received into Офис and 6 labelled for A. Returns {delivery, item, product}.
create or replace function pg_temp.rc_delivery(p_admin uuid, p_sa uuid, p_sb uuid)
returns jsonb language plpgsql as $$
declare v_p uuid; v_j jsonb; v_d uuid; v_i uuid;
begin
  insert into public.products (name, status, price, quantity_on_hand, needs_label)
  values ('TEST deliveries', 'inactive', 1, 0, true) returning id into v_p;
  v_j := public.save_delivery_draft(null, p_admin, null, jsonb_build_object('notes', 'TEST deliveries', 'items', jsonb_build_array(
    jsonb_build_object('key', 1, 'product_id', v_p, 'quantity', 20, 'unit_cost', 2, 'needs_label', true,
                       'plan', jsonb_build_array(jsonb_build_object('store_id', p_sa, 'planned_qty', 6),
                                                 jsonb_build_object('store_id', p_sb, 'planned_qty', 4))))));
  v_d := (v_j ->> 'id')::uuid;
  v_i := (v_j -> 'items' -> 0 ->> 'id')::uuid;
  perform public.save_delivery(v_d, p_admin);
  perform public.receive_delivery_checked(v_d, p_admin, jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 20)), '[]'::jsonb);
  perform public.label_items_checked(p_admin,
    jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 6,
      'split', jsonb_build_array(jsonb_build_object('store_id', p_sa, 'qty', 6)))), '[]'::jsonb);
  return jsonb_build_object('delivery', v_d, 'item', v_i, 'product', v_p);
end $$;

-- Pack and send store A's ready units on a new trip. Returns the shipment id.
create or replace function pg_temp.rc_send(p_admin uuid, p_sa uuid)
returns uuid language plpgsql as $$
declare v_trip uuid; v_ship uuid;
begin
  v_trip := (public.create_trip(p_admin, array[p_sa], null) ->> 'trip_id')::uuid;
  select id into v_ship from public.shipments where trip_id = v_trip and store_id = p_sa;
  perform public.pack_shipment_checked(v_ship, p_admin,
    (select jsonb_agg(jsonb_build_object('line_id', id, 'qty', qty)) from public.shipment_lines where shipment_id = v_ship),
    1, '[]'::jsonb);
  perform public.send_trip(v_trip, p_admin);
  return v_ship;
end $$;

-- The store accepts the shipment saying p_received arrived on every line (null: all).
create or replace function pg_temp.rc_accept(p_admin uuid, p_ship uuid, p_received int default null)
returns jsonb language sql as $$
  select public.confirm_shipment(p_ship, p_admin,
    (select jsonb_agg(jsonb_build_object('line_id', id, 'received_qty', coalesce(p_received, qty), 'reason', 'short'))
     from public.shipment_lines where shipment_id = p_ship)) $$;

-- Correct every line of the shipment to p_received.
create or replace function pg_temp.rc_correct(p_admin uuid, p_ship uuid, p_received int, p_note text default 'Грешно въведено')
returns jsonb language sql as $$
  select public.correct_store_receipt(p_ship, p_admin,
    (select jsonb_agg(jsonb_build_object('line_id', id, 'received_qty', p_received)) from public.shipment_lines where shipment_id = p_ship),
    p_note) $$;

create or replace function pg_temp.rc_stock(p_product uuid, p_store uuid)
returns int language sql as $$
  select coalesce(sum(quantity_remaining), 0)::int from public.stock_batches where product_id = p_product and store_id = p_store $$;

create or replace function pg_temp.rc_counter_ok(p_product uuid)
returns boolean language sql as $$
  select p.quantity_on_hand = coalesce((select sum(quantity_remaining) from public.stock_batches where product_id = p.id), 0)
  from public.products p where p.id = p_product $$;

create or replace function pg_temp.rc_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_seller uuid; v_wh uuid; v_sa uuid; v_sb uuid;
  v_x jsonb; v_p uuid; v_ship uuid; v_r jsonb; v_sig uuid;
  v_n int; v_n2 int; v_n3 int; v_ok boolean; v_txt text; v_txt2 text; v_txt3 text;
  v_err text; v_err2 text; v_err3 text; v_err4 text; v_err5 text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_seller from public.users where role = 'seller' and coalesce(is_active, true) order by created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  select id into v_sa from public.stores where is_active and not coalesce(is_warehouse, false) order by name limit 1;
  select id into v_sb from public.stores where is_active and not coalesce(is_warehouse, false) and id <> v_sa order by name limit 1;

  test := 'R0 fixtures: admin, seller, warehouse, two stores';
  passed := v_admin is not null and v_seller is not null and v_wh is not null and v_sa is not null and v_sb is not null;
  detail := format('admin=%s seller=%s wh=%s sa=%s sb=%s', v_admin, v_seller, v_wh, v_sa, v_sb);
  return next;

  -- R1 the Бургас case: 6 sent, 1 missing, the store typed 1 (the missing count) as
  -- received, so 5 left the store. The admin corrects to 5: 4 come back, the line says
  -- 5, the signal stays open with 5, the log has the correction.
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship, 1);
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_r := pg_temp.rc_correct(v_admin, v_ship, 5, 'Продавачът написа липсващите вместо получените');
    v_n2 := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    select sl.received_qty || '|' || sh.status into v_txt
      from public.shipment_lines sl join public.shipments sh on sh.id = sl.shipment_id where sl.shipment_id = v_ship;
    select status || '|' || qty_actual || '|' || qty_expected into v_txt2 from public.delivery_signals where shipment_id = v_ship;
    select (details ->> 'from') || '>' || (details ->> 'to') || '|' || (details ->> 'returned') || '|' || qty || '|' || (details ->> 'note')
      into v_txt3 from public.delivery_events where shipment_id = v_ship and type = 'receipt_corrected';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R1 typed the missing count: correcting 1 → 5 puts 4 back, signal stays open with 5';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_n2 = 5 and v_ok and (v_r ->> 'returned')::int = 4 and (v_r ->> 'changed')::int = 1
                and v_r ->> 'status' = 'received_with_issues'
                and v_txt = '5|received_with_issues' and v_txt2 = 'open|5|6'
                and v_txt3 = '1>5|4|4|Продавачът написа липсващите вместо получените';
      detail := format('before=%s after=%s counter ok=%s result=%s line=%s signal=%s log=%s', v_n, v_n2, v_ok, v_r, v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R2 after R1's correction, "Намерено в обекта" puts back only the 1 still missing
  -- (not the 5 taken at acceptance).
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship, 1);
    perform pg_temp.rc_correct(v_admin, v_ship, 5);
    select id into v_sig from public.delivery_signals where shipment_id = v_ship;
    perform public.resolve_signal(v_sig, v_admin, 'found', 'TEST');
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    select qty::text into v_txt from public.delivery_events where signal_id = v_sig and type = 'signal_resolved';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R2 found after a correction returns only what is still missing';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 6 and v_ok and v_txt = '1';
      detail := format('store=%s counter ok=%s returned=%s', v_n, v_ok, v_txt);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R3 nothing was missing after all: correcting to all 6 closes the signal as
  -- 'recounted' and the shipment becomes 'received'.
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship, 1);
    v_r := pg_temp.rc_correct(v_admin, v_ship, 6);
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    select status || '|' || resolution || '|' || qty_actual || '|' || (resolved_by = v_admin) into v_txt
      from public.delivery_signals where shipment_id = v_ship;
    select status into v_txt2 from public.shipments where id = v_ship;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R3 all arrived: signal closed as recounted, shipment received';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 6 and v_ok and (v_r ->> 'returned')::int = 5 and v_txt = 'resolved|recounted|6|true' and v_txt2 = 'received';
      detail := format('store=%s counter ok=%s result=%s signal=%s shipment=%s', v_n, v_ok, v_r, v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R4 the other way: everything was ticked, but 2 were missing. Correcting 6 → 4 takes
  -- 2 out of the store and opens a signal for an admin to decide.
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship);
    v_r := pg_temp.rc_correct(v_admin, v_ship, 4);
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    select status || '|' || reason || '|' || qty_expected || '|' || qty_actual into v_txt
      from public.delivery_signals where shipment_id = v_ship;
    select status into v_txt2 from public.shipments where id = v_ship;
    -- found then returns the 2.
    select id into v_sig from public.delivery_signals where shipment_id = v_ship;
    perform public.resolve_signal(v_sig, v_admin, 'found', 'TEST');
    v_n2 := pg_temp.rc_stock(v_p, v_sa);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R4 fewer than recorded: 6 → 4 takes 2 out, opens a signal; found puts them back';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 4 and v_ok and (v_r ->> 'removed')::int = 2 and v_txt = 'open|short|6|4'
                and v_txt2 = 'received_with_issues' and v_n2 = 6;
      detail := format('store=%s counter ok=%s result=%s signal=%s shipment=%s after found=%s', v_n, v_ok, v_r, v_txt, v_txt2, v_n2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R5 the missing units were already put back by "Намерено": a correction up does not
  -- add them a second time (returned 0, the rest is logged as not_returned).
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship, 1);
    select id into v_sig from public.delivery_signals where shipment_id = v_ship;
    perform public.resolve_signal(v_sig, v_admin, 'found', 'TEST');
    v_r := pg_temp.rc_correct(v_admin, v_ship, 6);
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    select (details ->> 'returned') || '|' || (details ->> 'not_returned') into v_txt
      from public.delivery_events where shipment_id = v_ship and type = 'receipt_corrected';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R5 after found: correcting up adds nothing twice';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 6 and v_ok and (v_r ->> 'returned')::int = 0 and v_txt = '0|5';
      detail := format('store=%s counter ok=%s result=%s log=%s', v_n, v_ok, v_r, v_txt);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R6 refusals: a seller, no reason, same numbers, more than sent, not accepted yet.
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    begin perform pg_temp.rc_correct(v_admin, v_ship, 5); v_err := 'no error';
    exception when others then v_err := sqlerrm; end;
    perform pg_temp.rc_accept(v_admin, v_ship, 1);
    begin perform pg_temp.rc_correct(v_seller, v_ship, 5); v_err2 := 'no error';
    exception when others then v_err2 := sqlerrm; end;
    begin perform pg_temp.rc_correct(v_admin, v_ship, 5, '  '); v_err3 := 'no error';
    exception when others then v_err3 := sqlerrm; end;
    begin perform pg_temp.rc_correct(v_admin, v_ship, 1); v_err4 := 'no error';
    exception when others then v_err4 := sqlerrm; end;
    begin perform pg_temp.rc_correct(v_admin, v_ship, 7); v_err5 := 'no error';
    exception when others then v_err5 := sqlerrm; end;
    v_n := pg_temp.rc_stock(v_p, v_sa);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R6 refusals: not accepted, seller, no reason, no change, more than sent';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Пратка П-% още не е приета от обекта%'
                and v_err2 = 'Само администратор може да поправя приемане'
                and v_err3 like 'Напишете защо поправяте%'
                and v_err4 like 'Няма промяна%'
                and v_err5 like 'Получени 7 бр. от „TEST deliveries“, а са изпратени 6 бр.'
                and v_n = 1;
      detail := format('sent=%s | seller=%s | no note=%s | same=%s | more=%s | store=%s', v_err, v_err2, v_err3, v_err4, v_err5, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R7 without a correction, "Намерено" works as before: all taken units come back.
  begin
    v_x := pg_temp.rc_delivery(v_admin, v_sa, v_sb); v_p := (v_x ->> 'product')::uuid;
    v_ship := pg_temp.rc_send(v_admin, v_sa);
    perform pg_temp.rc_accept(v_admin, v_ship, 2);
    select id into v_sig from public.delivery_signals where shipment_id = v_ship;
    perform public.resolve_signal(v_sig, v_admin, 'found', 'TEST');
    v_n := pg_temp.rc_stock(v_p, v_sa);
    v_ok := pg_temp.rc_counter_ok(v_p);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R7 found without a correction: as before';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 6 and v_ok;
      detail := format('store=%s counter ok=%s', v_n, v_ok);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R8 only service_role may call the new functions; the new values are allowed.
  test := 'R8 grants and constraints';
  passed := has_function_privilege('service_role', 'public.correct_store_receipt(uuid, uuid, jsonb, text)', 'EXECUTE')
            and not has_function_privilege('anon', 'public.correct_store_receipt(uuid, uuid, jsonb, text)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.correct_store_receipt(uuid, uuid, jsonb, text)', 'EXECUTE')
            and not has_function_privilege('anon', 'public._shipment_units_out(uuid, uuid, uuid)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public._shipment_units_out(uuid, uuid, uuid)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.resolve_signal(uuid, uuid, text, text)', 'EXECUTE')
            and pg_get_constraintdef((select oid from pg_constraint where conname = 'delivery_signals_resolution_check')) like '%recounted%'
            and pg_get_constraintdef((select oid from pg_constraint where conname = 'delivery_events_type_check')) like '%receipt_corrected%';
  detail := '';
  return next;
end $$;

select * from pg_temp.rc_tests();
