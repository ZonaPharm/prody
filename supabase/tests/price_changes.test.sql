-- Tests for migration 20270107_price_changes (смяна на цена: избор за етикетите,
-- одобрение от CEO, известие до обектите, бройки със стара цена, цена в касата).
--
-- Run against STAGING only (SQL Editor), after the migration. A synthetic product named
-- 'TEST price change'; every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Needs an admin, the warehouse (Офис) and one active store. Every row (18) should
-- read passed = true.

create or replace function pg_temp.pc_product(p_wh uuid, p_store uuid, p_wh_qty int, p_store_qty int)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.products (name, status, price, cost_price, quantity_on_hand, label_kind)
  values ('TEST price change', 'active', 10, 2, 0, 'full') returning id into v;
  if p_wh_qty > 0 then
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
    values (v, p_wh, p_wh_qty, 2, now() - interval '1 day');
  end if;
  if p_store_qty > 0 then
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost, created_at)
    values (v, p_store, p_store_qty, 2, now() - interval '1 day');
  end if;
  update public.products set quantity_on_hand = p_wh_qty + p_store_qty where id = v;
  return v;
end $$;

create or replace function pg_temp.pc_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_admin uuid; v_wh uuid; v_store uuid; v_p uuid; v_c uuid; v_c2 uuid; v_j jsonb;
  v_txt text; v_txt2 text; v_txt3 text; v_n int; v_n2 int; v_err text;
