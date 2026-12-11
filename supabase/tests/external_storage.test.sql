-- Tests for migration 20261225_external_storage (външен склад: no sales there, Офис
-- people and drivers accept its shipments).
--
-- Run against STAGING only, after the migration. Self-contained: a synthetic product
-- 'TEST external storage' and a synthetic store '__TEST външен склад__'; every scenario
-- ends by raising 'ROLLBACK', so nothing stays. Every row should read passed = true.

create or replace function pg_temp.xs_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_wh uuid; v_shop uuid; v_ext uuid; v_office uuid; v_seller uuid;
  v_p uuid; v_j jsonb; v_d uuid; v_i uuid; v_trip uuid; v_ship uuid; v_r jsonb;
  v_n int; v_err text; v_err2 text; v_status text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  select id into v_shop from public.stores where is_active and not coalesce(is_warehouse, false)
    and not is_external_storage order by name limit 1;
  select id into v_seller from public.users where role <> 'admin' and is_active is not false
    order by created_at limit 1;

  test := 'X0 fixtures: admin, warehouse, a store, a non-admin user';
  passed := v_admin is not null and v_wh is not null and v_shop is not null and v_seller is not null;
  detail := '';
  return next;

  -- X1 the flag: default false; never together with the warehouse.
  begin
    insert into public.stores (name, is_active) values ('__TEST външен склад__', true) returning id into v_ext;
    v_n := (select count(*) from public.stores where id = v_ext and not is_external_storage);
    begin update public.stores set is_external_storage = true where id = v_wh; v_err := 'no error';
    exception when others then v_err := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'X1 new store is not external; Офис cannot be one';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_err like '%stores_external_storage_check%';
      detail := format('default ok=%s | warehouse=%s', v_n, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- X2 no sale at a външен склад; a normal store still sells.
  begin
    insert into public.stores (name, is_active, is_external_storage) values ('__TEST външен склад__', true, true) returning id into v_ext;
    insert into public.products (name, status, price, quantity_on_hand) values ('TEST external storage', 'inactive', 1, 0) returning id into v_p;
    begin
      insert into public.sales (product_id, store_id, sold_by, quantity, sale_price) values (v_p, v_ext, v_admin, 1, 1);
      v_err := 'no error';
    exception when others then v_err := sqlerrm; end;
    begin
      insert into public.sales (product_id, store_id, sold_by, quantity, sale_price) values (v_p, v_shop, v_admin, 1, 1);
      v_err2 := 'ok';
    exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'X2 sales: refused at the external storage, fine in a store';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '__TEST външен склад__ е външен склад: там не се записват продажби' and v_err2 = 'ok';
      detail := format('external=%s | store=%s', v_err, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- X3 a shipment to the external storage: a plain seller of another store may not accept
  -- it, an Офис person may; stock stays there at cost; the trip completes.
  begin
    insert into public.stores (name, is_active, is_external_storage) values ('__TEST външен склад__', true, true) returning id into v_ext;
    insert into public.products (name, status, price, quantity_on_hand, needs_label)
      values ('TEST external storage', 'inactive', 1, 0, true) returning id into v_p;
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('notes', 'TEST external storage', 'items', jsonb_build_array(
      jsonb_build_object('key', 1, 'product_id', v_p, 'quantity', 10, 'unit_cost', 2, 'needs_label', true,
                         'plan', jsonb_build_array(jsonb_build_object('store_id', v_ext, 'planned_qty', 6))))));
    v_d := (v_j ->> 'id')::uuid;
    v_i := (v_j -> 'items' -> 0 ->> 'id')::uuid;
    perform public.save_delivery(v_d, v_admin);
    perform public.receive_delivery_checked(v_d, v_admin, jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 10)), '[]'::jsonb);
    perform public.label_items_checked(v_admin,
      jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 6,
        'split', jsonb_build_array(jsonb_build_object('store_id', v_ext, 'qty', 6)))), '[]'::jsonb);
    v_trip := (public.create_trip(v_admin, array[v_ext], null) ->> 'trip_id')::uuid;
    select id into v_ship from public.shipments where trip_id = v_trip and store_id = v_ext;
    perform public.pack_shipment_checked(v_ship, v_admin,
      (select jsonb_agg(jsonb_build_object('line_id', id, 'qty', qty)) from public.shipment_lines where shipment_id = v_ship),
      1, '[]'::jsonb);
    perform public.send_trip(v_trip, v_admin);

    -- A seller of another store: refused.
    update public.users set roles = array['seller'], store_id = v_shop where id = v_seller;
    begin
      perform public.confirm_shipment(v_ship, v_seller,
        (select jsonb_agg(jsonb_build_object('line_id', id, 'received_qty', qty)) from public.shipment_lines where shipment_id = v_ship));
      v_err := 'no error';
    exception when others then v_err := sqlerrm; end;

    -- The same person as Офис: accepted.
    update public.users set roles = array['office'], store_id = v_wh where id = v_seller;
    v_r := public.confirm_shipment(v_ship, v_seller,
      (select jsonb_agg(jsonb_build_object('line_id', id, 'received_qty', qty)) from public.shipment_lines where shipment_id = v_ship));
    v_n := (select coalesce(sum(quantity_remaining), 0)::int from public.stock_batches where product_id = v_p and store_id = v_ext);
    v_status := (select status from public.trips where id = v_trip);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'X3 shipment to external storage: Офис accepts, a seller elsewhere cannot';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Само обект __TEST външен склад__ или администратор може да потвърди пратка П-%'
                and v_r ->> 'status' = 'received' and v_n = 6 and v_status = 'completed';
      detail := format('seller=%s | office=%s | stock=%s | trip=%s', v_err, v_r, v_n, v_status);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- X4 a normal store: an Офис person still cannot accept for it (unchanged rule).
  begin
    insert into public.products (name, status, price, quantity_on_hand, needs_label)
      values ('TEST external storage', 'inactive', 1, 0, true) returning id into v_p;
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('notes', 'TEST external storage', 'items', jsonb_build_array(
      jsonb_build_object('key', 1, 'product_id', v_p, 'quantity', 4, 'unit_cost', 2, 'needs_label', true,
                         'plan', jsonb_build_array(jsonb_build_object('store_id', v_shop, 'planned_qty', 4))))));
    v_d := (v_j ->> 'id')::uuid;
    v_i := (v_j -> 'items' -> 0 ->> 'id')::uuid;
    perform public.save_delivery(v_d, v_admin);
    perform public.receive_delivery_checked(v_d, v_admin, jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 4)), '[]'::jsonb);
    perform public.label_items_checked(v_admin,
      jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 4,
        'split', jsonb_build_array(jsonb_build_object('store_id', v_shop, 'qty', 4)))), '[]'::jsonb);
    v_trip := (public.create_trip(v_admin, array[v_shop], null) ->> 'trip_id')::uuid;
    select id into v_ship from public.shipments where trip_id = v_trip and store_id = v_shop;
    perform public.pack_shipment_checked(v_ship, v_admin,
      (select jsonb_agg(jsonb_build_object('line_id', id, 'qty', qty)) from public.shipment_lines where shipment_id = v_ship),
      1, '[]'::jsonb);
    perform public.send_trip(v_trip, v_admin);
    update public.users set roles = array['office'], store_id = v_wh where id = v_seller;
    begin
      perform public.confirm_shipment(v_ship, v_seller,
        (select jsonb_agg(jsonb_build_object('line_id', id, 'received_qty', qty)) from public.shipment_lines where shipment_id = v_ship));
      v_err := 'no error';
    exception when others then v_err := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'X4 a normal store: Офис still cannot accept for it';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Само обект % или администратор може да потвърди пратка П-%';
      detail := v_err;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'X5 grants: confirm_shipment service_role only';
  passed := has_function_privilege('service_role', 'public.confirm_shipment(uuid, uuid, jsonb)', 'EXECUTE')
            and not has_function_privilege('anon', 'public.confirm_shipment(uuid, uuid, jsonb)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.confirm_shipment(uuid, uuid, jsonb)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.sales_not_at_external_storage()', 'EXECUTE');
  detail := '';
  return next;
end $$;

select * from pg_temp.xs_tests();
