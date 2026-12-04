-- Tests for migration 20261210_sales_hints. Run against STAGING first (SQL Editor), after
-- the migration. Uses a synthetic product 'TEST sales hint' and the first store; the
-- scenario ends by raising 'ROLLBACK', so nothing stays. Every row: passed = true (8 rows).

create or replace function pg_temp.sh_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare v_p uuid; v_s uuid; v_t text; v_t2 text; v_err text; v_err2 text; v_n int;
begin
  test := 'H1 products.sales_tip is there, text, may be empty';
  select format('%s|%s', data_type, is_nullable) into v_t
  from information_schema.columns
  where table_schema = 'public' and table_name = 'products' and column_name = 'sales_tip';
  passed := v_t = 'text|YES'; detail := coalesce(v_t, 'missing'); return next;

  test := 'H2 sales_hints has RLS on';
  select relrowsecurity::text into v_t from pg_class where oid = 'public.sales_hints'::regclass;
  passed := v_t = 'true'; detail := v_t; return next;

  test := 'H3 sellers and anon cannot read or write sales_hints';
  passed := not has_table_privilege('authenticated', 'public.sales_hints', 'SELECT')
        and not has_table_privilege('authenticated', 'public.sales_hints', 'INSERT')
        and not has_table_privilege('anon', 'public.sales_hints', 'SELECT')
        and has_table_privilege('service_role', 'public.sales_hints', 'INSERT');
  detail := 'authenticated/anon none, service_role yes'; return next;

  begin
    select id into v_s from public.stores order by name limit 1;
    insert into public.products (name, status, price) values ('TEST sales hint', 'inactive', 1) returning id into v_p;
    update public.products set sales_tip = 'Предложете при суха кожа.' where id = v_p;
    select sales_tip into v_t from public.products where id = v_p;
    begin update public.products set sales_tip = repeat('а', 301) where id = v_p; exception when others then v_err := sqlerrm; end;

    insert into public.sales_hints (store_id, day, slot, product_id) values (v_s, current_date, 1, v_p);
    insert into public.sales_hints (store_id, day, slot, product_id) values (v_s, current_date, 1, v_p) on conflict do nothing;
    select count(*) into v_n from public.sales_hints where store_id = v_s and day = current_date and product_id = v_p;
    begin insert into public.sales_hints (store_id, day, slot, product_id) values (v_s, current_date, 0, v_p); exception when others then v_err2 := sqlerrm; end;

    delete from public.products where id = v_p;
    select count(*)::text into v_t2 from public.sales_hints where product_id = v_p;
    raise exception 'ROLLBACK';
  exception when others then
    if sqlerrm = 'ROLLBACK' then
      test := 'H4 the tip is saved and read back';
      passed := v_t = 'Предложете при суха кожа.'; detail := v_t; return next;
      test := 'H5 a tip over 300 characters is refused';
      passed := v_err like '%products_sales_tip_length%'; detail := coalesce(v_err, 'accepted'); return next;
      test := 'H6 one slot per store and day (second insert ignored)';
      passed := v_n = 1; detail := v_n::text; return next;
      test := 'H7 slot 0 is refused';
      passed := v_err2 like '%sales_hints_slot_check%'; detail := coalesce(v_err2, 'accepted'); return next;
      test := 'H8 deleting the product deletes its hints';
      passed := v_t2 = '0'; detail := v_t2; return next;
    else
      test := 'H4-H8'; passed := false; detail := 'unexpected: ' || sqlerrm; return next;
    end if;
  end;
end $$;

select * from pg_temp.sh_tests();
