-- Tests for migration 20261223_requests_insert_server_only. Run against STAGING only,
-- after the migration. Reads only. Every row should read passed = true.

select 'S1 no insert policy for sellers' as test,
       not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'stock_requests'
                   and policyname = 'Sellers insert own requests') as passed
union all
select 'S2 no other policy lets a non-admin insert',
       not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'stock_requests'
                   and cmd in ('INSERT', 'ALL') and policyname <> 'Admins full access requests')
union all
select 'S3 sellers still read their store''s requests',
       exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'stock_requests'
               and policyname = 'Sellers read own requests' and cmd = 'SELECT')
union all
select 'S4 RLS stays on',
       (select relrowsecurity from pg_class where oid = 'public.stock_requests'::regclass);
