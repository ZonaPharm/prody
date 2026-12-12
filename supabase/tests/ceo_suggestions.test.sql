-- Tests for migration 20261231_ceo_suggestions (предложения към CEO). Run against
-- STAGING first, after the migration, in the SQL Editor. Every made-up row is
-- written inside a sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (8 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.cs_probe(p_setup text, p_probe text)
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

with t(n, name, got, want) as (values
  (1, 'таблицата е там с RLS',
     (select relrowsecurity::text from pg_class where oid = 'public.ceo_suggestions'::regclass), 'true'),
  (2, 'anon и authenticated нямат достъп',
     (select (has_table_privilege('anon', 'public.ceo_suggestions', 'SELECT')
           or has_table_privilege('authenticated', 'public.ceo_suggestions', 'SELECT')
           or has_table_privilege('authenticated', 'public.ceo_suggestions', 'INSERT'))::text), 'false'),
  (3, 'service_role чете и пише',
     (select (has_table_privilege('service_role', 'public.ceo_suggestions', 'SELECT')
          and has_table_privilege('service_role', 'public.ceo_suggestions', 'INSERT'))::text), 'true'),
  (4, 'одобрена поръчка се записва',
     pg_temp.cs_probe($s$
       insert into public.ceo_suggestions (kind, decision, supplier_id, lines)
       values ('order', 'approved', gen_random_uuid(), '[{"product_id":"00000000-0000-4000-8000-000000000001","qty":5}]')
     $s$, $p$ select count(*)::text from public.ceo_suggestions where kind = 'order' and decided_at > now() - interval '1 minute' $p$),
     '1'),
  (5, 'отказано прехвърляне се записва',
     pg_temp.cs_probe($s$
       insert into public.ceo_suggestions (kind, decision, from_store_id, to_store_id, reason)
       values ('transfer', 'rejected', gen_random_uuid(), gen_random_uuid(), 'там ще се продаде')
     $s$, $p$ select decision from public.ceo_suggestions where kind = 'transfer' and decided_at > now() - interval '1 minute' $p$),
     'rejected'),
  (6, 'поръчка без доставчик не се приема',
     left(pg_temp.cs_probe($s$ insert into public.ceo_suggestions (kind, decision) values ('order', 'approved') $s$, $p$ select 'ok' $p$), 9),
     'ERR 23514'),
  (7, 'прехвърляне към същия обект не се приема',
     left(pg_temp.cs_probe($s$
       insert into public.ceo_suggestions (kind, decision, from_store_id, to_store_id)
       values ('transfer', 'approved', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002')
     $s$, $p$ select 'ok' $p$), 9),
     'ERR 23514'),
  (8, 'непознато решение не се приема',
     left(pg_temp.cs_probe($s$ insert into public.ceo_suggestions (kind, decision, supplier_id) values ('order', 'maybe', gen_random_uuid()) $s$, $p$ select 'ok' $p$), 9),
     'ERR 23514')
)
select n, name, got, want, got is not distinct from want as passed from t order by n;
