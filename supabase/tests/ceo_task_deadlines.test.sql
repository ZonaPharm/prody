-- Tests for migration 20261207_ceo_task_deadlines. Run against STAGING first
-- (then production), after the migration, in the SQL Editor. Every made-up row
-- is created inside a sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (12 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.dl_probe(p_setup text, p_probe text)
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

create or replace function pg_temp.dl_admin() returns uuid language sql as $$
  select id from public.users where role = 'admin' order by created_at limit 1 $$;
create or replace function pg_temp.dl_store() returns uuid language sql as $$
  select id from public.stores where not is_warehouse order by name limit 1 $$;

-- A made-up delivery (one line, 5 received, needs a label), a trip with a
-- planned driver and one shipment, and an open problem. Fixed ids end in 9999.
create or replace function pg_temp.dl_setup() returns text language sql as $$
  select format($f$
    insert into public.products (id, name, internal_barcode, label_kind, status)
      values ('00000000-0000-4000-8000-000000009991', 'Тест срокове', 'ZZDL' || floor(random() * 1e9)::text, 'full', 'active');
    insert into public.deliveries (id, number, status, created_by, created_at)
      values ('00000000-0000-4000-8000-000000009992', -9999, 'in_progress', %1$L, now() - interval '30 hours');
    insert into public.delivery_items (id, delivery_id, product_id, quantity, unit_cost, received_qty)
      values ('00000000-0000-4000-8000-000000009993', '00000000-0000-4000-8000-000000009992',
              '00000000-0000-4000-8000-000000009991', 5, 1, 5);
    insert into public.delivery_events (delivery_id, delivery_item_id, type, qty, created_by, created_at)
      values ('00000000-0000-4000-8000-000000009992', '00000000-0000-4000-8000-000000009993', 'received', 5, %1$L, now() - interval '20 hours');
    insert into public.trips (id, status, created_by, planned_driver_id)
      values ('00000000-0000-4000-8000-000000009994', 'open', %1$L, %1$L);
    insert into public.shipments (id, trip_id, store_id, status, created_by, created_at)
      values ('00000000-0000-4000-8000-000000009995', '00000000-0000-4000-8000-000000009994', %2$L, 'packing', %1$L, now() - interval '10 hours');
    insert into public.delivery_signals (id, delivery_id, step, reason, created_by, created_at)
      values ('00000000-0000-4000-8000-000000009996', '00000000-0000-4000-8000-000000009992', 'receive', 'other', %1$L, now() - interval '5 hours');
  $f$, pg_temp.dl_admin(), pg_temp.dl_store()) $$;

-- The made-up rows as one line: kind:open|done[:owner] in a fixed order.
create or replace function pg_temp.dl_rows() returns text language sql as $$
  select $q$select string_agg(kind || ':' || case when done_at is null then 'open' else 'done' end
                              || case when owner_id is not null then ':owner' else '' end, ' ' order by kind)
           from public.task_timeline(now() - interval '7 days')
           where ref_id::text like '%9992' or ref_id::text like '%9995' or ref_id::text like '%9996'$q$ $$;

select * from (values
  ('D1 deadlines and timeline are for the server only',
   not has_table_privilege('authenticated', 'public.task_deadlines', 'select')
   and not has_table_privilege('anon', 'public.task_deadlines', 'select')
   and not has_function_privilege('authenticated', 'public.task_timeline(timestamptz)', 'execute')
   and not has_function_privilege('anon', 'public.task_timeline(timestamptz)', 'execute')
   and has_function_privilege('service_role', 'public.task_timeline(timestamptz)', 'execute')),
  ('D2 an unknown kind is refused',
   pg_temp.dl_probe($$insert into public.task_deadlines (kind, hours) values ('xyz', 5)$$, 'select 1') like 'ERR 23514%'),
  ('D3 a deadline of 0 hours is refused',
   pg_temp.dl_probe($$insert into public.task_deadlines (kind, hours) values ('pack', 0)$$, 'select 1') like 'ERR 23514%'),
  ('D4 a deadline of 24 h is kept',
   pg_temp.dl_probe($$insert into public.task_deadlines (kind, hours) values ('pack', 24) on conflict (kind) do update set hours = 24$$,
                    $$select hours::text from public.task_deadlines where kind = 'pack'$$) = '24.0'),
  ('D5 received but not labelled, packing and an open problem are open tasks',
   pg_temp.dl_probe(pg_temp.dl_setup(), pg_temp.dl_rows()) = 'label:open pack:open problem:open'),
  ('D6 the label task starts at the first receipt',
   pg_temp.dl_probe(pg_temp.dl_setup(),
     $$select (abs(extract(epoch from (now() - interval '20 hours' - started_at))) < 5)::text
       from public.task_timeline(now() - interval '7 days') where kind = 'label' and ref_id::text like '%9992'$$) = 'true'),
  ('D7 labelled: the label task is done, by whoever labelled',
   pg_temp.dl_probe(pg_temp.dl_setup() || format($f$
     update public.delivery_items set labelled_qty = 5 where id = '00000000-0000-4000-8000-000000009993';
     insert into public.delivery_events (delivery_id, delivery_item_id, type, qty, created_by)
       values ('00000000-0000-4000-8000-000000009992', '00000000-0000-4000-8000-000000009993', 'labelled', 5, %L);$f$, pg_temp.dl_admin()),
     $$select (done_by = pg_temp.dl_admin())::text from public.task_timeline(now() - interval '7 days')
       where kind = 'label' and ref_id::text like '%9992'$$) = 'true'),
  ('D8 packed: packing is done and sending is open, the planned driver owns it',
   pg_temp.dl_probe(pg_temp.dl_setup() || format($f$
     update public.shipments set status = 'packed', packed_at = now() - interval '2 hours', packed_by = %L
     where id = '00000000-0000-4000-8000-000000009995';$f$, pg_temp.dl_admin()),
     pg_temp.dl_rows()) = 'label:open pack:done problem:open send:open:owner'),
  ('D9 sent: sending is done and the store has to accept it',
   pg_temp.dl_probe(pg_temp.dl_setup() || format($f$
     update public.shipments set status = 'sent', packed_at = now() - interval '2 hours', packed_by = %1$L,
            sent_at = now() - interval '1 hour', sent_by = %1$L
     where id = '00000000-0000-4000-8000-000000009995';
     update public.trips set status = 'departed', departed_at = now() - interval '1 hour' where id = '00000000-0000-4000-8000-000000009994';$f$, pg_temp.dl_admin()),
     pg_temp.dl_rows()) = 'label:open pack:done problem:open send:done:owner store:open'),
  ('D10 received in the store and the problem solved: those are done too',
   pg_temp.dl_probe(pg_temp.dl_setup() || format($f$
     update public.shipments set status = 'received', packed_at = now() - interval '3 hours', packed_by = %1$L,
            sent_at = now() - interval '2 hours', sent_by = %1$L, received_at = now() - interval '1 hour', received_by = %1$L
     where id = '00000000-0000-4000-8000-000000009995';
     update public.trips set status = 'completed' where id = '00000000-0000-4000-8000-000000009994';
     update public.delivery_signals set status = 'resolved', resolution = 'other', resolved_by = %1$L, resolved_at = now()
     where id = '00000000-0000-4000-8000-000000009996';$f$, pg_temp.dl_admin()),
     pg_temp.dl_rows()) = 'label:open pack:done problem:done send:done:owner store:done'),
  ('D11 real data: every task has a start, and nothing is done before it started',
   not exists (select 1 from public.task_timeline(now() - interval '90 days')
               where started_at is null or done_at < started_at - interval '1 minute')),
  ('D12 real data: only the five kinds',
   not exists (select 1 from public.task_timeline(now() - interval '90 days')
               where kind not in ('label', 'pack', 'send', 'store', 'problem')))
) as t(test, passed);
