-- Tests for migration 20261203_courier_trips (trips with a courier: waybills, stock
-- "при куриера", arrival by the courier or by the store's checklist).
--
-- Run against STAGING only (SQL Editor or psql on ruhhsixmqusnpiajkbxe), after the
-- migration. Self-contained like the other delivery tests: synthetic products named
-- 'TEST courier', every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Every row should read passed = true.

-- A product with p_qty units in Офис at cost 2 (no delivery). Returns its id.
create or replace function pg_temp.ct_product(p_wh uuid, p_qty int)
returns uuid language plpgsql as $$
declare v_p uuid;
begin
  insert into public.products (name, status, price, quantity_on_hand, needs_label)
  values ('TEST courier', 'inactive', 5, p_qty, false) returning id into v_p;
  insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
  values (v_p, p_wh, p_qty, 2, now() - interval '1 day');
  return v_p;
end $$;

-- [{product_id, qty}] for one product.
create or replace function pg_temp.ct_line(p_product uuid, p_qty int)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('product_id', p_product, 'qty', p_qty)) $$;

-- Pack every line of a shipment as it is.
create or replace function pg_temp.ct_pack(p_admin uuid, p_ship uuid)
returns jsonb language sql as $$
  select public.pack_shipment_checked(p_ship, p_admin,
    (select jsonb_agg(jsonb_build_object('line_id', id, 'qty', qty)) from public.shipment_lines where shipment_id = p_ship),
    1, '[]'::jsonb) $$;

-- Units of a product in a store's batches.
create or replace function pg_temp.ct_stock(p_product uuid, p_store uuid)
returns int language sql as $$
  select coalesce(sum(quantity_remaining), 0)::int from public.stock_batches where product_id = p_product and store_id = p_store $$;

-- A packed courier trip (Еконт) with one shipment of p_qty units of a new product to
-- the store, waybill 1050012345. Returns {trip, ship, product}.
create or replace function pg_temp.ct_trip(p_admin uuid, p_wh uuid, p_store uuid, p_qty int)
returns jsonb language plpgsql as $$
declare v_p uuid; v_j jsonb; v_trip uuid; v_ship uuid;
begin
  v_p := pg_temp.ct_product(p_wh, 10);
  v_j := public.add_office_stock(null, p_store, p_admin, pg_temp.ct_line(v_p, p_qty));
  v_trip := (v_j ->> 'trip_id')::uuid;
  v_ship := (v_j ->> 'shipment_id')::uuid;
  perform public.set_trip_carrier(v_trip, p_admin, 'econt');
  perform pg_temp.ct_pack(p_admin, v_ship);
  perform public.set_shipment_waybill(v_ship, p_admin, '1050012345', 6.50);
  return jsonb_build_object('trip', v_trip, 'ship', v_ship, 'product', v_p);
end $$;

