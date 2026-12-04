-- Tests for migration 20261209_task_claims („Поемам“). Run against STAGING first,
-- after the migration, in the SQL Editor. Every made-up row is created inside a
-- sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (10 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.cl_probe(p_setup text, p_probe text)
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

create or replace function pg_temp.cl_admin() returns uuid language sql as $$
  select id from public.users where 'admin' = any (roles) and is_active is not false order by created_at limit 1 $$;
-- A seller of a store (not an admin, not Офис): their store gets the made-up shipment.
create or replace function pg_temp.cl_seller() returns uuid language sql as $$
  select u.id from public.users u join public.stores s on s.id = u.store_id
  where not (u.roles && array['admin', 'office']) and u.is_active is not false and not s.is_warehouse
  order by u.created_at limit 1 $$;
create or replace function pg_temp.cl_store() returns uuid language sql as $$
  select store_id from public.users where id = pg_temp.cl_seller() $$;

-- A made-up delivery (received, not labelled), a trip with one shipment being
-- packed, and an open problem. Fixed ids end in 9981…9986.
create or replace function pg_temp.cl_setup() returns text language sql as $$
  select format($f$
    insert into public.products (id, name, internal_barcode, label_kind, status)
      values ('00000000-0000-4000-8000-000000009981', 'Тест поемам', 'ZZCL' || floor(random() * 1e9)::text, 'full', 'active');
    insert into public.deliveries (id, number, status, created_by)
      values ('00000000-0000-4000-8000-000000009982', -9998, 'in_progress', %1$L);
    insert into public.delivery_items (id, delivery_id, product_id, quantity, unit_cost, received_qty)
      values ('00000000-0000-4000-8000-000000009983', '00000000-0000-4000-8000-000000009982',
              '00000000-0000-4000-8000-000000009981', 5, 1, 5);
    insert into public.delivery_events (delivery_id, delivery_item_id, type, qty, created_by, created_at)
      values ('00000000-0000-4000-8000-000000009982', '00000000-0000-4000-8000-000000009983', 'received', 5, %1$L, now() - interval '20 hours');
    insert into public.trips (id, status, created_by)
      values ('00000000-0000-4000-8000-000000009984', 'open', %1$L);
    insert into public.shipments (id, trip_id, store_id, status, created_by)
      values ('00000000-0000-4000-8000-000000009985', '00000000-0000-4000-8000-000000009984', %2$L, 'packing', %1$L);
    insert into public.delivery_signals (id, delivery_id, step, reason, created_by)
      values ('00000000-0000-4000-8000-000000009986', '00000000-0000-4000-8000-000000009982', 'receive', 'other', %1$L);
  $f$, pg_temp.cl_admin(), pg_temp.cl_store()) $$;

-- The shipment sent to the store (the store can accept it).
create or replace function pg_temp.cl_sent() returns text language sql as $$
  select format($f$
    update public.shipments set status = 'sent', packed_at = now() - interval '2 hours', packed_by = %1$L,
           sent_at = now() - interval '1 hour', sent_by = %1$L
    where id = '00000000-0000-4000-8000-000000009985';
    update public.trips set status = 'departed', departed_at = now() - interval '1 hour'
    where id = '00000000-0000-4000-8000-000000009984';
  $f$, pg_temp.cl_admin()) $$;

-- Owner of one made-up task in the timeline: 'admin', 'seller', 'none'.
create or replace function pg_temp.cl_owner(p_kind text, p_ref text) returns text language sql as $$
  select format($q$select case when owner_id is null then 'none' when owner_id = pg_temp.cl_admin() then 'admin'
                          when owner_id = pg_temp.cl_seller() then 'seller' else owner_id::text end
           from public.task_timeline(now() - interval '7 days') where kind = %L and ref_id = %L$q$, p_kind, p_ref) $$;

select * from (values
  ('C1 claims and the functions are for the server only',
   not has_table_privilege('authenticated', 'public.task_claims', 'select')
   and not has_table_privilege('anon', 'public.task_claims', 'select')
   and not has_function_privilege('authenticated', 'public.claim_task(text, uuid, uuid, boolean)', 'execute')
   and not has_function_privilege('anon', 'public.claim_task(text, uuid, uuid, boolean)', 'execute')
   and not has_function_privilege('authenticated', 'public.task_is_open(text, uuid)', 'execute')
   and has_function_privilege('service_role', 'public.claim_task(text, uuid, uuid, boolean)', 'execute')),
  ('C2 an admin takes the labelling: the delivery is on their name',
   pg_temp.cl_probe(pg_temp.cl_setup() || format($f$select public.claim_task('label', '00000000-0000-4000-8000-000000009982', %L, true);$f$, pg_temp.cl_admin()),
     pg_temp.cl_owner('label', '00000000-0000-4000-8000-000000009982')) = 'admin'),
  ('C3 packing is taken per trip: its shipment is on their name',
   pg_temp.cl_probe(pg_temp.cl_setup() || format($f$select public.claim_task('pack', '00000000-0000-4000-8000-000000009984', %L, true);$f$, pg_temp.cl_admin()),
     pg_temp.cl_owner('pack', '00000000-0000-4000-8000-000000009985')) = 'admin'),
  ('C4 the store cannot take a shipment that has not left yet',
   pg_temp.cl_probe(pg_temp.cl_setup(),
     format($q$select public.claim_task('store', '00000000-0000-4000-8000-000000009985', %L, true)$q$, pg_temp.cl_seller())) = 'closed'),
  ('C5 a seller of the store takes the sent shipment',
   pg_temp.cl_probe(pg_temp.cl_setup() || pg_temp.cl_sent() || format($f$select public.claim_task('store', '00000000-0000-4000-8000-000000009985', %L, true);$f$, pg_temp.cl_seller()),
     pg_temp.cl_owner('store', '00000000-0000-4000-8000-000000009985')) = 'seller'),
  ('C6 a seller may not take labelling or a problem',
   pg_temp.cl_probe(pg_temp.cl_setup(),
     format($q$select public.claim_task('label', '00000000-0000-4000-8000-000000009982', %L, true)$q$, pg_temp.cl_seller())) like 'ERR 42501%'
   and pg_temp.cl_probe(pg_temp.cl_setup(),
     format($q$select public.claim_task('problem', '00000000-0000-4000-8000-000000009986', %L, true)$q$, pg_temp.cl_seller())) like 'ERR 42501%'),
  ('C7 someone else may take it over; only the one who has it can let go',
   pg_temp.cl_probe(pg_temp.cl_setup() || pg_temp.cl_sent() || format($f$
       select public.claim_task('store', '00000000-0000-4000-8000-000000009985', %1$L, true);
       select public.claim_task('store', '00000000-0000-4000-8000-000000009985', %2$L, true);$f$, pg_temp.cl_seller(), pg_temp.cl_admin()),
     format($q$select public.claim_task('store', '00000000-0000-4000-8000-000000009985', %L, false)
               || ' ' || (%s)$q$, pg_temp.cl_seller(), pg_temp.cl_owner('store', '00000000-0000-4000-8000-000000009985'))) = 'not_yours admin'),
  ('C8 letting go of an open task takes the name off',
   pg_temp.cl_probe(pg_temp.cl_setup() || format($f$
       select public.claim_task('problem', '00000000-0000-4000-8000-000000009986', %1$L, true);
       select public.claim_task('problem', '00000000-0000-4000-8000-000000009986', %1$L, false);$f$, pg_temp.cl_admin()),
     pg_temp.cl_owner('problem', '00000000-0000-4000-8000-000000009986')) = 'none'),
  ('C9 once done, the task cannot be let go: it stays on the name',
   pg_temp.cl_probe(pg_temp.cl_setup() || format($f$
       select public.claim_task('label', '00000000-0000-4000-8000-000000009982', %1$L, true);
       update public.delivery_items set labelled_qty = 5 where id = '00000000-0000-4000-8000-000000009983';
       insert into public.delivery_events (delivery_id, delivery_item_id, type, qty, created_by)
         values ('00000000-0000-4000-8000-000000009982', '00000000-0000-4000-8000-000000009983', 'labelled', 5, %1$L);$f$, pg_temp.cl_admin()),
     format($q$select public.claim_task('label', '00000000-0000-4000-8000-000000009982', %L, false)
               || ' ' || (%s)$q$, pg_temp.cl_admin(), pg_temp.cl_owner('label', '00000000-0000-4000-8000-000000009982'))) = 'closed admin'),
  ('C10 real data: the timeline still works, nothing done before it started',
   not exists (select 1 from public.task_timeline(now() - interval '90 days')
               where started_at is null or done_at < started_at - interval '1 minute'))
) as t(test, passed);
