-- Tests for migration 20261202_ceo_role_turnover. Run against STAGING first
-- (then production), after the migration, in the SQL Editor. Every change runs
-- in its own sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (23 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
-- Returns the probe's value as text, or 'ERR <sqlstate>' when something fails.
create or replace function pg_temp.ceo_probe(p_setup text, p_probe text)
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

-- Two admins and a seller to try things on (changes are rolled back).
create or replace function pg_temp.ceo_a() returns uuid language sql as $$
  select id from public.users where role = 'admin' and not ('ceo' = any (roles)) order by created_at limit 1 $$;
create or replace function pg_temp.ceo_b() returns uuid language sql as $$
  select id from public.users where role = 'admin' and id <> pg_temp.ceo_a() order by created_at limit 1 $$;
create or replace function pg_temp.ceo_s() returns uuid language sql as $$
  select id from public.users where role = 'seller' order by created_at limit 1 $$;
-- "Signed in as" this account for the rest of the sub-transaction.
create or replace function pg_temp.as_user(p uuid) returns text language sql as $$
  select format('select set_config(%L, %L, true)', 'request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text) $$;
-- B becomes CEO (as the SQL Editor), then the given statement.
create or replace function pg_temp.with_ceo_b(p_then text) returns text language sql as $$
  select format('update public.users set roles = %L where id = %L; ', '{ceo,admin}', pg_temp.ceo_b()) || p_then $$;

select * from (values
  ('C1 the SQL Editor can make someone CEO; Администратор stays, role admin',
   pg_temp.ceo_probe(format('update public.users set roles = %L where id = %L', '{admin,ceo}', pg_temp.ceo_b()),
                     format('select role || '' '' || roles::text from public.users where id = %L', pg_temp.ceo_b()))
   = 'admin {ceo,admin}'),
  ('C2 CEO without Администратор is refused',
   pg_temp.ceo_probe(format('update public.users set roles = %L where id = %L', '{ceo}', pg_temp.ceo_b()), 'select 1')
   = 'ERR 23514'),
  ('C3 an admin who is not CEO cannot make a seller CEO',
   pg_temp.ceo_probe(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set roles = %L where id = %L', '{ceo,admin}', pg_temp.ceo_s()), 'select 1')
   = 'ERR 42501'),
  ('C4 ... nor themselves',
   pg_temp.ceo_probe(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set roles = %L where id = %L', '{ceo,admin}', pg_temp.ceo_a()), 'select 1')
   = 'ERR 42501'),
  ('C5 ... nor take CEO away from a CEO',
   pg_temp.ceo_probe(pg_temp.with_ceo_b(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set roles = %L where id = %L', '{admin}', pg_temp.ceo_b())), 'select 1')
   = 'ERR 42501'),
  ('C6 ... nor deactivate a CEO',
   pg_temp.ceo_probe(pg_temp.with_ceo_b(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set is_active = false where id = %L', pg_temp.ceo_b())), 'select 1')
   = 'ERR 42501'),
  ('C7 ... but may still fix a CEO''s name',
   pg_temp.ceo_probe(pg_temp.with_ceo_b(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set display_name = %L where id = %L', 'Тест CEO', pg_temp.ceo_b())),
                     format('select display_name || '' '' || roles::text from public.users where id = %L', pg_temp.ceo_b()))
   = 'Тест CEO {ceo,admin}'),
  ('C8 an admin still manages ordinary accounts',
   pg_temp.ceo_probe(pg_temp.as_user(pg_temp.ceo_a()) || format('; update public.users set roles = %L where id = %L', '{seller,driver}', pg_temp.ceo_s()),
                     format('select roles::text from public.users where id = %L', pg_temp.ceo_s()))
   = '{seller,driver}'),
  ('C9 a CEO gives CEO to another admin',
   pg_temp.ceo_probe(pg_temp.with_ceo_b(pg_temp.as_user(pg_temp.ceo_b()) || format('; update public.users set roles = %L where id = %L', '{ceo,admin}', pg_temp.ceo_a())),
                     format('select roles::text from public.users where id = %L', pg_temp.ceo_a()))
   = '{ceo,admin}'),
  ('C10 roles keep a fixed order, CEO first',
   pg_temp.ceo_probe(pg_temp.with_ceo_b(format('update public.users set roles = %L where id = %L', '{ceo,admin,driver}', pg_temp.ceo_b())),
                     format('select roles::text from public.users where id = %L', pg_temp.ceo_b()))
   = '{ceo,admin,driver}'),
  ('T1 the sums are for the server only (not anon, not authenticated)',
   not has_function_privilege('anon', 'public.sales_turnover_by_day(date,date)', 'execute')
   and not has_function_privilege('authenticated', 'public.sales_turnover_by_day(date,date)', 'execute')
   and not has_function_privilege('anon', 'public.sales_profit_by_day(date,date)', 'execute')
   and not has_function_privilege('authenticated', 'public.sales_profit_by_day(date,date)', 'execute')
   and has_function_privilege('service_role', 'public.sales_turnover_by_day(date,date)', 'execute')
   and has_function_privilege('service_role', 'public.sales_profit_by_day(date,date)', 'execute')
   and not has_function_privilege('authenticated', 'public.sales_by_product(date,date)', 'execute')
   and has_function_privilege('service_role', 'public.sales_by_product(date,date)', 'execute')
   and not has_function_privilege('authenticated', 'public.stale_stock(int)', 'execute')
   and has_function_privilege('service_role', 'public.stale_stock(int)', 'execute')),
  ('T2 turnover for the last year equals the plain sum of the sales',
   (select coalesce(sum(revenue), 0) from public.sales_turnover_by_day(current_date - 365, current_date))
   = (select coalesce(sum(quantity * sale_price), 0) from public.sales
      where voided = false and sale_date between current_date - 365 and current_date)),
  ('T3 turnover per day, store and seller has one row each',
   not exists (select 1 from public.sales_turnover_by_day(current_date - 365, current_date)
               group by sale_date, store_id, sold_by having count(*) > 1)),
  ('T3b per seller adds up to the plain sum for each seller (last 90 days)',
   not exists (
     select 1 from (select coalesce(sold_by::text, '-') k, sum(revenue) r from public.sales_turnover_by_day(current_date - 90, current_date) group by 1) f
     full join (select coalesce(sold_by::text, '-') k, sum(quantity * sale_price) r from public.sales
                where voided = false and sale_date between current_date - 90 and current_date group by 1) p
       on p.k = f.k
     where f.r is distinct from p.r)),
  ('T3c by store, seller and product adds up to the turnover (last 90 days)',
   (select coalesce(sum(revenue), 0) from public.sales_by_product(current_date - 90, current_date))
   = (select coalesce(sum(revenue), 0) from public.sales_turnover_by_day(current_date - 90, current_date))),
  ('T4 profit: same turnover, costed part never above it, cost not negative',
   (select coalesce(sum(revenue), 0) from public.sales_profit_by_day(current_date - 90, current_date))
   = (select coalesce(sum(revenue), 0) from public.sales_turnover_by_day(current_date - 90, current_date))
   and not exists (select 1 from public.sales_profit_by_day(current_date - 90, current_date)
                   where revenue_with_cost > revenue + 0.001 or cost < 0)),
  ('T5 a made-up sale: 2 units from a batch at 1.00, 1 unit at the catalogue 2.00 = cost 4.00 of 15.00',
   pg_temp.ceo_probe(
     format($f$
       update public.products set cost_price = 2 where id = (select id from public.products order by created_at limit 1);
       with p as (select id from public.products order by created_at limit 1),
            st as (select id from public.stores order by created_at limit 1),
            s as (insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_date)
                  select p.id, st.id, %1$L, 3, 5, '1999-01-04' from p, st returning id, product_id, store_id)
       insert into public.stock_movements (product_id, store_id, type, quantity, unit_cost, sale_id, created_by)
       select s.product_id, s.store_id, 'sell', -2, 1, s.id, %1$L from s
     $f$, pg_temp.ceo_a()),
     $q$select (revenue = 15 and revenue_with_cost = 15 and cost = 4)::text from public.sales_profit_by_day('1999-01-04', '1999-01-04')$q$)
   = 'true'),
  ('T6 a made-up sale with no cost anywhere stays out of the costed part',
   pg_temp.ceo_probe(
     format($f$
       update public.products set cost_price = null where id = (select id from public.products order by created_at limit 1);
       insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_date)
       select (select id from public.products order by created_at limit 1), (select id from public.stores order by created_at limit 1), %L, 2, 5, '1999-01-04'
     $f$, pg_temp.ceo_a()),
     $q$select (revenue = 10 and revenue_with_cost = 0 and cost = 0)::text from public.sales_profit_by_day('1999-01-04', '1999-01-04')$q$)
   = 'true'),
  ('S1 stagnant stock: every row has stock and no sale there in 60 days',
   not exists (select 1 from public.stale_stock(60) x
               where x.units <= 0
                  or exists (select 1 from public.sales s where s.store_id = x.store_id and s.product_id = x.product_id
                             and s.voided = false and s.sale_date >= current_date - 60))),
  ('S2 stagnant stock: once sold today in that store it is no longer stagnant there',
   (select count(*) from public.stale_stock(60)) = 0
   or pg_temp.ceo_probe(
        format($f$
          insert into public.sales (product_id, store_id, sold_by, quantity, sale_price, sale_date)
          select x.product_id, x.store_id, %L, 1, 1, current_date
          from public.stale_stock(60) x order by x.value desc, x.product_id limit 1
        $f$, pg_temp.ceo_a()),
        'select count(*) from public.stale_stock(60)')
      = ((select count(*) from public.stale_stock(60)) - 1)::text),
  ('K1 the switch exists, one row, off by default',
   (select count(*) = 1 and bool_and(not admins_see_figures) from public.ceo_settings)),
  ('K2 a signed-in admin cannot read the switch table',
   pg_temp.ceo_probe('set local role authenticated; ' || pg_temp.as_user(pg_temp.ceo_a()), 'select count(*) from public.ceo_settings')
   = 'ERR 42501'),
  ('K3 only one row is allowed',
   pg_temp.ceo_probe('insert into public.ceo_settings (id) values (2)', 'select 1')
   = 'ERR 23514')
) as t(test, passed);