begin
  select id into v_admin from public.users where role = 'admin' order by created_at limit 1;
  select id into v_wh from public.stores where is_warehouse and is_active limit 1;
  select id into v_store from public.stores where is_active and not coalesce(is_warehouse, false) and not is_transit order by name limit 1;

  test := 'Q0 fixtures: an admin, the warehouse and a store';
  passed := v_admin is not null and v_wh is not null and v_store is not null;
  detail := format('admin=%s warehouse=%s store=%s', v_admin, v_wh, v_store); return next;

  -- Q1 a proposal waits: the price does not change yet, no locations.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_j := public.propose_price_change(v_admin, v_p, 12.5, 'labels', false);
    select price::text into v_txt from public.products where id = v_p;
    select status || '|' || old_price || '>' || new_price || '|' || mode into v_txt2 from public.price_changes where id = (v_j->>'id')::uuid;
    select count(*) into v_n from public.price_change_stores where change_id = (v_j->>'id')::uuid;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q1 proposal waits: price unchanged, no locations';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '10.00' and v_txt2 = 'waiting|10.00>12.50|labels' and v_n = 0;
      detail := format('price=%s change=%s rows=%s', v_txt, v_txt2, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q2 approval: the price changes, the locations are written with their units.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'labels', false)->>'id')::uuid;
    perform public.approve_price_change(v_c, v_admin);
    select price::text into v_txt from public.products where id = v_p;
    select status || '|' || (approved_by = v_admin) || '|' || (approved_at is not null) into v_txt2 from public.price_changes where id = v_c;
    select string_agg(units || ':' || warehouse, ',' order by warehouse desc) into v_txt3 from public.price_change_stores where change_id = v_c;
    select count(*) into v_n from public.price_changes where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q2 approve: price set, one change, Офис 5 + store 3';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '12.50' and v_txt2 = 'applied|true|true' and v_txt3 = '5:true,3:false' and v_n = 1;
      detail := format('price=%s %s rows=%s changes=%s', v_txt, v_txt2, v_txt3, v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q3 rejection keeps the price; a second decision is refused.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'now', false)->>'id')::uuid;
    perform public.reject_price_change(v_c, v_admin, 'не');
    select price::text into v_txt from public.products where id = v_p;
    select status || '|' || note into v_txt2 from public.price_changes where id = v_c;
    begin
      perform public.approve_price_change(v_c, v_admin);
      v_err := 'approved';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q3 reject: price stays, cannot approve after';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '10.00' and v_txt2 = 'rejected|не' and v_err like 'Предложението вече не чака%';
      detail := format('price=%s %s / %s', v_txt, v_txt2, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q4 the price changed in between: approval refused.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'labels', false)->>'id')::uuid;
    update public.products set price = 11 where id = v_p;
    begin
      perform public.approve_price_change(v_c, v_admin);
      v_err := 'approved';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q4 approval refused when the price changed in between';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err like 'Цената е сменена междувременно%'; detail := v_err;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q5 a new proposal replaces the waiting one; the same price is refused.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'labels', false)->>'id')::uuid;
    v_c2 := (public.propose_price_change(v_admin, v_p, 13, 'now', false)->>'id')::uuid;
    select status into v_txt from public.price_changes where id = v_c;
    select status into v_txt2 from public.price_changes where id = v_c2;
    begin
      perform public.propose_price_change(v_admin, v_p, 10, 'now', false);
      v_err := 'proposed';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q5 new proposal cancels the waiting one; same price refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'cancelled' and v_txt2 = 'waiting' and v_err = 'Цената е същата';
      detail := format('%s / %s / %s', v_txt, v_txt2, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q6 'sellout': the till charges the old price for the store's 3 old units, then the new.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    perform public.propose_price_change(v_admin, v_p, 12.5, 'sellout', true);
    -- new stock arrives in the store after the change
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_p, v_store, 4, 2);
    update public.products set quantity_on_hand = quantity_on_hand + 4 where id = v_p;
    v_txt := public.store_price(v_p, v_store)::text || '/' || public.store_price(v_p, v_wh)::text;
    perform public.record_sale(gen_random_uuid(), v_store, v_admin, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 2)));
    perform public.record_sale(gen_random_uuid(), v_store, v_admin, 'cash', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    perform public.record_sale(gen_random_uuid(), v_store, v_admin, 'card', jsonb_build_array(jsonb_build_object('product_id', v_p, 'quantity', 1)));
    select string_agg(quantity || 'x' || sale_price, ',' order by sale_price, quantity) into v_txt2
      from public.sales where product_id = v_p;
    v_txt3 := public.store_price(v_p, v_store)::text;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q6 sellout: old price for the 3 old units in the store, then the new';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '10.00/12.50' and v_txt2 = '1x10.00,2x10.00,1x12.50' and v_txt3 = '12.50';
      detail := format('before=%s sales=%s after=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q7 a voided sale gives the old units back.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    perform public.propose_price_change(v_admin, v_p, 12.5, 'sellout', true);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, voided)
    values (v_p, v_store, v_admin, 3, 10, true), (v_p, v_store, v_admin, 1, 10, false);
    select units_left into v_n from public.store_prices(v_store) where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q7 sellout: voided sales do not count';
    if sqlerrm = 'ROLLBACK' then
      passed := v_n = 2; detail := format('left=%s', v_n);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q8 'labels': the till sells at the new price; the old-sticker units show until „Сменени“.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'labels', true)->>'id')::uuid;
    v_txt := public.store_price(v_p, v_store)::text;
    select string_agg(units_left || ':' || wrong, ',' order by warehouse desc) into v_txt2 from public.old_price_units() where product_id = v_p;
    update public.price_change_stores set printed_at = now(), done_at = now() where change_id = v_c and not warehouse;
    select string_agg(units_left || ':' || wrong, ',' order by warehouse desc) into v_txt3 from public.old_price_units() where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q8 labels: new price at once, old stickers until swapped';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '12.50' and v_txt2 = '5:true,3:true' and v_txt3 = '5:true';
      detail := format('till=%s before=%s after=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q9 'now': old-sticker units go down with sales; 'sellout' store units are not "wrong".
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    perform public.propose_price_change(v_admin, v_p, 12.5, 'now', true);
    insert into public.sales (product_id, store_id, sold_by, quantity, sale_price) values (v_p, v_store, v_admin, 2, 12.5);
    select units_left || ':' || wrong into v_txt from public.old_price_units() where product_id = v_p;
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    perform public.propose_price_change(v_admin, v_p, 12.5, 'sellout', true);
    select units_left || ':' || wrong into v_txt2 from public.old_price_units() where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q9 now: old stickers counted down by sales; sellout not wrong';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '1:true' and v_txt2 = '3:false'; detail := format('now=%s sellout=%s', v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q10 a direct write is recorded with no choice; writing it back undoes it.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    update public.products set price = 12.5 where id = v_p;
    select status || '|' || coalesce(mode, '-') || '|' || old_price || '>' || new_price into v_txt from public.price_changes where product_id = v_p;
    select count(*) into v_n from public.price_change_stores s join public.price_changes c on c.id = s.change_id where c.product_id = v_p;
    update public.products set price = 10 where id = v_p;
    select string_agg(coalesce(closed_reason, 'open'), ',') into v_txt2 from public.price_changes where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q10 direct write: applied without a choice; back again = reverted';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'applied|-|10.00>12.50' and v_n = 2 and v_txt2 = 'reverted';
      detail := format('%s rows=%s then=%s', v_txt, v_n, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q11 a newer change closes the older one (merged), whose old units stop counting.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12.5, 'sellout', true)->>'id')::uuid;
    v_c2 := (public.propose_price_change(v_admin, v_p, 14, 'labels', true)->>'id')::uuid;
    select closed_reason || '|' || (merged_into = v_c2) into v_txt from public.price_changes where id = v_c;
    select old_price || '>' || new_price into v_txt2 from public.price_changes where id = v_c2;
    v_txt3 := public.store_price(v_p, v_store)::text;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q11 newer change merges the older; till at the newest price';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'merged|true' and v_txt2 = '12.50>14.00' and v_txt3 = '14.00';
      detail := format('%s / %s / till=%s', v_txt, v_txt2, v_txt3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q12 the choice can be set later, but not once Офис printed.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 5, 3);
    update public.products set price = 12.5 where id = v_p;
    select id into v_c from public.price_changes where product_id = v_p;
    perform public.set_price_change_mode(v_c, v_admin, 'labels');
    select mode into v_txt from public.price_changes where id = v_c;
    update public.price_change_stores set printed_at = now() where change_id = v_c and warehouse;
    begin
      perform public.set_price_change_mode(v_c, v_admin, 'now');
      v_err := 'changed';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q12 choice later; refused after printing';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'labels' and v_err like 'Офисът вече е отпечатал%'; detail := format('%s / %s', v_txt, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q13 a signed-in admin's own write (no units product form path) is signed with them.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 2, 2);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    set local role authenticated;
    update public.products set price = 14 where id = v_p;
    reset role;
    select (changed_by = v_admin)::text || '|' || count(s.id) into v_txt
      from public.price_changes c left join public.price_change_stores s on s.change_id = c.id
      where c.product_id = v_p group by c.changed_by;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q13 admin session write: signed, rows written past RLS';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'true|2'; detail := v_txt;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q14 „Разбрах“ once per person and row.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    v_c := (public.propose_price_change(v_admin, v_p, 12, 'now', true)->>'id')::uuid;
    select id into v_c2 from public.price_change_stores where change_id = v_c;
    insert into public.price_change_acks (store_row_id, user_id) values (v_c2, v_admin);
    begin
      insert into public.price_change_acks (store_row_id, user_id) values (v_c2, v_admin);
      v_txt := 'second insert passed';
    exception when unique_violation then v_txt := 'unique';
    end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q14 one „Разбрах“ per person and row';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = 'unique'; detail := v_txt;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q16 „Готов“ product (no sticker of ours): the admin says once whether a price is
  -- stuck on the units. No answer is refused; „да“ counts as 'price', „не“ as none.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 0, 3);
    update public.products set label_kind = 'none' where id = v_p;
    begin
      perform public.propose_price_change(v_admin, v_p, 12, 'now', true);
      v_txt := 'no answer passed';
    exception when others then v_txt := sqlerrm;
    end;
    v_c := (public.propose_price_change(v_admin, v_p, 12, 'now', true, null, true)->>'id')::uuid;
    select label_kind || '|' || sticker_said into v_txt2 from public.price_changes where id = v_c;
    select count(*) into v_n from public.old_price_units() where change_id = v_c;
    v_c2 := (public.propose_price_change(v_admin, v_p, 13, 'now', true, null, false)->>'id')::uuid;
    select label_kind || '|' || sticker_said into v_txt3 from public.price_changes where id = v_c2;
    select count(*) into v_n2 from public.old_price_units() where change_id = v_c2;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q16 „Готов“: asked once; „да“ = price sticker followed, „не“ = notice only';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt like 'Кажете дали%' and v_txt2 = 'price|true' and v_n = 1 and v_txt3 = 'none|false' and v_n2 = 0;
      detail := format('no answer=%s yes=%s (%s rows) no=%s (%s rows)', v_txt, v_txt2, v_n, v_txt3, v_n2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- Q17 Офис units still waiting in „Етикетиране“ carry no old sticker: left out.
  begin
    v_p := pg_temp.pc_product(v_wh, v_store, 8, 3);
    insert into public.deliveries (created_by, status, notes) values (v_admin, 'in_progress', 'TEST price change') returning id into v_c2;
    insert into public.delivery_items (delivery_id, product_id, quantity, unit_cost, received_qty)
    values (v_c2, v_p, 6, 2, 6);
    update public.delivery_items set labelled_qty = 1 where delivery_id = v_c2;
    select string_agg(units || ':' || warehouse, ',' order by warehouse desc) into v_txt from public.price_change_units(v_p);
    v_c := (public.propose_price_change(v_admin, v_p, 12, 'labels', true)->>'id')::uuid;
    select string_agg(units || ':' || warehouse, ',' order by warehouse desc) into v_txt2 from public.price_change_stores where change_id = v_c;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'Q17 Офис without its 5 unlabelled units: 3 + store 3';
    if sqlerrm = 'ROLLBACK' then
      passed := v_txt = '3:true,3:false' and v_txt2 = '3:true,3:false';
      detail := format('units=%s rows=%s', v_txt, v_txt2);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'Q15 tables and functions are server only';
  passed := not has_table_privilege('authenticated', 'public.price_changes', 'SELECT')
        and not has_table_privilege('anon', 'public.price_change_stores', 'SELECT')
        and not has_table_privilege('authenticated', 'public.price_change_acks', 'INSERT')
        and not has_function_privilege('authenticated', 'public.propose_price_change(uuid, uuid, numeric, text, boolean, text, boolean)', 'EXECUTE')
        and not has_function_privilege('authenticated', 'public.approve_price_change(uuid, uuid)', 'EXECUTE')
        and not has_function_privilege('anon', 'public.store_prices(uuid)', 'EXECUTE')
        and not has_function_privilege('authenticated', 'public.record_sale(uuid, uuid, uuid, text, jsonb)', 'EXECUTE')
        and not has_function_privilege('authenticated', 'public.price_change_units(uuid)', 'EXECUTE')
        and has_function_privilege('service_role', 'public.store_price(uuid, uuid)', 'EXECUTE');
  detail := ''; return next;
end $$;

select * from pg_temp.pc_tests();
