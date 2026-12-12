-- Tests for migration 20270101_cash_closes. Run against STAGING first (then
-- production), after the migration, in the SQL Editor. Changes are rolled back.
-- Every row should read passed = true (8 rows).

create or replace function pg_temp.cc_probe(p_setup text, p_probe text)
returns text language plpgsql as $$
declare v text;
begin
  execute p_setup;
  execute p_probe into v;
  raise exception 'ROLLBACK:%', coalesce(v, '<null>');
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return 'ERR ' || sqlstate;
end $$;

create or replace function pg_temp.cc_store() returns uuid language sql as $$
  select id from public.stores order by name limit 1 $$;
create or replace function pg_temp.cc_user() returns uuid language sql as $$
  select id from public.users order by created_at limit 1 $$;

create or replace function pg_temp.cc_insert(p_cols text, p_vals text) returns text language sql as $$
  select format('insert into public.cash_closes (store_id, day, created_by, %s) values (%L, ''2030-01-02'', %L, %s)',
                p_cols, pg_temp.cc_store(), pg_temp.cc_user(), p_vals) $$;

select * from (values
  ('C1 the counts are for the server only',
   not has_table_privilege('authenticated', 'public.cash_closes', 'select')
   and not has_table_privilege('anon', 'public.cash_closes', 'select')
   and not has_table_privilege('authenticated', 'public.cash_closes', 'insert')
   and has_table_privilege('service_role', 'public.cash_closes', 'insert')
   and has_table_privilege('service_role', 'public.cash_closes', 'select')),
  ('C2 the server cannot delete a count or change its numbers, only the note',
   not has_table_privilege('service_role', 'public.cash_closes', 'delete')
   and not has_column_privilege('service_role', 'public.cash_closes', 'counted', 'update')
   and has_column_privilege('service_role', 'public.cash_closes', 'note', 'update')),
  ('C3 a count is kept and the difference is counted minus expected',
   pg_temp.cc_probe(pg_temp.cc_insert('counted, expected, left_for_tomorrow', '245.50, 250.00, 50'),
                    $$select difference::text from public.cash_closes where day = '2030-01-02'$$) = '-4.50'),
  ('C4 two counts the same day are both kept',
   pg_temp.cc_probe(pg_temp.cc_insert('counted, expected', '10, 10') || ';' || pg_temp.cc_insert('counted, expected', '11, 10'),
                    $$select count(*)::text from public.cash_closes where day = '2030-01-02'$$) = '2'),
  ('C5 a negative count is refused',
   pg_temp.cc_probe(pg_temp.cc_insert('counted, expected', '-1, 0'), 'select 1') = 'ERR 23514'),
  ('C6 more left for tomorrow than counted is refused',
   pg_temp.cc_probe(pg_temp.cc_insert('counted, expected, left_for_tomorrow', '10, 10, 20'), 'select 1') = 'ERR 23514'),
  ('C7 RLS is on',
   (select relrowsecurity from pg_class where oid = 'public.cash_closes'::regclass)),
  ('C8 a note longer than 500 letters is refused',
   pg_temp.cc_probe(pg_temp.cc_insert('counted, expected, note', format('1, 1, %L', repeat('а', 501))), 'select 1') = 'ERR 23514')
) as t(test, passed);
