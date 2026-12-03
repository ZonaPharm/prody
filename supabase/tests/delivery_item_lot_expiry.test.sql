-- Tests for migration 20261205_delivery_item_lot_expiry (партида и срок на годност на
-- реда от доставката).
--
-- Run against STAGING only (SQL Editor), after the migration. A synthetic product named
-- 'TEST lot expiry'; every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Needs an admin and the warehouse (Офис). Every row (9) should read passed = true.

create or replace function pg_temp.le_product()
returns uuid language sql as $$
  insert into public.products (name, status, price, cost_price, quantity_on_hand)
  values ('TEST lot expiry', 'inactive', 10, 2, 0) returning id $$;

create or replace function pg_temp.le_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_wh uuid; v_p uuid; v_j jsonb; v_d uuid; v_i uuid; v_i2 uuid;
  v_txt text; v_txt2 text; v_txt3 text; v_err text; v_err2 text; v_err3 text; v_err4 text;
begin
  select id into v_admin from public.users where role = 'admin' order by created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active limit 1;

  test := 'L0 fixtures: an admin and the warehouse';
  passed := v_admin is not null and v_wh is not null;
  detail := format('admin=%s warehouse=%s', v_admin, v_wh); return next;

  -- L1 a new draft keeps lot and expiry (trimmed); a line without them stays empty.
  begin
    v_p := pg_temp.le_product();
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 5, 'unit_cost', 1, 'lot_number', '  A123 ', 'expiry_date', '2027-05-31'),
      jsonb_build_object('product_id', v_p, 'quantity', 2, 'unit_cost', 1))));
    select string_agg(coalesce(lot_number, '-') || '|' || coalesce(expiry_date::text, '-'), ',' order by sort_order)
      into v_txt from public.delivery_items where delivery_id = (v_j->>'id')::uuid;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'L1 save_delivery_draft stores lot and expiry';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'A123|2027-05-31,-|-'; detail := v_txt;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- L2 a save without the keys keeps them (supplier orders, old code); empty text clears.
  begin
    v_p := pg_temp.le_product();
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 5, 'unit_cost', 1, 'lot_number', 'B7', 'expiry_date', '2026-12-31'))));
    v_d := (v_j->>'id')::uuid; v_i := (v_j->'items'->0->>'id')::uuid;
    v_j := public.save_delivery_draft(v_d, v_admin, (v_j->>'updated_at')::timestamptz, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('id', v_i, 'product_id', v_p, 'quantity', 6, 'unit_cost', 1))));
    select lot_number || '|' || expiry_date || '|' || quantity into v_txt from public.delivery_items where id = v_i;
    v_j := public.save_delivery_draft(v_d, v_admin, (v_j->>'updated_at')::timestamptz, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('id', v_i, 'product_id', v_p, 'quantity', 6, 'unit_cost', 1, 'lot_number', '', 'expiry_date', null))));
    select coalesce(lot_number, '-') || '|' || coalesce(expiry_date::text, '-') into v_txt2 from public.delivery_items where id = v_i;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'L2 a save without the keys keeps them, empty clears';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'B7|2026-12-31|6' and v_txt2 = '-|-';
      detail := format('kept=%s cleared=%s', v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- L3 refused in the draft: a lot over 60 characters, month 13, 31 February.
  begin
    v_p := pg_temp.le_product();
    begin
      perform public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('product_id', v_p, 'quantity', 1, 'unit_cost', 1, 'lot_number', repeat('x', 61)))));
      v_err := 'saved';
    exception when others then v_err := sqlerrm; end;
    begin
      perform public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('product_id', v_p, 'quantity', 1, 'unit_cost', 1, 'expiry_date', '2027-13-01'))));
      v_err2 := 'saved';
    exception when others then v_err2 := sqlerrm; end;
    begin
      perform public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('product_id', v_p, 'quantity', 1, 'unit_cost', 1, 'expiry_date', '2027-02-31'))));
      v_err3 := 'saved';
    exception when others then v_err3 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'L3 draft refuses a long lot and a date that is no date';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Партидата е най-много 60%' and v_err2 like 'Срокът на годност не е дата%'
                and v_err3 like 'Срокът на годност не е истинска дата%';
      detail := format('%s / %s / %s', v_err, v_err2, v_err3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- L4 after receiving: set_delivery_item_lot fixes the line, and the Офис batch of it
  -- shows the new lot through stock_batches.delivery_item_id (what the catalogue reads).
  begin
    v_p := pg_temp.le_product();
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 4, 'unit_cost', 1))));
    v_d := (v_j->>'id')::uuid; v_i := (v_j->'items'->0->>'id')::uuid;
    perform public.save_delivery(v_d, v_admin);
    perform public.receive_delivery(v_d, v_admin, jsonb_build_array(jsonb_build_object('item_id', v_i, 'qty', 4)));
    v_j := public.set_delivery_item_lot(v_i, v_admin, ' C9 ', date '2028-01-31');
    select string_agg(b.quantity_remaining || '|' || i.lot_number || '|' || i.expiry_date, ',')
      into v_txt from public.stock_batches b join public.delivery_items i on i.id = b.delivery_item_id
      where b.product_id = v_p and b.quantity_remaining > 0;
    v_txt2 := v_j->>'lot_number';
    v_j := public.set_delivery_item_lot(v_i, v_admin, '', null);
    select coalesce(lot_number, '-') || '|' || coalesce(expiry_date::text, '-') into v_txt3 from public.delivery_items where id = v_i;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'L4 set_delivery_item_lot after receiving reaches the batch; empty clears';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '4|C9|2028-01-31' and v_txt2 = 'C9' and v_txt3 = '-|-';
      detail := format('batch=%s returned=%s cleared=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- L5 set_delivery_item_lot refuses an unknown line, an unknown user, a long lot, year 1900.
  begin
    v_p := pg_temp.le_product();
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 1, 'unit_cost', 1))));
    v_i2 := (v_j->'items'->0->>'id')::uuid;
    begin perform public.set_delivery_item_lot(gen_random_uuid(), v_admin, 'X', null); v_err := 'saved';
    exception when others then v_err := sqlerrm; end;
    begin perform public.set_delivery_item_lot(v_i2, gen_random_uuid(), 'X', null); v_err2 := 'saved';
    exception when others then v_err2 := sqlerrm; end;
    begin perform public.set_delivery_item_lot(v_i2, v_admin, repeat('y', 61), null); v_err3 := 'saved';
    exception when others then v_err3 := sqlerrm; end;
    begin perform public.set_delivery_item_lot(v_i2, v_admin, null, date '1900-01-01'); v_err4 := 'saved';
    exception when others then v_err4 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'L5 set_delivery_item_lot refuses bad input';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Редът от доставката не е намерен%' and v_err2 like 'Непознат потребител%'
                and v_err3 like 'Партидата е най-много 60%' and v_err4 like 'Срокът на годност не е истинска дата%';
      detail := format('%s / %s / %s / %s', v_err, v_err2, v_err3, v_err4);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'L6 the table refuses a lot with spaces around it or empty';
  begin
    v_p := pg_temp.le_product();
    v_j := public.save_delivery_draft(null, v_admin, null, jsonb_build_object('items', jsonb_build_array(
      jsonb_build_object('product_id', v_p, 'quantity', 1, 'unit_cost', 1))));
    v_i2 := (v_j->'items'->0->>'id')::uuid;
    begin update public.delivery_items set lot_number = ' Z ' where id = v_i2; v_err := 'saved';
    exception when others then v_err := sqlstate; end;
    begin update public.delivery_items set lot_number = '' where id = v_i2; v_err2 := 'saved';
    exception when others then v_err2 := sqlstate; end;
    raise exception 'ROLLBACK';
  exception when others then
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '23514' and v_err2 = '23514'; detail := format('%s / %s', v_err, v_err2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'L7 access: EXECUTE only for service_role';
  passed := not has_function_privilege('anon', 'public.set_delivery_item_lot(uuid, uuid, text, date)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.set_delivery_item_lot(uuid, uuid, text, date)', 'EXECUTE')
            and has_function_privilege('service_role', 'public.set_delivery_item_lot(uuid, uuid, text, date)', 'EXECUTE')
            and not has_function_privilege('anon', 'public.save_delivery_draft(uuid, uuid, timestamptz, jsonb)', 'EXECUTE')
            and not has_function_privilege('authenticated', 'public.save_delivery_draft(uuid, uuid, timestamptz, jsonb)', 'EXECUTE')
            and has_function_privilege('service_role', 'public.save_delivery_draft(uuid, uuid, timestamptz, jsonb)', 'EXECUTE');
  detail := 'set_delivery_item_lot and save_delivery_draft'; return next;

  test := 'L8 nothing left behind';
  passed := not exists (select 1 from public.products where name = 'TEST lot expiry');
  detail := 'no TEST products remain'; return next;
end $$;

select * from pg_temp.le_tests();
