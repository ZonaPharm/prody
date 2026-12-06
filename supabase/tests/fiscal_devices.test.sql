-- Tests for migration 20261211_fiscal_devices (касови апарати). Run against STAGING first,
-- after the migration, in the SQL Editor. Every made-up row is created inside a
-- sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (17 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.fd_probe(p_setup text, p_probe text)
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

-- Two active users and a store without a fiscal device.
create or replace function pg_temp.fd_user1() returns uuid language sql as $$
  select id from public.users where is_active is not false order by created_at, id limit 1 $$;
create or replace function pg_temp.fd_user2() returns uuid language sql as $$
  select id from public.users where is_active is not false order by created_at, id offset 1 limit 1 $$;
create or replace function pg_temp.fd_store() returns uuid language sql as $$
  select s.id from public.stores s
  where not exists (select 1 from public.fiscal_devices d where d.store_id = s.id and d.is_active)
  order by s.created_at, s.id limit 1 $$;

-- A device ZZ999901 whose numbers start at 41, a product, one sale row, and the two
-- users without a code, so the test does not depend on codes already given.
-- Fixed ids end in 99xx.
create or replace function pg_temp.fd_setup() returns text language sql as $$
  select format($f$
    update public.users set fiscal_operator_code = null where id in (%1$L, %2$L);
    insert into public.fiscal_devices (id, store_id, printer_id, serial_number, next_sale_seq)
      values ('00000000-0000-4000-8000-000000009901', %3$L, 'zz999901', 'ZZ999901', 41);
    insert into public.products (id, name, internal_barcode, label_kind, status, price)
      values ('00000000-0000-4000-8000-000000009902', 'Тест касов бон', 'ZZFD' || floor(random() * 1e9)::text, 'full', 'active', 5);
    insert into public.sales (id, product_id, store_id, sold_by, quantity, sale_price, sale_group_id, payment_method)
      values ('00000000-0000-4000-8000-000000009903', '00000000-0000-4000-8000-000000009902', %3$L, %1$L, 1, 5,
              '00000000-0000-4000-8000-000000009904', 'cash');
  $f$, pg_temp.fd_user1(), pg_temp.fd_user2(), pg_temp.fd_store()) $$;

create or replace function pg_temp.fd_block(p_user uuid, p_count int) returns text language sql as $$
  select format($f$select public.fiscal_reserve_block('00000000-0000-4000-8000-000000009901', %L, %s)$f$, p_user, p_count) $$;

-- The УНП of user 1 with sequence p_seq (their code read at run time).
create or replace function pg_temp.fd_unp(p_user uuid, p_seq int) returns text language sql as $$
  select 'ZZ999901-' || fiscal_operator_code || '-' || lpad(p_seq::text, 7, '0') from public.users where id = p_user $$;

-- Records receipt p_id for the sale group …9904 with УНП p_unp_sql (an SQL expression).
create or replace function pg_temp.fd_record(p_id text, p_user uuid, p_unp_sql text, p_number text default '17') returns text language sql as $$
  select format($f$
    select public.fiscal_record_receipt(%1$L, '00000000-0000-4000-8000-000000009901', %2$L, 'sale',
      '00000000-0000-4000-8000-000000009904', %3$s, 'cash', 5,
      jsonb_build_object('uniqueSaleNumber', %3$s, 'items', '[]'::jsonb),
      %4$L, '2026-12-05T10:00:00', 'ZZ999901', false, now())
  $f$, p_id, p_user, p_unp_sql, p_number) $$;

select 'F1 a block: next numbers of the device and a 4-digit seller code' as test,
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5),
    format($$select b.seq_from || '-' || b.seq_to || '|' || d.next_sale_seq || '|' || (u.fiscal_operator_code ~ '^[0-9]{4}$')
      from public.fiscal_unp_blocks b join public.fiscal_devices d on d.id = b.device_id join public.users u on u.id = b.user_id
      where b.device_id = '00000000-0000-4000-8000-000000009901' and b.user_id = %L$$, pg_temp.fd_user1())) = '41-45|46|true' as passed
union all
select 'F2 next block of the same seller: same code, following numbers',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 3),
    $$select string_agg(seq_from || '-' || seq_to, ',' order by seq_from) || '|' || count(distinct operator_code)
      from public.fiscal_unp_blocks where device_id = '00000000-0000-4000-8000-000000009901'$$) = '41-45,46-48|1'
