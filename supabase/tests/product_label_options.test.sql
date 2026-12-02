-- Tests for migration 20261202_product_label_options. Run against STAGING (SQL Editor),
-- after the migration. A synthetic product named 'TEST label options'; the scenario ends
-- by raising 'ROLLBACK', so nothing stays. Every row should read passed = true (5 rows).

create or replace function pg_temp.lo_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare v_p uuid; v_t text; v_t2 text; v_err text; v_err2 text; v_n int;
begin
  test := 'O1 the column is there, jsonb, not null, default {}';
  select format('%s|%s|%s', data_type, is_nullable, column_default) into v_t
  from information_schema.columns
  where table_schema = 'public' and table_name = 'products' and column_name = 'label_options';
  passed := v_t like 'jsonb|NO|''{}''::jsonb%';
  detail := coalesce(v_t, 'missing');
  return next;

  test := 'O2 every existing product has an object ({} until set)';
  select count(*) into v_n from public.products where label_options is null or jsonb_typeof(label_options) <> 'object';
  passed := v_n = 0;
  detail := format('not an object=%s', v_n);
  return next;

  begin
    insert into public.products (name, status, price) values ('TEST label options', 'inactive', 1) returning id into v_p;
    select label_options::text into v_t from public.products where id = v_p;
    update public.products set label_options = '{"sheet":"5x13","barcode":false,"rotate":90,"extra":"Само за външна употреба"}' where id = v_p;
    select label_options->>'sheet' || '|' || (label_options->>'barcode') || '|' || (label_options->>'rotate') || '|' || (label_options->>'extra')
      into v_t2 from public.products where id = v_p;
    begin update public.products set label_options = '[]' where id = v_p; exception when others then v_err := sqlerrm; end;
    begin update public.products set label_options = null where id = v_p; exception when others then v_err2 := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    if sqlerrm = 'ROLLBACK' then
      test := 'O3 a new product starts with {}';
      passed := v_t = '{}'; detail := v_t; return next;
      test := 'O4 settings are saved and read back';
      passed := v_t2 = '5x13|false|90|Само за външна употреба'; detail := v_t2; return next;
      test := 'O5 a non-object and null are refused';
      passed := v_err like '%products_label_options_object%' and v_err2 like '%null%';
      detail := format('array: %s / null: %s', v_err, v_err2); return next;
    else
      test := 'O3-O5'; passed := false; detail := 'unexpected: ' || sqlerrm; return next;
    end if;
  end;
end $$;

select * from pg_temp.lo_tests();
