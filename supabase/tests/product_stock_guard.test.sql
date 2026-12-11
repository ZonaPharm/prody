-- Tests for migration 20270106_product_stock_guard. Run against STAGING (SQL Editor),
-- after the migration. Uses synthetic products 'TEST stock guard …' and the first store;
-- the scenario ends by raising 'ROLLBACK', so nothing stays. Every row: passed = true (14 rows).

create or replace function pg_temp.psg_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_s uuid; v_p uuid; v_q uuid; v_r uuid; v_i uuid; v_b uuid;
  v_def text; v_e text; v_h text; v_j jsonb;
  r_deact text; r_deact_hint text; r_status text; r_del text; r_batch text;
  r_move jsonb; r_p int; r_q int; r_qcost numeric; r_qoh text; r_links int;
  r_nonotes text; r_toinactive text; r_short text; r_deact2 text; r_status2 text;
  r_drift int; r_del_empty text; r_inactive_edit text;
begin
  test := 'G1 reasons: the old ones + duplicate + moved_to_product';
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.stock_corrections'::regclass and conname = 'stock_corrections_reason_check';
  passed := v_def like '%wrong_entry%' and v_def like '%damaged%' and v_def like '%expired%'
        and v_def like '%inventory_count%' and v_def like '%other%'
        and v_def like '%duplicate%' and v_def like '%moved_to_product%';
  detail := v_def; return next;

  test := 'G2 move_stock_to_product: server only';
  passed := not has_function_privilege('authenticated', 'public.move_stock_to_product(uuid,uuid,uuid,integer,text,uuid,integer)', 'EXECUTE')
        and not has_function_privilege('anon', 'public.move_stock_to_product(uuid,uuid,uuid,integer,text,uuid,integer)', 'EXECUTE')
        and has_function_privilege('service_role', 'public.move_stock_to_product(uuid,uuid,uuid,integer,text,uuid,integer)', 'EXECUTE');
  detail := 'authenticated/anon no, service_role yes'; return next;

  begin
    select id into v_s from public.stores order by name limit 1;
    insert into public.products (name, status, price) values ('TEST stock guard P', 'active', 1) returning id into v_p;
    insert into public.products (name, status, price) values ('TEST stock guard Q', 'active', 1) returning id into v_q;
    insert into public.products (name, status, price) values ('TEST stock guard R', 'active', 1) returning id into v_r;
    insert into public.products (name, status, price) values ('TEST stock guard I', 'inactive', 1) returning id into v_i;
    -- P: 5 units at cost 2 in the store, with its movement, like a „Зареди“.
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
      values (v_p, v_s, 5, 2) returning id into v_b;
    insert into public.stock_movements (product_id, store_id, batch_id, type, quantity, unit_cost)
      values (v_p, v_s, v_b, 'restock', 5, 2);
    update public.products set quantity_on_hand = 5 where id = v_p;
    -- R: an empty batch only. I: inactive already, holds 2 units.
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_r, v_s, 0, 1);
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_i, v_s, 2, 1);

    begin update public.products set status = 'inactive' where id = v_p; r_deact := 'allowed';
    exception when others then r_deact := sqlerrm; get stacked diagnostics r_deact_hint = pg_exception_hint; end;
    select status into r_status from public.products where id = v_p;

    begin delete from public.products where id = v_p; r_del := 'allowed';
    exception when others then r_del := sqlerrm; end;

    begin delete from public.stock_batches where id = v_b; r_batch := 'allowed';
    exception when others then r_batch := sqlerrm; end;

    begin perform public.move_stock_to_product(v_p, v_q, v_s, 1, '  ', null); r_nonotes := 'allowed';
    exception when others then r_nonotes := sqlstate; end;
    begin perform public.move_stock_to_product(v_p, v_i, v_s, 1, 'към неактивен', null); r_toinactive := 'allowed';
    exception when others then r_toinactive := sqlstate; end;
    begin perform public.move_stock_to_product(v_p, v_q, v_s, 6, 'повече от наличното', null); r_short := 'allowed';
    exception when others then r_short := sqlstate; end;

    r_move := public.move_stock_to_product(v_p, v_q, v_s, 3, 'Двойно заведен, стоката е по Q', null, 5);
    r_p := public.store_stock_qty(v_p, v_s);
    r_q := public.store_stock_qty(v_q, v_s);
    select min(unit_cost) into r_qcost from public.stock_batches where product_id = v_q;
    select (select quantity_on_hand from public.products where id = v_p) || '/' ||
           (select quantity_on_hand from public.products where id = v_q) into r_qoh;
    select count(*) into r_links from public.stock_corrections
     where reason = 'moved_to_product'
       and ((product_id = v_p and related_product_id = v_q and difference = -3)
         or (product_id = v_q and related_product_id = v_p and difference = 3));

    -- The rest written off with a reason; then the product may go inactive.
    perform public.correct_stock(v_p, v_s, 0, 'duplicate', 'Двойно заведен', null, 2);
    begin update public.products set status = 'inactive' where id = v_p; r_deact2 := 'allowed';
    exception when others then r_deact2 := sqlerrm; end;
    select status into r_status2 from public.products where id = v_p;

    select count(*) into r_drift from public.stock_ledger_drift() where product_id in (v_p, v_q);

    begin delete from public.products where id = v_r; r_del_empty := 'allowed';
    exception when others then r_del_empty := sqlerrm; end;

    begin update public.products set name = 'TEST stock guard I2' where id = v_i; r_inactive_edit := 'allowed';
    exception when others then r_inactive_edit := sqlerrm; end;

    raise exception 'ROLLBACK';
  exception when others then
    if sqlerrm = 'ROLLBACK' then
      test := 'G3 a product with stock cannot go inactive';
      passed := r_deact like 'Продуктът има наличност%' and r_status = 'active'; detail := r_deact || ' | ' || r_status; return next;
      test := 'G4 the refusal carries hint product_has_stock';
      passed := r_deact_hint = 'product_has_stock'; detail := coalesce(r_deact_hint, 'null'); return next;
      test := 'G5 a product with stock cannot be deleted';
      passed := r_del like 'Продуктът има наличност%'; detail := r_del; return next;
      test := 'G6 a batch with units cannot be deleted';
      passed := r_batch like 'Партида с наличност%'; detail := r_batch; return next;
      test := 'G7 a move needs an explanation, an active target and enough units';
      passed := r_nonotes = '22023' and r_toinactive = '22023' and r_short = 'P0001';
      detail := r_nonotes || '/' || r_toinactive || '/' || r_short; return next;
      test := 'G8 a move takes the units from P and gives them to Q';
      passed := r_p = 2 and r_q = 3 and (r_move->>'moved')::int = 3; detail := r_p || '/' || r_q || ' ' || r_move::text; return next;
      test := 'G9 the moved units keep their cost';
      passed := r_qcost = 2; detail := r_qcost::text; return next;
      test := 'G10 both counters follow (quantity_on_hand)';
      passed := r_qoh = '2/3'; detail := r_qoh; return next;
      test := 'G11 both sides written in stock_corrections, linked to each other';
      passed := r_links = 2; detail := r_links::text; return next;
      test := 'G12 written off to 0 with a reason → may go inactive';
      passed := r_deact2 = 'allowed' and r_status2 = 'inactive'; detail := r_deact2 || ' | ' || r_status2; return next;
      test := 'G13 batches equal movements after the move and the write-off (no drift)';
      passed := r_drift = 0; detail := r_drift::text; return next;
      test := 'G14 a product with only empty batches is deleted; an inactive one with stock can still be edited';
      passed := r_del_empty = 'allowed' and r_inactive_edit = 'allowed'; detail := r_del_empty || ' | ' || r_inactive_edit; return next;
    else
      test := 'G3-G14'; passed := false; detail := 'unexpected: ' || sqlerrm; return next;
    end if;
  end;
end $$;

select * from pg_temp.psg_tests();
