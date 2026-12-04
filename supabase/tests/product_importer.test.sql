-- Tests for migration 20261204_product_importer. Run against STAGING first (SQL Editor),
-- after the migration. A synthetic product named 'TEST importer'; the scenario ends by
-- raising 'ROLLBACK', so nothing stays. Every row should read passed = true (4 rows).

create or replace function pg_temp.imp_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare v_p uuid; v_t text; v_t2 text; v_err text;
begin
  test := 'V1 the column is there, text, may be empty';
  select format('%s|%s', data_type, is_nullable) into v_t
  from information_schema.columns
  where table_schema = 'public' and table_name = 'products' and column_name = 'importer';
  passed := v_t = 'text|YES';
  detail := coalesce(v_t, 'missing');
  return next;

  begin
    insert into public.products (name, status, price) values ('TEST importer', 'inactive', 1) returning id into v_p;
    select coalesce(importer, 'NULL') into v_t from public.products where id = v_p;
    update public.products set importer = 'Арома ЕООД, София', label_options = '{"importer":true,"importerPos":"bottom"}' where id = v_p;
    select importer || '|' || (label_options->>'importer') || '|' || (label_options->>'importerPos') into v_t2 from public.products where id = v_p;
    begin update public.products set importer = repeat('а', 151) where id = v_p; exception when others then v_err := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    if sqlerrm = 'ROLLBACK' then
      test := 'V2 a new product has no importer';
      passed := v_t = 'NULL'; detail := v_t; return next;
      test := 'V3 the importer and its label settings are saved and read back';
      passed := v_t2 = 'Арома ЕООД, София|true|bottom'; detail := v_t2; return next;
      test := 'V4 more than 150 characters is refused';
      passed := v_err like '%products_importer_length%'; detail := coalesce(v_err, 'accepted'); return next;
    else
      test := 'V2-V4'; passed := false; detail := 'unexpected: ' || sqlerrm; return next;
    end if;
  end;
end $$;

select * from pg_temp.imp_tests();
