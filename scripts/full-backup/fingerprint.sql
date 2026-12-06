-- Fingerprint of every table that a full backup holds: one line per table,
--   schema.table|rows|md5 of all rows
-- The md5 is taken over the md5 of each row's text, sorted, so it does not
-- depend on the physical order of the rows. Run with psql (it uses \gexec),
-- once against the source inside the snapshot the dump is taken from, and once
-- against the restored copy: the two outputs must be identical.
--
-- Tables taken: every ordinary table and partition outside the system schemas,
-- except tables that belong to an extension (pg_dump does not dump their rows,
-- unless the extension marks them as configuration) and tables the current
-- role cannot read (the backup leaves those out and says so).
--
-- Every setting that changes how a value is written as text is fixed here, so
-- both sides print the same value the same way.
\set QUIET on
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set intervalstyle = 'postgres';
set extra_float_digits = 1;
set bytea_output = 'hex';
-- Row level security must not hide rows from the count: with this off, a role
-- that RLS would filter gets an error instead of a short count.
set row_security = off;
\pset format unaligned
\pset tuples_only on
\pset fieldsep '|'
select format(
  'select %L, count(*), coalesce(md5(string_agg(h, '''' order by h collate "C")), ''-'') from (select md5(x::text) as h from only %I.%I x) s',
  n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r'
  and n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname !~ '^pg_(toast|temp)'
  and has_table_privilege(c.oid, 'SELECT')
  and (
    not exists (select 1 from pg_depend d
                where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
    or exists (select 1 from pg_extension e where c.oid = any (e.extconfig))
  )
order by n.nspname collate "C", c.relname collate "C"
\gexec