union all
select 'F3 another seller gets another code',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';' || pg_temp.fd_block(pg_temp.fd_user2(), 5),
    $$select count(distinct operator_code)::text from public.fiscal_unp_blocks where device_id = '00000000-0000-4000-8000-000000009901'$$) = '2'
union all
select 'F4 a block is 1..500 numbers',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 0), 'select 1') like 'ERR 22023%'
  and pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 501), 'select 1') like 'ERR 22023%'
union all
select 'F5 an inactive device gives no numbers',
  pg_temp.fd_probe(pg_temp.fd_setup()
      || $f$; update public.fiscal_devices set is_active = false where id = '00000000-0000-4000-8000-000000009901'$f$
      || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5),
    'select 1') like 'ERR P0002%'
union all
select 'F6 a printed sale with a number from the seller''s block is recorded',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1())),
    $$select receipt_number || '|' || (unp ~ '^ZZ999901-[0-9]{4}-0000043$') from public.fiscal_receipts
      where id = '00000000-0000-4000-8000-000000009911'$$) = '17|true'
union all
select 'F7 the same receipt sent twice is recorded once',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1())) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1())),
    $$select count(*)::text from public.fiscal_receipts where sale_group_id = '00000000-0000-4000-8000-000000009904'$$) = '1'
union all
select 'F8 a number outside the seller''s blocks is refused',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 46)', pg_temp.fd_user1())),
    'select 1') like 'ERR 22023%'
union all
select 'F9 a number from another seller''s block is refused',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';' || pg_temp.fd_block(pg_temp.fd_user2(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user2(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1())),
    'select 1') like 'ERR 22023%'
union all
select 'F10 a request without its УНП is refused',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || format($f$;
      select public.fiscal_record_receipt('00000000-0000-4000-8000-000000009911', '00000000-0000-4000-8000-000000009901', %1$L, 'sale',
        '00000000-0000-4000-8000-000000009904', pg_temp.fd_unp(%1$L, 43), 'cash', 5, '{"items":[]}'::jsonb,
        '17', null, null, false, now())$f$, pg_temp.fd_user1()),
    'select 1') like 'ERR 22023%'
union all
select 'F11 сторно carries the original УНП; a second one for the same row is refused',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1()))
      || format($f$;
      select public.fiscal_record_receipt('00000000-0000-4000-8000-000000009912', '00000000-0000-4000-8000-000000009901', %1$L, 'reversal',
        '00000000-0000-4000-8000-000000009904', pg_temp.fd_unp(%1$L, 43), 'cash', 5,
        jsonb_build_object('uniqueSaleNumber', pg_temp.fd_unp(%1$L, 43)), '18', null, null, false, now(),
        '00000000-0000-4000-8000-000000009911', '00000000-0000-4000-8000-000000009903', 'refund')$f$, pg_temp.fd_user1()),
    $$select count(*)::text from public.fiscal_receipts where sale_group_id = '00000000-0000-4000-8000-000000009904'$$) = '2'
  and pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1()))
      || format($f$;
      select public.fiscal_record_receipt(r.id, '00000000-0000-4000-8000-000000009901', %1$L, 'reversal',
        '00000000-0000-4000-8000-000000009904', pg_temp.fd_unp(%1$L, 43), 'cash', 5,
        jsonb_build_object('uniqueSaleNumber', pg_temp.fd_unp(%1$L, 43)), '18', null, null, false, now(),
        '00000000-0000-4000-8000-000000009911', '00000000-0000-4000-8000-000000009903', 'refund')
      from (values ('00000000-0000-4000-8000-000000009912'::uuid), ('00000000-0000-4000-8000-000000009913'::uuid)) r(id)$f$, pg_temp.fd_user1()),
    'select 1') like 'ERR 23505%'
union all
select 'F12 one active device per store',
  pg_temp.fd_probe(pg_temp.fd_setup() || format($f$; insert into public.fiscal_devices (store_id, printer_id, serial_number)
      values (%L, 'zz999902', 'ZZ999902')$f$, pg_temp.fd_store()),
    'select 1') like 'ERR 23505%'
union all
select 'F13 a receipt needs its number (or the seller''s word that it came out)',
  pg_temp.fd_probe(pg_temp.fd_setup() || ';' || pg_temp.fd_block(pg_temp.fd_user1(), 5) || ';'
      || pg_temp.fd_record('00000000-0000-4000-8000-000000009911', pg_temp.fd_user1(), format('pg_temp.fd_unp(%L, 43)', pg_temp.fd_user1()), null),
    'select 1') like 'ERR 23514%'
