-- Tests for migration 20270101_store_pickups (вземане от обект А за обект Б). Run
-- against STAGING first, after the migration, in the SQL Editor. Every made-up row
-- is written inside a sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (11 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.sp_probe(p_setup text, p_probe text)
returns text language plpgsql as $$
declare v text;
begin
  execute p_setup;
  execute p_probe into v;
  raise exception 'ROLLBACK:%', coalesce(v, '<null>');
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.sp_user() returns uuid language sql as $$
  select id from public.users where is_active is not false order by created_at limit 1 $$;
-- Two active stores that are not Офис: A gives, B gets.
create or replace function pg_temp.sp_a() returns uuid language sql as $$
  select id from public.stores where is_active and not coalesce(is_warehouse, false) and not coalesce(is_transit, false) order by name limit 1 $$;
create or replace function pg_temp.sp_b() returns uuid language sql as $$
  select id from public.stores where is_active and not coalesce(is_warehouse, false) and not coalesce(is_transit, false) order by name offset 1 limit 1 $$;
create or replace function pg_temp.sp_office() returns uuid language sql as $$
  select id from public.stores where is_warehouse and is_active limit 1 $$;

-- A made-up product with 5 units in store A and a pickup of 3 of them for B.
create or replace function pg_temp.sp_setup() returns text language sql as $$
  select format($f$
    insert into public.products (id, name, internal_barcode, label_kind, status)
      values ('00000000-0000-4000-8000-000000009971', 'Тест вземане', 'ZZSP' || floor(random() * 1e9)::text, 'full', 'active');
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
      values ('00000000-0000-4000-8000-000000009971', %2$L, 5, 1.5);
    select public.create_store_pickup(%1$L, %2$L, %3$L,
      '[{"product_id":"00000000-0000-4000-8000-000000009971","qty":3}]'::jsonb);
  $f$, pg_temp.sp_user(), pg_temp.sp_a(), pg_temp.sp_b()) $$;

create or replace function pg_temp.sp_id() returns text language sql as $$
  select $q$(select id from public.store_pickups where lines @> '[{"product_id":"00000000-0000-4000-8000-000000009971"}]')$q$ $$;

create or replace function pg_temp.sp_qty(p_store uuid) returns text language sql as $$
  select format($q$(select coalesce(sum(quantity_remaining), 0) from public.stock_batches
     where product_id = '00000000-0000-4000-8000-000000009971' and store_id = %L)$q$, p_store) $$;

with t(n, name, got, want) as (values
  (1, 'таблицата е само за service_role',
     (select (has_table_privilege('authenticated', 'public.store_pickups', 'SELECT')
           or has_function_privilege('authenticated', 'public.mark_store_pickup_picked(uuid, uuid, jsonb)', 'EXECUTE')
           or has_function_privilege('anon', 'public.create_store_pickup(uuid, uuid, uuid, jsonb, uuid, date, uuid, uuid)', 'EXECUTE'))::text),
     'false'),
  (2, 'одобреното вземане чака отделяне и нищо не мърда',
     pg_temp.sp_probe(pg_temp.sp_setup(),
       format('select (select status from public.store_pickups where id = %s) || '':'' || %s', pg_temp.sp_id(), pg_temp.sp_qty(pg_temp.sp_a()))),
     'approved:5'),
  (3, 'не се взема от Офис',
     left(pg_temp.sp_probe(format($s$ select public.create_store_pickup(%L, %L, %L, '[{"product_id":"00000000-0000-4000-8000-000000000001","qty":1}]') $s$,
       pg_temp.sp_user(), pg_temp.sp_office(), pg_temp.sp_b()), 'select 1'), 9),
     'ERR P0001'),
  (4, 'обект А отбелязва „Отделих ги“',
     pg_temp.sp_probe(pg_temp.sp_setup() || format('select public.mark_store_pickup_set_aside(%s, %L);', pg_temp.sp_id(), pg_temp.sp_user()),
       format('select status from public.store_pickups where id = %s', pg_temp.sp_id())),
     'set_aside'),
  (5, '„Взех ги“ мести бройките от А в Офис',
     pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%s, %L, '[]');$s$, pg_temp.sp_id(), pg_temp.sp_user()),
       format('select (select status from public.store_pickups where id = %s) || '':'' || %s || '':'' || %s',
         pg_temp.sp_id(), pg_temp.sp_qty(pg_temp.sp_a()), pg_temp.sp_qty(pg_temp.sp_office()))),
     'picked:2:3'),
  (6, 'шофьорът може да вземе по-малко',
     pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%s, %L,
         '[{"product_id":"00000000-0000-4000-8000-000000009971","qty":2}]');$s$, pg_temp.sp_id(), pg_temp.sp_user()),
       format($q$select (select l->>'picked_qty' from public.store_pickups, jsonb_array_elements(lines) l where id = %s) || ':' || %s$q$,
         pg_temp.sp_id(), pg_temp.sp_qty(pg_temp.sp_a()))),
     '2:3'),
  (7, 'повече от наличното не се взема',
     left(pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%s, %L,
         '[{"product_id":"00000000-0000-4000-8000-000000009971","qty":9}]');$s$, pg_temp.sp_id(), pg_temp.sp_user()), 'select 1'), 9),
     'ERR P0001'),
  (8, 'нищо взето не се приема',
     left(pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%s, %L,
         '[{"product_id":"00000000-0000-4000-8000-000000009971","qty":0}]');$s$, pg_temp.sp_id(), pg_temp.sp_user()), 'select 1'), 9),
     'ERR P0001'),
  (9, 'Офис го слага в нова пратка за Б',
     pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%1$s, %2$L, '[]');
                                                    select public.ship_store_pickup(%1$s, %2$L, null);$s$, pg_temp.sp_id(), pg_temp.sp_user()),
       format($q$select p.status || ':' || (sh.store_id = %L)::text || ':' || sl.qty
                 from public.store_pickups p join public.shipments sh on sh.id = p.shipment_id
                 join public.shipment_lines sl on sl.shipment_id = sh.id and sl.product_id = '00000000-0000-4000-8000-000000009971'
                 where p.id = %s$q$, pg_temp.sp_b(), pg_temp.sp_id())),
     'shipped:true:3'),
  (10, 'след взимане не се отказва',
     left(pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.mark_store_pickup_picked(%1$s, %2$L, '[]');
                                                         select public.cancel_store_pickup(%1$s, %2$L, 'няма нужда');$s$, pg_temp.sp_id(), pg_temp.sp_user()), 'select 1'), 9),
     'ERR P0001'),
  (11, 'преди взимане се отказва с причина',
     pg_temp.sp_probe(pg_temp.sp_setup() || format($s$select public.cancel_store_pickup(%s, %L, 'вече не трябва');$s$, pg_temp.sp_id(), pg_temp.sp_user()),
       format('select status || '':'' || %s from public.store_pickups where id = %s', pg_temp.sp_qty(pg_temp.sp_a()), pg_temp.sp_id())),
     'cancelled:5')
)
select n, name, got, want, got is not distinct from want as passed from t order by n;
