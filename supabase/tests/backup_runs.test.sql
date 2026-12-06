-- Tests for migration 20261216_backup_runs (log of the full nightly backup).
-- Run after the migration, in the SQL Editor. The one made-up row is written
-- inside a sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (9 rows).

create or replace function pg_temp.br_probe() returns text language plpgsql as $$
declare v text;
begin
  insert into public.backup_runs (started_at, status, stored_in, size_bytes, tables, total_rows, restore_checked)
    values (now() - interval '5 minutes', 'ok', 'r2', 1024, 3, 10, true);
  select status || '/' || stored_in into v from public.backup_runs order by id desc limit 1;
  raise exception 'ROLLBACK:%', v;
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.br_bad_status() returns text language plpgsql as $$
begin
  insert into public.backup_runs (started_at, status) values (now(), 'great');
  raise exception 'ROLLBACK:accepted';
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return sqlstate;
end $$;

select 'table exists' as test, to_regclass('public.backup_runs') is not null as passed
union all
select 'RLS on', (select relrowsecurity from pg_class where oid = 'public.backup_runs'::regclass)
union all
select 'anon cannot read', not has_table_privilege('anon', 'public.backup_runs', 'SELECT')
union all
select 'authenticated cannot read or write', not (
  has_table_privilege('authenticated', 'public.backup_runs', 'SELECT') or
  has_table_privilege('authenticated', 'public.backup_runs', 'INSERT'))
union all
select 'service_role can read', has_table_privilege('service_role', 'public.backup_runs', 'SELECT')
union all
select 'postgres can write a run', pg_temp.br_probe() = 'ok/r2'
union all
select 'unknown status refused', pg_temp.br_bad_status() = '23514'
union all
select 'photo columns exist', (select count(*) = 2 from information_schema.columns
  where table_schema = 'public' and table_name = 'backup_runs' and column_name in ('files', 'files_bytes'))
union all
select 'success mail off by default', (select column_default = 'false' and is_nullable = 'NO' from information_schema.columns
  where table_schema = 'public' and table_name = 'email_settings' and column_name = 'backup_success_mail');
