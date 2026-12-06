-- Tests for migration 20261208_ceo_store_targets. Run against STAGING first
-- (then production), after the migration, in the SQL Editor. Changes are rolled
-- back. Every row should read passed = true (5 rows).

create or replace function pg_temp.st_probe(p_setup text, p_probe text)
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

create or replace function pg_temp.st_store() returns uuid language sql as $$
  select id from public.stores order by name limit 1 $$;

select * from (values
  ('P1 the plan is for the server only',
   not has_table_privilege('authenticated', 'public.store_targets', 'select')
   and not has_table_privilege('anon', 'public.store_targets', 'select')
   and has_table_privilege('service_role', 'public.store_targets', 'insert')),
  ('P2 a plan for a month is kept',
   pg_temp.st_probe(format($f$insert into public.store_targets (store_id, month, revenue) values (%L, '2030-01-01', 12000)$f$, pg_temp.st_store()),
                    $$select revenue::text from public.store_targets where month = '2030-01-01'$$) = '12000.00'),
  ('P3 the month is its first day only',
   pg_temp.st_probe(format($f$insert into public.store_targets (store_id, month, revenue) values (%L, '2030-01-15', 1)$f$, pg_temp.st_store()), 'select 1') = 'ERR 23514'),
  ('P4 a plan of 0 is refused',
   pg_temp.st_probe(format($f$insert into public.store_targets (store_id, month, revenue) values (%L, '2030-01-01', 0)$f$, pg_temp.st_store()), 'select 1') = 'ERR 23514'),
  ('P5 one plan per store and month',
   pg_temp.st_probe(format($f$insert into public.store_targets (store_id, month, revenue) values (%1$L, '2030-01-01', 5), (%1$L, '2030-01-01', 6)$f$, pg_temp.st_store()), 'select 1') = 'ERR 23505')
) as t(test, passed);
