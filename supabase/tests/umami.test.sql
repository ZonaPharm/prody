-- Tests for migration 20270105_umami. Run against STAGING first (then
-- production), after the migration, in the SQL Editor. Changes are rolled
-- back. Every row should read passed = true (8 rows).

create or replace function pg_temp.us_probe(p_setup text, p_probe text)
returns text language plpgsql as $$
declare v text;
begin
  execute p_setup;
  execute p_probe into v;
  raise exception 'ROLLBACK:%', coalesce(v, '<null>');
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return 'ERR ' || sqlstate;
end $$;

select * from (values
  ('U1 the choice is for the server only',
   not has_table_privilege('authenticated', 'public.umami_sites', 'select')
   and not has_table_privilege('anon', 'public.umami_sites', 'select')
   and has_table_privilege('service_role', 'public.umami_sites', 'insert')
   and has_table_privilege('service_role', 'public.umami_sites', 'update')),
  ('U2 a new site is not counted and not decided',
   pg_temp.us_probe($$insert into public.umami_sites (website_id, name, domain) values ('test-site-1', 'Тест', 'test.bg')$$,
                    $$select included::text || '/' || (decided_at is null)::text from public.umami_sites where website_id = 'test-site-1'$$) = 'false/true'),
  ('U3 the name is refreshed without touching the choice',
   pg_temp.us_probe($$insert into public.umami_sites (website_id, name, included, decided_at) values ('test-site-2', 'Старо', true, now());
                      insert into public.umami_sites (website_id, name, domain) values ('test-site-2', 'Ново', 'novo.bg')
                        on conflict (website_id) do update set name = excluded.name, domain = excluded.domain$$,
                    $$select name || '/' || included::text from public.umami_sites where website_id = 'test-site-2'$$) = 'Ново/true'),
  ('U4 an empty id is refused',
   pg_temp.us_probe($$insert into public.umami_sites (website_id) values ('')$$, 'select 1') = 'ERR 23514'),
  ('U5 one row per site',
   pg_temp.us_probe($$insert into public.umami_sites (website_id) values ('test-site-3'), ('test-site-3')$$, 'select 1') = 'ERR 23505'),
  ('U6 the Umami settings are for the server only',
   not has_table_privilege('authenticated', 'public.umami_settings', 'select')
   and not has_table_privilege('anon', 'public.umami_settings', 'select')
   and has_table_privilege('service_role', 'public.umami_settings', 'update')),
  ('U7 only one settings row',
   pg_temp.us_probe($$insert into public.umami_settings (id, url) values (false, 'https://x.bg')$$, 'select 1') = 'ERR 23514'),
  ('U8 the address must be http(s)',
   pg_temp.us_probe($$insert into public.umami_settings (url) values ('ftp://x.bg') on conflict (id) do update set url = excluded.url$$, 'select 1') = 'ERR 23514')
) as t(test, passed);
