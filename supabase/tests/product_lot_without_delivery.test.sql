-- Tests for migration 20261206_product_lot_without_delivery (партида и срок на
-- наличността без ред от доставка).
--
-- Run against STAGING only (SQL Editor), after the migration. A synthetic product named
-- 'TEST lot old stock'; every scenario ends by raising 'ROLLBACK', so nothing stays.
-- Every row (4) should read passed = true.

create or replace function pg_temp.lo_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_p uuid; v_txt text; v_err text; v_err2 text; v_err3 text;
begin
  test := 'O1 the two columns are there';
  passed := (select count(*) = 2 from information_schema.columns
              where table_schema = 'public' and table_name = 'products'
                and column_name in ('legacy_lot_number', 'legacy_expiry_date'));
  detail := 'products.legacy_lot_number, legacy_expiry_date'; return next;

  -- O2 a lot and a date are kept; null clears.
  begin
    insert into public.products (name, status, price, cost_price, quantity_on_hand)
    values ('TEST lot old stock', 'inactive', 10, 2, 0) returning id into v_p;
    update public.products set legacy_lot_number = 'L-1', legacy_expiry_date = date '2027-05-31' where id = v_p;
    select legacy_lot_number || '|' || legacy_expiry_date into v_txt from public.products where id = v_p;
    update public.products set legacy_lot_number = null, legacy_expiry_date = null where id = v_p;
    select v_txt || ' / ' || coalesce(legacy_lot_number, '-') || '|' || coalesce(legacy_expiry_date::text, '-')
      into v_txt from public.products where id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'O2 a lot and a date are kept, null clears';
    if sqlerrm = 'ROLLBACK' then passed := v_txt = 'L-1|2027-05-31 / -|-'; detail := v_txt;
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  -- O3 refused: spaces around, empty, over 60 characters, year 1900.
  begin
    insert into public.products (name, status, price, cost_price, quantity_on_hand)
    values ('TEST lot old stock', 'inactive', 10, 2, 0) returning id into v_p;
    begin update public.products set legacy_lot_number = ' X ' where id = v_p; v_err := 'saved';
    exception when others then v_err := sqlstate; end;
    begin update public.products set legacy_lot_number = repeat('x', 61) where id = v_p; v_err2 := 'saved';
    exception when others then v_err2 := sqlstate; end;
    begin update public.products set legacy_expiry_date = date '1900-01-01' where id = v_p; v_err3 := 'saved';
    exception when others then v_err3 := sqlstate; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'O3 the table refuses a bad lot or date';
    if sqlerrm = 'ROLLBACK' then
      passed := v_err = '23514' and v_err2 = '23514' and v_err3 = '23514';
      detail := format('%s / %s / %s', v_err, v_err2, v_err3);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;

  test := 'O4 nothing left behind';
  passed := not exists (select 1 from public.products where name = 'TEST lot old stock');
  detail := 'no TEST products remain'; return next;
end $$;

select * from pg_temp.lo_tests();