create or replace function pg_temp.ct_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_seller uuid; v_wh uuid; v_sa uuid; v_sb uuid; v_tr uuid;
  v_p uuid; v_x jsonb; v_j jsonb; v_j2 jsonb; v_trip uuid; v_ship uuid; v_line uuid;
  v_n int; v_n2 int; v_n3 int; v_n4 int; v_txt text; v_txt2 text; v_txt3 text;
  v_err text; v_err2 text; v_err3 text; v_err4 text; v_err5 text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  select id into v_sa from public.stores where is_active and not coalesce(is_warehouse, false) order by name limit 1;
  select id into v_sb from public.stores where is_active and not coalesce(is_warehouse, false) and id <> v_sa order by name limit 1;
  select id into v_tr from public.stores where is_transit;

  test := 'C0 fixtures: admin, warehouse, two stores, "При куриера"';
  passed := v_admin is not null and v_wh is not null and v_sa is not null and v_sb is not null and v_tr is not null;
  detail := format('admin=%s wh=%s sa=%s sb=%s transit=%s', v_admin, v_wh, v_sa, v_sb, v_tr);
  return next;

  -- C1 the hidden place: inactive, not a warehouse, cannot be switched on; old shipments
  -- that were sent count as arrived.
  begin
    select is_active::text || '|' || coalesce(is_warehouse, false)::text into v_txt from public.stores where id = v_tr;
    begin update public.stores set is_active = true where id = v_tr; exception when others then v_err := sqlerrm; end;
    select count(*) into v_n from public.shipments where sent_at is not null and arrived_at is null
      and trip_id in (select id from public.trips where carrier is null);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C1 "При куриера" is hidden and stays hidden';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'false|false' and v_err like '%stores_transit_check%' and v_n = 0;
      detail := format('active|warehouse=%s switch on=%s own-driver sent without arrival=%s', v_txt, v_err, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C2 who carries: an open trip takes a courier and back; an unknown one is refused;
  -- a trip that has left does not change.
  begin
    v_p := pg_temp.ct_product(v_wh, 10);
    v_j := public.add_office_stock(null, v_sa, v_admin, pg_temp.ct_line(v_p, 2));
    v_trip := (v_j ->> 'trip_id')::uuid;
    update public.trips set planned_driver_id = v_admin where id = v_trip;
    perform public.set_trip_carrier(v_trip, v_admin, 'speedy');
    perform public.set_trip_carrier(v_trip, v_admin, 'speedy');
    select coalesce(carrier, 'null') || '/' || coalesce(planned_driver_id::text, 'nodriver') into v_txt from public.trips where id = v_trip;
    begin perform public.set_trip_carrier(v_trip, v_admin, 'dhl'); exception when others then v_err := sqlerrm; end;
    perform public.set_trip_carrier(v_trip, v_admin, '');
    select coalesce(carrier, 'null') into v_txt2 from public.trips where id = v_trip;
    select count(*) into v_n from public.delivery_events where trip_id = v_trip and type = 'carrier_set';
    perform pg_temp.ct_pack(v_admin, (v_j ->> 'shipment_id')::uuid);
    perform public.send_trip(v_trip, v_admin);
    begin perform public.set_trip_carrier(v_trip, v_admin, 'econt'); exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C2 set_trip_carrier';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'speedy/nodriver' and v_err = 'Непознат куриер: dhl' and v_txt2 = 'null' and v_n = 2
                and v_err2 like 'Курс К-% не се променя: той е тръгнал';
      detail := format('set=%s unknown=%s cleared=%s events=%s departed=%s', v_txt, v_err, v_txt2, v_n, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C3 waybill rules: needed to send; only on a courier trip; bad number and negative
  -- price refused.
  begin
    v_p := pg_temp.ct_product(v_wh, 10);
    v_j := public.add_office_stock(null, v_sa, v_admin, pg_temp.ct_line(v_p, 2));
    v_trip := (v_j ->> 'trip_id')::uuid;
    v_ship := (v_j ->> 'shipment_id')::uuid;
    begin perform public.set_shipment_waybill(v_ship, v_admin, '123', null); exception when others then v_err := sqlerrm; end;
    perform public.set_trip_carrier(v_trip, v_admin, 'econt');
    perform pg_temp.ct_pack(v_admin, v_ship);
    begin perform public.send_trip(v_trip, v_admin); exception when others then v_err2 := sqlerrm; end;
    begin perform public.set_shipment_waybill(v_ship, v_admin, '12 34', null); exception when others then v_err3 := sqlerrm; end;
    begin perform public.set_shipment_waybill(v_ship, v_admin, '1234', -1); exception when others then v_err4 := sqlerrm; end;
    perform public.set_shipment_waybill(v_ship, v_admin, ' 1050012345 ', 6.5);
    select waybill_number || '|' || carrier_price into v_txt from public.shipments where id = v_ship;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C3 waybill: needed, checked, trimmed';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Пратка П-% е с наш шофьор: няма товарителница'
                and v_err2 like 'Пратка П-% за % няма товарителница'
                and v_err3 like 'Номерът на товарителницата може да има само%'
                and v_err4 = 'Цената на товарителницата не може да е отрицателна'
                and v_txt = '1050012345|6.50';
      detail := format('own driver=%s | no waybill=%s | bad=%s | negative=%s | saved=%s', v_err, v_err2, v_err3, v_err4, v_txt);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C4 sent with a courier: the stock leaves Офис and waits "при куриера", tagged with
  -- its shipment; the store has none yet; the product total is the same.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 4);
    v_p := (v_x ->> 'product')::uuid;
    v_ship := (v_x ->> 'ship')::uuid;
    v_j := public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    v_n := pg_temp.ct_stock(v_p, v_wh);
    v_n2 := pg_temp.ct_stock(v_p, v_tr);
    v_n3 := pg_temp.ct_stock(v_p, v_sa);
    select count(*) into v_n4 from public.stock_batches
    where product_id = v_p and store_id = v_tr and transit_shipment_id = v_ship and quantity_remaining = 4;
    select status || '|' || coalesce(arrived_at::text, 'null') || '|' || carrier into v_txt from public.shipments where id = v_ship;
    select quantity_on_hand::text into v_txt2 from public.products where id = v_p;
    select (details ->> 'carrier') || '|' || (details ->> 'waybill') into v_txt3
    from public.delivery_events where shipment_id = v_ship and type = 'sent';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C4 send_trip with a courier: stock "при куриера"';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 6 and v_n2 = 4 and v_n3 = 0 and v_n4 = 1 and v_txt = 'sent|null|econt' and v_txt2 = '10'
                and v_txt3 = 'econt|1050012345' and v_j ->> 'carrier' = 'econt';
      detail := format('office=%s transit=%s store=%s tagged=%s shipment=%s total=%s event=%s result=%s',
                       v_n, v_n2, v_n3, v_n4, v_txt, v_txt2, v_txt3, v_j);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C5 the courier delivered it ("Получена"): the stock moves into the store at the
  -- same cost and sells there; a second report changes nothing; the store still checks.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 4);
    v_p := (v_x ->> 'product')::uuid;
    v_ship := (v_x ->> 'ship')::uuid;
    perform public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    v_j := public.mark_shipment_arrived(v_ship, v_admin, 'courier');
    v_j2 := public.mark_shipment_arrived(v_ship, v_admin, 'courier');
    v_n := pg_temp.ct_stock(v_p, v_tr);
    v_n2 := pg_temp.ct_stock(v_p, v_sa);
    select status || '|' || arrival_source || '|' || (arrived_at is not null) into v_txt from public.shipments where id = v_ship;
    select string_agg(distinct unit_cost::text, ',') into v_txt2 from public.stock_batches
    where product_id = v_p and store_id = v_sa;
    select count(*) into v_n3 from public.delivery_events where shipment_id = v_ship and type = 'arrived';
    -- the sale works on it at once
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_group_id)
      values (v_p, v_sa, v_admin, 1, 5, gen_random_uuid()) returning id into v_line;
    perform public.sell_from_batches(v_p, v_sa, 1, 5, v_line, v_admin);
    v_n4 := pg_temp.ct_stock(v_p, v_sa);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C5 mark_shipment_arrived: into the store, once';
    if sqlerrm = 'ROLLBACK' then
      passed := (v_j ->> 'arrived')::boolean and (v_j ->> 'units')::int = 4 and not (v_j2 ->> 'arrived')::boolean
                and v_n = 0 and v_n2 = 4 and v_txt = 'sent|courier|true' and v_txt2 = '2.00' and v_n3 = 1 and v_n4 = 3;
      detail := format('first=%s second=%s transit=%s store=%s shipment=%s cost=%s events=%s after sale=%s',
                       v_j, v_j2, v_n, v_n2, v_txt, v_txt2, v_n3, v_n4);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C6 the store ticks its checklist before the courier's report: that is the arrival
  -- (source 'store'), then the shortfall leaves the store as for any shipment.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 4);
    v_p := (v_x ->> 'product')::uuid;
    v_ship := (v_x ->> 'ship')::uuid;
    perform public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    select id into v_line from public.shipment_lines where shipment_id = v_ship;
    v_j := public.confirm_shipment(v_ship, v_admin,
             jsonb_build_array(jsonb_build_object('line_id', v_line, 'received_qty', 3, 'reason', 'damaged')));
    v_n := pg_temp.ct_stock(v_p, v_tr);
    v_n2 := pg_temp.ct_stock(v_p, v_sa);
    select status || '|' || arrival_source into v_txt from public.shipments where id = v_ship;
    select status into v_txt2 from public.trips where id = (v_x ->> 'trip')::uuid;
    select quantity_on_hand::text into v_txt3 from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C6 confirm_shipment on a shipment "при куриера"';
    if sqlerrm = 'ROLLBACK' then
      passed := v_j ->> 'status' = 'received_with_issues' and (v_j ->> 'removed')::int = 1
                and v_n = 0 and v_n2 = 3 and v_txt = 'received_with_issues|store' and v_txt2 = 'completed' and v_txt3 = '9';
      detail := format('result=%s transit=%s store=%s shipment=%s trip=%s total=%s', v_j, v_n, v_n2, v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C7 our own driver, as before: the stock is in the store from sending, arrived at once;
  -- "the courier delivered it" is refused.
  begin
    v_p := pg_temp.ct_product(v_wh, 10);
    v_j := public.add_office_stock(null, v_sa, v_admin, pg_temp.ct_line(v_p, 3));
    v_ship := (v_j ->> 'shipment_id')::uuid;
    perform pg_temp.ct_pack(v_admin, v_ship);
    perform public.send_trip((v_j ->> 'trip_id')::uuid, v_admin);
    v_n := pg_temp.ct_stock(v_p, v_sa);
    v_n2 := pg_temp.ct_stock(v_p, v_tr);
    select arrival_source || '|' || (arrived_at = sent_at) into v_txt from public.shipments where id = v_ship;
    begin perform public.mark_shipment_arrived(v_ship, v_admin, 'admin'); exception when others then v_err := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C7 own driver unchanged';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 3 and v_n2 = 0 and v_txt = 'send|true' and v_err like 'Пратка П-% е с наш шофьор: тя е в магазина от тръгването';
      detail := format('store=%s transit=%s arrival=%s mark=%s', v_n, v_n2, v_txt, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C8 after sending the waybill can be corrected but not removed; after arrival it
  -- does not change; a delivery on the road cannot be cancelled, and once the store has
  -- accepted, "При куриера" is not among the places to take units back from.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 4);
    v_ship := (v_x ->> 'ship')::uuid;
    perform public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    perform public.set_shipment_waybill(v_ship, v_admin, '1050099999', 7);
    select waybill_number into v_txt from public.shipments where id = v_ship;
    begin perform public.set_shipment_waybill(v_ship, v_admin, '', null); exception when others then v_err := sqlerrm; end;
    perform public.mark_shipment_arrived(v_ship, v_admin, 'admin');
    begin perform public.set_shipment_waybill(v_ship, v_admin, '1', null); exception when others then v_err2 := sqlerrm; end;
    begin perform public.mark_shipment_arrived(v_ship, v_admin, 'store'); exception when others then v_err3 := sqlerrm; end;
    -- net movements per place of this shipment: transit 0, store +4
    select string_agg(s.is_transit::text || ':' || x.q, ',' order by s.is_transit) into v_txt2
    from (select m.store_id, sum(m.quantity) q from public.stock_movements m
          where m.shipment_id = v_ship group by m.store_id having sum(m.quantity) <> 0) x
    join public.stores s on s.id = x.store_id
    where s.id <> v_wh;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C8 waybill after sending; movements net out of "При куриера"';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '1050099999' and v_err like 'Пратка П-% е изпратена: товарителницата може да се поправи, но не и да се махне'
                and v_err2 like 'Пратка П-% вече е получена: товарителницата не се променя'
                and v_err3 = 'Непознат начин на получаване: store' and v_txt2 = 'false:4';
      detail := format('corrected=%s clear=%s after arrival=%s source=%s net=%s', v_txt, v_err, v_err2, v_err3, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C9 a delivery line on a courier trip: plan shipped counts at sending; the delivery
  -- cannot be cancelled while it is "при куриера"; after the store accepts, the cancel
  -- preview sees the units in the store only.
  begin
    v_p := null;
    insert into public.products (name, status, price, quantity_on_hand, needs_label)
    values ('TEST courier', 'inactive', 1, 0, false) returning id into v_p;
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('notes', 'TEST courier', 'items', jsonb_build_array(
      jsonb_build_object('key', 1, 'product_id', v_p, 'quantity', 5, 'unit_cost', 2, 'needs_label', false,
                         'plan', jsonb_build_array(jsonb_build_object('store_id', v_sa, 'planned_qty', 5))))));
    perform public.save_delivery((v_j ->> 'id')::uuid, v_admin);
    perform public.receive_delivery_checked((v_j ->> 'id')::uuid, v_admin,
      jsonb_build_array(jsonb_build_object('item_id', (v_j -> 'items' -> 0 ->> 'id')::uuid, 'qty', 5)), '[]'::jsonb);
    v_trip := (public.create_trip(v_admin, array[v_sa], null) ->> 'trip_id')::uuid;
    v_ship := (select id from public.shipments where trip_id = v_trip and store_id = v_sa);
    perform public.set_trip_carrier(v_trip, v_admin, 'pigeon');
    perform pg_temp.ct_pack(v_admin, v_ship);
    perform public.set_shipment_waybill(v_ship, v_admin, 'PX-77', null);
    perform public.send_trip(v_trip, v_admin);
    select shipped_qty into v_n from public.delivery_item_plan where delivery_item_id = (v_j -> 'items' -> 0 ->> 'id')::uuid;
    v_n2 := pg_temp.ct_stock(v_p, v_tr);
    begin perform public.cancel_delivery((v_j ->> 'id')::uuid, v_admin, 'TEST', false); exception when others then v_err := sqlerrm; end;
    select id into v_line from public.shipment_lines where shipment_id = v_ship;
    perform public.confirm_shipment(v_ship, v_admin, jsonb_build_array(jsonb_build_object('line_id', v_line, 'received_qty', 5)));
    select string_agg(store_name || ':' || to_take, ',') into v_txt from public.cancel_delivery_preview((v_j ->> 'id')::uuid);
    select name into v_txt2 from public.stores where id = v_sa;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C9 a delivery line with a courier';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 5 and v_n2 = 5 and v_err like 'Пратка П-% до % е на път и още не е приета.%' and v_txt = v_txt2 || ':5';
      detail := format('plan shipped=%s transit=%s cancel on the road=%s preview=%s', v_n, v_n2, v_err, v_txt);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'C10 nothing left behind';
  select count(*) into v_n from public.products where name = 'TEST courier';
  select count(*) into v_n2 from public.stock_batches where store_id = v_tr and quantity_remaining > 0
    and transit_shipment_id not in (select id from public.shipments where status = 'sent' and arrived_at is null);
  passed := v_n = 0 and v_n2 = 0;
  detail := format('test products=%s stray transit batches=%s', v_n, v_n2);
  return next;
end $$;

select * from pg_temp.ct_tests();
