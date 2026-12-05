-- Tests for migration 20261215_fiscal_documents (електронни копия от КЛЕН).
-- Run after the migration, in the SQL Editor. Only reads; nothing is written.
-- Every row should read passed = true (8 rows).

select 'table exists' as test,
       to_regclass('public.fiscal_documents') is not null as passed
union all
select 'RLS is on',
       (select relrowsecurity from pg_class where oid = 'public.fiscal_documents'::regclass)
union all
select 'anon cannot read',
       not has_table_privilege('anon', 'public.fiscal_documents', 'SELECT')
union all
select 'authenticated cannot read or write',
       not has_table_privilege('authenticated', 'public.fiscal_documents', 'SELECT')
       and not has_table_privilege('authenticated', 'public.fiscal_documents', 'INSERT')
union all
select 'service_role reads and inserts, never updates or deletes',
       has_table_privilege('service_role', 'public.fiscal_documents', 'SELECT')
       and has_table_privilege('service_role', 'public.fiscal_documents', 'INSERT')
       and not has_table_privilege('service_role', 'public.fiscal_documents', 'UPDATE')
       and not has_table_privilege('service_role', 'public.fiscal_documents', 'DELETE')
union all
select 'one row per device and number',
       exists (select 1 from pg_constraint where conname = 'fiscal_documents_device_number_key' and contype = 'u')
union all
select 'type check lists every kind',
       (select pg_get_constraintdef(oid) from pg_constraint where conname = 'fiscal_documents_type_check')
         like all (array['%sale%', '%zreport%', '%xreport%', '%deposit%', '%withdraw%', '%reversal%', '%service%', '%other%'])
union all
select 'index for store and date',
       to_regclass('public.fiscal_documents_store_date_idx') is not null;
