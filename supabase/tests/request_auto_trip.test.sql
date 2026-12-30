-- Tests for migration 20261222_request_auto_trip (approve_requests and the trigger that
-- keeps store requests in step with their shipment).
--
-- Run against STAGING only (SQL Editor or psql on ruhhsixmqusnpiajkbxe), after the
-- migration. Synthetic products named 'TEST requests'; every scenario ends by raising
-- 'ROLLBACK', so nothing stays. Every row should read passed = true.

-- A product with p_qty units in Офис (no delivery). Returns its id.
create or replace function pg_temp.rq_product(p_wh uuid, p_qty int)
returns uuid language plpgsql as $$
declare v_p uuid;
begin
  insert into public.products (name, status, price, quantity_on_hand, needs_label)
  values ('TEST requests', 'inactive', 5, p_qty, false) returning id into v_p;
  if p_qty > 0 then
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
    values (v_p, p_wh, p_qty, 2, now() - interval '1 day');
  end if;
  return v_p;
end $$;

-- A pending request of a store.
create or replace function pg_temp.rq_request(p_store uuid, p_user uuid, p_product uuid, p_qty int)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.stock_requests (product_id, store_id, requested_by, requested_qty, status)
  values (p_product, p_store, p_user, p_qty, 'pending') returning id into v_id;
  return v_id;
end $$;

-- Pack every line of a shipment as it is.
create or replace function pg_temp.rq_pack(p_admin uuid, p_ship uuid)
returns jsonb language sql as $$
  select public.pack_shipment_checked(p_ship, p_admin,
    (select jsonb_agg(jsonb_build_object('line_id', id, 'qty', qty)) from public.shipment_lines where shipment_id = p_ship),
    1, '[]'::jsonb) $$;

-- status|approved|shipped|received|has shipment of a request.
create or replace function pg_temp.rq_state(p_id uuid)
returns text language sql as $$
  select status || '|' || coalesce(approved_qty::text, '-') || '|' || coalesce(shipped_qty::text, '-')
         || '|' || coalesce(received_qty::text, '-') || '|' || (shipment_id is not null)::text
  from public.stock_requests where id = p_id $$;

