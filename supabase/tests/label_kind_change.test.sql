-- Tests for migration 20261201_label_kind_change (a change of the label kind after the
-- units are received reaches "Етикетиране"). On top of the delivery migrations and
-- 20261112_product_label_kind.
--
-- Run against STAGING only (SQL Editor), after the migration. Self-contained like the
-- other delivery tests: synthetic products named 'TEST label kind change', every scenario
-- ends by raising 'ROLLBACK', so nothing stays. Uses the real active warehouse (Офис),
-- two other active stores and an admin. Every row should read passed = true.

-- A saved delivery of one new product: p_qty units, plan p_a for store A and p_b for
-- store B, p_received of them received into Офис. Returns {product, delivery, item, plan_a, plan_b}.
create or replace function pg_temp.kc_delivery(p_admin uuid, p_sa uuid, p_sb uuid, p_qty int, p_a int, p_b int,
                                               p_received int, p_kind text)
returns jsonb language plpgsql as $$
declare v_p uuid; v_j jsonb; v_d uuid; v_i uuid; v_pa uuid; v_pb uuid;
begin
  insert into public.products (name, status, price, quantity_on_hand, label_kind)
  values ('TEST label kind change', 'inactive', 1, 0, p_kind) returning id into v_p;
  v_j := public.save_delivery_draft(null, p_admin, null, jsonb_build_object('notes', 'TEST label kind change', 'items', jsonb_build_array(
    jsonb_build_object('key', 1, 'product_id', v_p, 'quantity', p_qty, 'unit_cost', 2,
                       'plan', jsonb_build_array(jsonb_build_object('store_id', p_sa, 'planned_qty', p_a),
                                                 jsonb_build_object('store_id', p_sb, 'planned_qty', p_b))))));
  v_d := (v_j ->> 'id')::uuid;
  v_i := (v_j -> 'items' -> 0 ->> 'id')::uuid;
  perform public.save_delivery(v_d, p_admin);
  if p_received > 0 then
    perform public.receive_delivery_checked(v_d, p_admin, jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', p_received)), '[]'::jsonb);
  end if;
  select id into v_pa from public.delivery_item_plan where delivery_item_id = v_i and store_id = p_sa;
  select id into v_pb from public.delivery_item_plan where delivery_item_id = v_i and store_id = p_sb;
  return jsonb_build_object('product', v_p, 'delivery', v_d, 'item', v_i, 'plan_a', v_pa, 'plan_b', v_pb);
end $$;

-- "ready A,ready B|labelled|unlabelled" of one delivery line.
create or replace function pg_temp.kc_state(p_x jsonb)
returns text language sql as $$
  select (select ready_qty from public.delivery_item_plan where id = (p_x ->> 'plan_a')::uuid) || ','
      || (select ready_qty from public.delivery_item_plan where id = (p_x ->> 'plan_b')::uuid) || '|'
      || i.labelled_qty || '|' || i.unlabelled_qty
  from public.delivery_items i where i.id = (p_x ->> 'item')::uuid $$;

-- "type qty, …" of the events this migration writes (details.label_kind), in a fixed order.
create or replace function pg_temp.kc_events(p_x jsonb)
returns text language sql as $$
  select coalesce(string_agg(type || ' ' || qty, ', ' order by type, qty), '')
  from public.delivery_events
  where delivery_id = (p_x ->> 'delivery')::uuid and details ? 'label_kind' $$;

create or replace function pg_temp.kc_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_wh uuid; v_sa uuid; v_sb uuid;
  v_x jsonb; v_j jsonb; v_n int; v_n2 int;
  v_txt text; v_txt2 text; v_txt3 text; v_err text; v_err2 text;
begin
  select id into v_admin from public.users where role = 'admin'
    order by (email = 'claude.admin@prody.local') desc, created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active;
  select id into v_sa from public.stores where is_active and not coalesce(is_warehouse, false) order by name limit 1;
  select id into v_sb from public.stores where is_active and not coalesce(is_warehouse, false) and id <> v_sa order by name limit 1;

  test := 'C0 fixtures: admin, warehouse, two stores, the trigger';
  passed := v_admin is not null and v_wh is not null and v_sa is not null and v_sb is not null
            and exists (select 1 from pg_trigger where tgname = 'products_label_kind_changed' and not tgisinternal);
  detail := format('admin=%s wh=%s sa=%s sb=%s', v_admin, v_wh, v_sa, v_sb);
  return next;

  -- C1 "Пълен етикет" → "Само цена": the 20 units waiting for a label are labelled, signed
  -- by whoever changed it; the stores get theirs (6 + 4), 10 stay labelled in Офис.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'full');
    v_txt := pg_temp.kc_state(v_x);
    v_n := public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'price');
    v_txt2 := pg_temp.kc_state(v_x);
    v_txt3 := pg_temp.kc_events(v_x);
    select count(*) into v_n2 from public.delivery_events
      where delivery_id = (v_x ->> 'delivery')::uuid and type = 'labelled' and created_by = v_admin
        and details ->> 'label_kind' = 'price';
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C1 full → price: waiting units are labelled and go to the stores';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_txt = '0,0|0|20' and v_txt2 = '6,4|20|0' and v_txt3 = 'labelled 20' and v_n2 = 1;
      detail := format('changed=%s before=%s after=%s events=%s signed=%s', v_n, v_txt, v_txt2, v_txt3, v_n2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C2 a line with an open problem ("Не е наред" at labelling) is left for a person.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'full');
    perform public.label_items_checked(v_admin,
      jsonb_build_array(jsonb_build_object('item_id', v_x ->> 'item', 'qty', 15)),
      jsonb_build_array(jsonb_build_object('item_id', v_x ->> 'item', 'reason', 'damaged', 'qty_expected', 20, 'qty_actual', 15, 'note', 'смачкани')));
    v_txt := pg_temp.kc_state(v_x);
    perform public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'none');
    v_txt2 := pg_temp.kc_state(v_x);
    v_txt3 := pg_temp.kc_events(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C2 full → none: a line with an open problem stays in the list';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '6,4|15|5' and v_txt2 = '6,4|15|5' and v_txt3 = '';
      detail := format('before=%s after=%s events=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C3 nobody known (a plain update, as from the SQL Editor or old server code): the kind
  -- changes, the deliveries stay as they were.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'full');
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    update public.products set label_kind = 'price' where id = (v_x ->> 'product')::uuid;
    select label_kind into v_txt from public.products where id = (v_x ->> 'product')::uuid;
    v_txt2 := pg_temp.kc_state(v_x);
    v_txt3 := pg_temp.kc_events(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C3 no user: only the product changes';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'price' and v_txt2 = '0,0|0|20' and v_txt3 = '';
      detail := format('kind=%s state=%s events=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C4 the admin's own session (the product form): the user comes from auth.uid().
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'full');
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    update public.products set label_kind = 'none', needs_label = false where id = (v_x ->> 'product')::uuid;
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    v_txt := pg_temp.kc_state(v_x);
    select count(*) into v_n from public.delivery_events
      where delivery_id = (v_x ->> 'delivery')::uuid and type = 'labelled' and created_by = v_admin and qty = 20;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C4 product form (session user) applies it too';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '6,4|20|0' and v_n = 1;
      detail := format('state=%s signed=%s', v_txt, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C5 "Готов" → "Пълен етикет": the 20 units labelled on receipt (6 + 4 ready for the
  -- stores, 10 in Офис) all go back to "Етикетиране"; labelling them again sends them out.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'none');
    v_txt := pg_temp.kc_state(v_x);
    perform public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'full');
    v_txt2 := pg_temp.kc_state(v_x);
    v_txt3 := pg_temp.kc_events(v_x);
    perform public.label_items_checked(v_admin, jsonb_build_array(jsonb_build_object('item_id', v_x ->> 'item', 'qty', 20)), '[]'::jsonb);
    v_err := pg_temp.kc_state(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C5 none → full: units still in Офис go back to labelling';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '6,4|20|0' and v_txt2 = '0,0|0|20' and v_txt3 = 'labelled -20, ready -6, ready -4'
                and v_err = '6,4|20|0';
      detail := format('before=%s after=%s events=%s relabelled=%s', v_txt, v_txt2, v_txt3, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C6 units on a trip that has not left keep their labels: store A's 6 are on a trip,
  -- store B's 4 and the 10 in Офис go back.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'price');
    perform public.create_trip(v_admin, array[v_sa], 'TEST label kind change');
    perform public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'full');
    v_txt := pg_temp.kc_state(v_x);
    v_txt2 := pg_temp.kc_events(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C6 none → full: a trip that has not left keeps its units';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '6,0|6|14' and v_txt2 = 'labelled -14, ready -4';
      detail := format('state=%s events=%s', v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C7 only what Офис still holds goes back: 15 of the 20 were sold there, so 5 return,
  -- from Офис's own share first; the stores keep theirs.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'none');
    update public.stock_batches set quantity_remaining = 5
      where delivery_item_id = (v_x ->> 'item')::uuid and store_id = v_wh;
    perform public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'full');
    v_txt := pg_temp.kc_state(v_x);
    v_txt2 := pg_temp.kc_events(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C7 none → full: at most what Офис holds';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '6,4|15|5' and v_txt2 = 'labelled -5';
      detail := format('state=%s events=%s', v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C8 "Само цена" ↔ "Готов" do not cross "Пълен етикет": nothing happens.
  begin
    v_x := pg_temp.kc_delivery(v_admin, v_sa, v_sb, 20, 6, 4, 20, 'price');
    v_n := public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'none');
    v_n2 := public.set_products_label_kind(v_admin, array[(v_x ->> 'product')::uuid], 'none');
    v_txt := pg_temp.kc_state(v_x);
    v_txt2 := pg_temp.kc_events(v_x);
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C8 price → none: no change in the deliveries; same kind again changes nothing';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 1 and v_n2 = 0 and v_txt = '6,4|20|0' and v_txt2 = '';
      detail := format('changed=%s again=%s state=%s events=%s', v_n, v_n2, v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- C9 refusals.
  begin
    begin perform public.set_products_label_kind(gen_random_uuid(), array[gen_random_uuid()], 'full');
    exception when others then v_err := sqlerrm; end;
    begin perform public.set_products_label_kind(v_admin, array[gen_random_uuid()], 'other');
    exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'C9 unknown user or kind is refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = 'Непознат потребител' and v_err2 = 'Непознат вид етикет: other';
      detail := format('user=%s kind=%s', v_err, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'C10 anon and authenticated cannot execute the new functions';
  passed := not has_function_privilege('anon', 'public.set_products_label_kind(uuid, uuid[], text)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.set_products_label_kind(uuid, uuid[], text)', 'EXECUTE')
            and not has_function_privilege('anon', 'public._label_kind_changed(uuid, boolean, uuid)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public._label_kind_changed(uuid, boolean, uuid)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.products_label_kind_changed()', 'EXECUTE')
            and has_function_privilege('service_role', 'public.set_products_label_kind(uuid, uuid[], text)', 'EXECUTE');
  detail := 'EXECUTE only for service_role'; return next;

  test := 'C11 nothing left behind';
  passed := not exists (select 1 from public.products where name = 'TEST label kind change')
            and not exists (select 1 from public.deliveries where notes = 'TEST label kind change')
            and not exists (select 1 from public.trips where notes = 'TEST label kind change');
  detail := 'no TEST products, deliveries or trips remain'; return next;
end $$;

select * from pg_temp.kc_tests();
