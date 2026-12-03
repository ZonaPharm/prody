-- Tests for migration 20261204_courier_handover (how a courier trip reaches the courier,
-- and what a store takes from the courier at delivery). Needs 20261203_courier_trips.
--
-- Run against STAGING only, after the migration. Synthetic products named 'TEST courier';
-- every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Every row should read passed = true (7 rows).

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

create or replace function pg_temp.ch_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_seller uuid; v_wh uuid; v_sa uuid; v_sb uuid;
  v_x jsonb; v_j jsonb; v_trip uuid; v_ship uuid;
  v_n int; v_txt text; v_txt2 text;
  v_err text; v_err2 text; v_err3 text; v_err4 text; v_err5 text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  -- A seller and their store (v_sb); v_sa is another store.
  select u.id, u.store_id into v_seller, v_sb from public.users u join public.stores s on s.id = u.store_id
  where u.role = 'seller' and u.is_active is not false and s.is_active and not coalesce(s.is_warehouse, false)
  order by (u.email = 'test@test.blv.bg') desc, u.created_at limit 1;
  select id into v_sa from public.stores where is_active and not coalesce(is_warehouse, false) and id <> v_sb order by name limit 1;

  test := 'H0 fixtures: admin, warehouse, two stores, a seller of the second';
  passed := v_admin is not null and v_wh is not null and v_sa is not null and v_sb is not null and v_seller is not null;
  detail := format('admin=%s wh=%s sa=%s sb=%s seller(sb)=%s', v_admin, v_wh, v_sa, v_sb, v_seller);
  return next;

  -- H1 handover: drop-off at an office or pickup; who, when; checked.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 2);
    v_trip := (v_x ->> 'trip')::uuid;
    perform public.set_trip_handover(v_trip, v_admin, 'dropoff', v_admin, current_date + 1, '10:00', '12:00', '1234', 'Еконт Офис Център');
    select handover_mode || '|' || handover_office_name || '|' || handover_from::text || '-' || handover_to::text || '|' || (handover_user_id = v_admin)::text
      into v_txt from public.trips where id = v_trip;
    perform public.set_trip_handover(v_trip, v_admin, 'pickup', v_admin, current_date + 1, '13:00', '17:00', '1234', 'забрави');
    select handover_mode || '|' || coalesce(handover_office_name, 'no office') into v_txt2 from public.trips where id = v_trip;
    begin perform public.set_trip_handover(v_trip, v_admin, 'fly', null, null, null, null, null, null); exception when others then v_err := sqlerrm; end;
    begin perform public.set_trip_handover(v_trip, v_admin, 'pickup', null, null, '17:00', '13:00', null, null); exception when others then v_err2 := sqlerrm; end;
    select count(*) into v_n from public.delivery_events where trip_id = v_trip and type = 'handover_set';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'H1 set_trip_handover';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'dropoff|Еконт Офис Център|10:00:00-12:00:00|true' and v_txt2 = 'pickup|no office'
                and v_err = 'Непознат начин на предаване: fly' and v_err2 = 'Часът „от“ трябва да е преди часа „до“' and v_n = 2;
      detail := format('dropoff=%s pickup=%s unknown=%s hours=%s events=%s', v_txt, v_txt2, v_err, v_err2, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- H2 handover: not for our own driver, not after leaving.
  begin
    v_j := public.add_office_stock(null, v_sa, v_admin, pg_temp.ct_line(pg_temp.ct_product(v_wh, 5), 1));
    begin perform public.set_trip_handover((v_j ->> 'trip_id')::uuid, v_admin, 'pickup', null, null, null, null, null, null);
    exception when others then v_err := sqlerrm; end;
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 2);
    perform public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    begin perform public.set_trip_handover((v_x ->> 'trip')::uuid, v_admin, 'pickup', null, null, null, null, null, null);
    exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'H2 handover only on an open courier trip';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Курс К-% е с наш шофьор: няма предаване на куриер' and v_err2 like 'Курс К-% не се променя: той е тръгнал';
      detail := format('own driver=%s departed=%s', v_err, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- H3 pickup request number is kept.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sa, 2);
    perform public.set_trip_pickup_request((v_x ->> 'trip')::uuid, v_admin, '2026120000000068');
    select pickup_request_id into v_txt from public.trips where id = (v_x ->> 'trip')::uuid;
    select count(*) into v_n from public.delivery_events where trip_id = (v_x ->> 'trip')::uuid and type = 'pickup_requested';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'H3 set_trip_pickup_request';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '2026120000000068' and v_n = 1;
      detail := format('request=%s events=%s', v_txt, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- H4 collect: needs a destination; checked; cleared by an empty note.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sb, 2);
    v_ship := (v_x ->> 'ship')::uuid;
    begin perform public.set_shipment_collect(v_ship, v_admin, 'Кашон от доставчик', null); exception when others then v_err := sqlerrm; end;
    perform public.set_shipment_collect(v_ship, v_admin, '  Кашон от доставчик  ', v_wh);
    select collect_note || '|' || (collect_to_store_id = v_wh)::text into v_txt from public.shipments where id = v_ship;
    perform public.set_shipment_collect(v_ship, v_admin, '', v_wh);
    select coalesce(collect_note, 'none') || '|' || coalesce(collect_to_store_id::text, 'none') into v_txt2 from public.shipments where id = v_ship;
    v_j := public.add_office_stock(null, v_sa, v_admin, pg_temp.ct_line(pg_temp.ct_product(v_wh, 5), 1));
    begin perform public.set_shipment_collect((v_j ->> 'shipment_id')::uuid, v_admin, 'x', v_wh); exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'H4 set_shipment_collect';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = 'Изберете къде отива взетото' and v_txt = 'Кашон от доставчик|true' and v_txt2 = 'none|none'
                and v_err2 like 'Пратка П-% е с наш шофьор: няма какво да се взема от куриер';
      detail := format('no place=%s saved=%s cleared=%s own driver=%s', v_err, v_txt, v_txt2, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- H5 the store ticks "Взех го" after sending; another store cannot; twice is harmless;
  -- after it the note does not change.
  begin
    v_x := pg_temp.ct_trip(v_admin, v_wh, v_sb, 2);
    v_ship := (v_x ->> 'ship')::uuid;
    perform public.set_shipment_collect(v_ship, v_admin, 'Връщане от клиент', v_wh);
    begin perform public.mark_shipment_collected(v_ship, v_seller); exception when others then v_err := sqlerrm; end;
    perform public.send_trip((v_x ->> 'trip')::uuid, v_admin);
    update public.users set store_id = v_sa where id = v_seller;
    begin perform public.mark_shipment_collected(v_ship, v_seller); exception when others then v_err2 := sqlerrm; end;
    update public.users set store_id = v_sb where id = v_seller;
    v_j := public.mark_shipment_collected(v_ship, v_seller);
    v_txt := v_j ->> 'collected';
    v_txt2 := public.mark_shipment_collected(v_ship, v_seller) ->> 'collected';
    begin perform public.set_shipment_collect(v_ship, v_admin, 'друго', v_wh); exception when others then v_err3 := sqlerrm; end;
    select count(*) into v_n from public.shipments where id = v_ship and collect_done_by = v_seller and collect_done_at is not null;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'H5 mark_shipment_collected';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Пратка П-% още не е изпратена' and v_err2 like 'Само обект % или администратор може да отбележи взетото от куриера'
                and v_txt = 'true' and v_txt2 = 'false' and v_err3 like 'При пратка П-% вече е взето от куриера: не се променя' and v_n = 1;
      detail := format('before send=%s other store=%s first=%s second=%s change after=%s done=%s', v_err, v_err2, v_txt, v_txt2, v_err3, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'H6 nothing left behind';
  select count(*) into v_n from public.products where name = 'TEST courier';
  passed := v_n = 0;
  detail := format('test products=%s', v_n);
  return next;
end $$;

select * from pg_temp.ch_tests();