create or replace function pg_temp.rq_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_wh uuid; v_sa uuid; v_sb uuid;
  v_p uuid; v_p2 uuid; v_r1 uuid; v_r2 uuid; v_r3 uuid;
  v_j jsonb; v_j2 jsonb; v_trip uuid; v_ship uuid;
  v_n int; v_txt text; v_txt2 text; v_txt3 text; v_txt4 text;
  v_err text; v_err2 text; v_err3 text; v_err4 text; v_err5 text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  select id into v_sa from public.stores where is_active and not coalesce(is_warehouse, false) order by name limit 1;
  select id into v_sb from public.stores where is_active and not coalesce(is_warehouse, false) and id <> v_sa order by name limit 1;

  test := 'R0 fixtures: admin, warehouse, two stores';
  passed := v_admin is not null and v_wh is not null and v_sa is not null and v_sb is not null;
  detail := format('admin=%s wh=%s sa=%s sb=%s', v_admin, v_wh, v_sa, v_sb);
  return next;

  -- R1 everything free, nothing changed: approving makes the trip at once — one shipment
  -- for the store, one line per product (the same product asked twice goes as one line),
  -- every request accepted and linked, with an event naming К-… and П-….
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_p2 := pg_temp.rq_product(v_wh, 4);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 3);
    v_r2 := pg_temp.rq_request(v_sa, v_admin, v_p2, 4);
    v_r3 := pg_temp.rq_request(v_sa, v_admin, v_p, 2);
    v_j := public.approve_requests(array[v_r1, v_r2, v_r3], v_admin, '{}'::jsonb, 'auto');
    v_ship := (v_j ->> 'shipment_id')::uuid;
    select sh.status || '|' || count(sl.id) || '|' || sum(sl.qty) into v_txt
    from public.shipments sh join public.shipment_lines sl on sl.shipment_id = sh.id
    where sh.id = v_ship group by sh.status;
    v_txt2 := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2) || ',' || pg_temp.rq_state(v_r3);
    select count(*) into v_n from public.request_events
    where request_id in (v_r1, v_r2, v_r3) and status = 'accepted' and notes like 'Одобрена: % бр.. Курс К-%, пратка П-%';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R1 all free and unchanged: the trip is made on approval';
    if sqlerrm = 'ROLLBACK' then
      passed := (v_j ->> 'trip_made')::boolean and (v_j ->> 'new_trip')::boolean and v_j ->> 'reason' is null
                and (v_j ->> 'accepted')::int = 3 and v_txt = 'packing|2|9'
                and v_txt2 = 'accepted|3|-|-|true,accepted|4|-|-|true,accepted|2|-|-|true' and v_n = 3;
      detail := format('result=%s shipment=%s requests=%s events=%s', v_j, v_txt, v_txt2, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R2 one product is not free in full: approving accepts, makes no trip, says which.
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_p2 := pg_temp.rq_product(v_wh, 2);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 3);
    v_r2 := pg_temp.rq_request(v_sa, v_admin, v_p2, 5);
    select count(*) into v_n from public.shipments;
    v_j := public.approve_requests(array[v_r1, v_r2], v_admin, '{}'::jsonb, 'auto');
    v_txt := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2);
    select (count(*) - v_n)::text into v_txt2 from public.shipments;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R2 not all free: accepted, no trip, reason short';
    if sqlerrm = 'ROLLBACK' then
      passed := not (v_j ->> 'trip_made')::boolean and v_j ->> 'reason' = 'short'
                and jsonb_array_length(v_j -> 'short') = 1
                and (v_j -> 'short' -> 0 ->> 'want')::int = 5 and (v_j -> 'short' -> 0 ->> 'free')::int = 2
                and v_txt = 'accepted|3|-|-|false,accepted|5|-|-|false' and v_txt2 = '0';
      detail := format('result=%s requests=%s new shipments=%s', v_j, v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R3 the admin changed a number: accepted with the new number, no trip ('changed');
  -- then „Добави в курс“ (mode trip) makes it with the approved numbers; 0 rejects.
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_p2 := pg_temp.rq_product(v_wh, 10);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 6);
    v_r2 := pg_temp.rq_request(v_sa, v_admin, v_p2, 3);
    v_j := public.approve_requests(array[v_r1, v_r2], v_admin, jsonb_build_object(v_r1::text, 4, v_r2::text, 0), 'auto');
    v_txt := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2);
    v_j2 := public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'trip');
    select string_agg(sl.qty::text, ',') into v_txt2 from public.shipment_lines sl where sl.shipment_id = (v_j2 ->> 'shipment_id')::uuid;
    v_txt3 := pg_temp.rq_state(v_r1);
    select notes into v_txt4 from public.request_events where request_id = v_r1 order by created_at desc, id desc limit 1;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R3 changed number: no auto trip; „Добави в курс“ uses the approved number; 0 rejects';
    if sqlerrm = 'ROLLBACK' then
      passed := not (v_j ->> 'trip_made')::boolean and v_j ->> 'reason' = 'changed' and (v_j ->> 'rejected')::int = 1
                and v_txt = 'accepted|4|-|-|false,rejected|0|-|-|false'
                and (v_j2 ->> 'trip_made')::boolean and v_txt2 = '4' and v_txt3 = 'accepted|4|-|-|true'
                and v_txt4 like 'Добавена в курс: 4 бр. (заявени 6). Курс К-%';
      detail := format('approve=%s after=%s | trip=%s lines=%s req=%s event=%s', v_j, v_txt, v_j2, v_txt2, v_txt3, v_txt4);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R4 the store already has a shipment being packed on an open trip: the products go
  -- into that shipment, no new trip.
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_p2 := pg_temp.rq_product(v_wh, 10);
    v_j := public.add_office_stock(null, v_sa, v_admin, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p2, 2);
    v_j2 := public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'auto');
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R4 joins the store''s shipment still being packed';
    if sqlerrm = 'ROLLBACK' then
      passed := (v_j2 ->> 'trip_made')::boolean and not (v_j2 ->> 'new_trip')::boolean
                and v_j2 ->> 'trip_id' = v_j ->> 'trip_id' and v_j2 ->> 'shipment_id' = v_j ->> 'shipment_id';
      detail := format('office=%s request=%s', v_j, v_j2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R5 the requests follow the shipment: sent → in_transit with the shipped number;
  -- the store counts 1 short → that request partial, the other confirmed; after the
  -- admin's receipt correction both are confirmed.
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_p2 := pg_temp.rq_product(v_wh, 10);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 3);
    v_r2 := pg_temp.rq_request(v_sa, v_admin, v_p2, 2);
    v_j := public.approve_requests(array[v_r1, v_r2], v_admin, '{}'::jsonb, 'auto');
    v_trip := (v_j ->> 'trip_id')::uuid;
    v_ship := (v_j ->> 'shipment_id')::uuid;
    perform pg_temp.rq_pack(v_admin, v_ship);
    perform public.send_trip(v_trip, v_admin);
    v_txt := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2);
    perform public.confirm_shipment(v_ship, v_admin,
      (select jsonb_agg(case when sl.product_id = v_p
                             then jsonb_build_object('line_id', sl.id, 'received_qty', 2, 'reason', 'missing')
                             else jsonb_build_object('line_id', sl.id, 'received_qty', sl.qty) end)
       from public.shipment_lines sl where sl.shipment_id = v_ship));
    v_txt2 := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2);
    select string_agg(status, ',' order by status) into v_txt3 from public.request_events
    where request_id = v_r1 and status in ('in_transit', 'partial');
    -- The admin corrects the store's count to the full 3 („Поправи приемането“).
    perform public.correct_store_receipt(v_ship, v_admin,
      (select jsonb_agg(jsonb_build_object('line_id', sl.id, 'received_qty', sl.qty)) from public.shipment_lines sl where sl.shipment_id = v_ship),
      'TEST requests');
    v_txt4 := pg_temp.rq_state(v_r1) || ',' || pg_temp.rq_state(v_r2);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R5 sent → На път, received → Потвърдена / Частична, correction → Потвърдена';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'in_transit|3|3|-|true,in_transit|2|2|-|true'
                and v_txt2 = 'partial|3|3|2|true,confirmed|2|2|2|true'
                and v_txt3 = 'in_transit,partial'
                and v_txt4 = 'confirmed|3|3|3|true,confirmed|2|2|2|true';
      detail := format('sent=%s received=%s events=%s corrected=%s', v_txt, v_txt2, v_txt3, v_txt4);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R6 the shipment is taken off the trip / the trip is cancelled: the request is
  -- „Приета“ again without a shipment and can go into a new trip.
  begin
    v_p := pg_temp.rq_product(v_wh, 10);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 3);
    v_j := public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'auto');
    perform public.cancel_trip((v_j ->> 'trip_id')::uuid, v_admin, 'TEST requests');
    v_txt := pg_temp.rq_state(v_r1);
    v_j2 := public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'trip');
    v_txt2 := pg_temp.rq_state(v_r1);
    select count(*) into v_n from public.request_events where request_id = v_r1 and notes like 'Пратка П-% е отказана%';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R6 cancelled trip: the request waits for a new trip';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'accepted|3|-|-|false' and (v_j2 ->> 'trip_made')::boolean
                and v_j2 ->> 'trip_id' <> v_j ->> 'trip_id' and v_txt2 = 'accepted|3|-|-|true' and v_n = 1;
      detail := format('after cancel=%s again=%s events=%s', v_txt, v_txt2, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R7 refusals: approving twice, two stores at once, already in a trip, „Добави в курс“
  -- for more than Офис has, a bad number.
  begin
    v_p := pg_temp.rq_product(v_wh, 3);
    v_r1 := pg_temp.rq_request(v_sa, v_admin, v_p, 2);
    v_r2 := pg_temp.rq_request(v_sb, v_admin, v_p, 1);
    v_r3 := pg_temp.rq_request(v_sb, v_admin, v_p, 9);
    begin perform public.approve_requests(array[v_r1, v_r2], v_admin, '{}'::jsonb, 'auto'); exception when others then v_err := sqlerrm; end;
    perform public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'auto');
    begin perform public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'auto'); exception when others then v_err2 := sqlerrm; end;
    begin perform public.approve_requests(array[v_r1], v_admin, '{}'::jsonb, 'trip'); exception when others then v_err3 := sqlerrm; end;
    begin perform public.approve_requests(array[v_r3], v_admin, '{}'::jsonb, 'trip'); exception when others then v_err4 := sqlerrm; end;
    begin perform public.approve_requests(array[v_r2], v_admin, jsonb_build_object(v_r2::text, -1), 'auto'); exception when others then v_err5 := sqlerrm; end;
    v_txt := pg_temp.rq_state(v_r3);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'R7 refusals: two stores, twice, already in a trip, more than free, bad number';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = 'Заявките трябва да са за един обект'
                and v_err2 = 'Заявката вече е в курс'
                and v_err3 = 'Заявката вече е в курс'
                and v_err4 = 'Няма толкова „TEST requests“ в Офис: искате 9 бр., свободни 1 бр.'
                and v_err5 = 'Бройката трябва да е цяло число от 0 до 100000'
                and v_txt = 'pending|-|-|-|false';
      detail := format('two stores=%s | twice=%s | in trip=%s | short=%s | bad=%s | untouched=%s',
                       v_err, v_err2, v_err3, v_err4, v_err5, v_txt);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- R8 the functions stay closed to signed-in users and the public.
  test := 'R8 approve_requests only for service_role';
  passed := not has_function_privilege('authenticated', 'public.approve_requests(uuid[], uuid, jsonb, text)', 'EXECUTE')
            and not has_function_privilege('anon', 'public.approve_requests(uuid[], uuid, jsonb, text)', 'EXECUTE')
            and has_function_privilege('service_role', 'public.approve_requests(uuid[], uuid, jsonb, text)', 'EXECUTE');
  detail := '';
  return next;

  test := 'R9 nothing left behind';
  passed := not exists (select 1 from public.products where name = 'TEST requests');
  detail := '';
  return next;
end $$;

select * from pg_temp.rq_tests();