union all
select 'F14 browser roles cannot reach the tables or the functions',
  not has_table_privilege('authenticated', 'public.fiscal_receipts', 'SELECT')
  and not has_table_privilege('anon', 'public.fiscal_devices', 'SELECT')
  and not has_table_privilege('authenticated', 'public.fiscal_operations', 'INSERT')
  and not has_table_privilege('authenticated', 'public.sale_groups', 'SELECT')
  and not has_table_privilege('authenticated', 'public.fiscal_unp_blocks', 'SELECT')
  and not has_table_privilege('service_role', 'public.fiscal_receipts', 'DELETE')
  and not has_function_privilege('authenticated', 'public.fiscal_reserve_block(uuid, uuid, int)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.fiscal_reserve_block(uuid, uuid, int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.fiscal_record_receipt(uuid, uuid, uuid, text, uuid, text, text, numeric, jsonb, text, text, text, boolean, timestamptz, uuid, uuid, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.record_till_sale(uuid, uuid, uuid, text, timestamptz, boolean, jsonb)', 'EXECUTE')
union all
select 'F15 a till sale is written with the printed prices and its stock taken',
  pg_temp.fd_probe(pg_temp.fd_setup() || format($f$;
      insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
        values ('00000000-0000-4000-8000-000000009902', %1$L, 3, 1);
      select public.record_till_sale('00000000-0000-4000-8000-000000009921', %1$L, %2$L, 'card', '2026-12-04T23:30:00Z', true,
        '[{"product_id":"00000000-0000-4000-8000-000000009902","quantity":2,"unit_price":4.5}]')$f$, pg_temp.fd_store(), pg_temp.fd_user1()),
    $$select s.quantity || '|' || s.sale_price || '|' || s.payment_method || '|' || s.sale_date || '|'
        || (select sum(quantity_remaining) from public.stock_batches where product_id = s.product_id and store_id = s.store_id)
        || '|' || g.from_offline_queue
      from public.sales s join public.sale_groups g on g.id = s.sale_group_id
      where s.sale_group_id = '00000000-0000-4000-8000-000000009921'$$) = '2|4.50|card|2026-12-05|1|true'
union all
select 'F16 the same till sale sent twice is written once',
  pg_temp.fd_probe(pg_temp.fd_setup() || format($f$;
      insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost)
        values ('00000000-0000-4000-8000-000000009902', %1$L, 3, 1);
      select public.record_till_sale('00000000-0000-4000-8000-000000009921', %1$L, %2$L, 'cash', now(), false,
        '[{"product_id":"00000000-0000-4000-8000-000000009902","quantity":1,"unit_price":5}]');
      select public.record_till_sale('00000000-0000-4000-8000-000000009921', %1$L, %2$L, 'cash', now(), false,
        '[{"product_id":"00000000-0000-4000-8000-000000009902","quantity":1,"unit_price":5}]')$f$, pg_temp.fd_store(), pg_temp.fd_user1()),
    $$select count(*) || '|' || (select sum(quantity_remaining) from public.stock_batches
        where product_id = '00000000-0000-4000-8000-000000009902')
      from public.sales where sale_group_id = '00000000-0000-4000-8000-000000009921'$$) = '1|2'
union all
select 'F17 stock not there any more: the sale stands and is reported',
  pg_temp.fd_probe(pg_temp.fd_setup() || format($f$;
      create temp table fd_out on commit drop as
      select public.record_till_sale('00000000-0000-4000-8000-000000009921', %1$L, %2$L, 'cash', now(), true,
        '[{"product_id":"00000000-0000-4000-8000-000000009902","quantity":2,"unit_price":5}]') as r$f$, pg_temp.fd_store(), pg_temp.fd_user1()),
    $$select (select count(*) from public.sales where sale_group_id = '00000000-0000-4000-8000-000000009921') || '|'
        || (r->'short'->>0) || '|'
        || (select count(*) from public.stock_movements m join public.sales s on s.id = m.sale_id
            where s.sale_group_id = '00000000-0000-4000-8000-000000009921')
      from fd_out$$) = '1|00000000-0000-4000-8000-000000009902|0';
