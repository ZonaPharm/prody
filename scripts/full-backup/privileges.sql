-- What the API roles may do with each table, view and function: one line per
-- object and role, e.g.  public|fn|is_admin()|anon|-   public|tbl|sales|authenticated|SIUD
-- Taken in the backup's snapshot and again after a restore into a new project
-- (restore.sh): any difference means the restored database is more open, or
-- more closed, than the one backed up. Objects that belong to an extension are
-- left out: the extension sets their privileges itself.
\set QUIET on
\pset format unaligned
\pset tuples_only on
select line from (
  select n.nspname || '|fn|' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|' || r.role || '|' ||
         case when has_function_privilege(r.role, p.oid, 'EXECUTE') then 'X' else '-' end as line
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
  where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_'
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  union all
  select n.nspname || '|tbl|' || c.relname || '|' || r.role || '|' ||
         case when has_table_privilege(r.role, c.oid, 'SELECT') then 'S' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'INSERT') then 'I' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'UPDATE') then 'U' else '-' end ||
         case when has_table_privilege(r.role, c.oid, 'DELETE') then 'D' else '-' end
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
  where c.relkind in ('r', 'p', 'v', 'm')
    and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_'
    and not exists (select 1 from pg_depend d
                    where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
) s
order by line collate "C";
