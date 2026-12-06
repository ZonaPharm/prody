-- Tests for migration 20261219_discord_alerts (Известия в Discord). Run after the
-- migration, in the SQL Editor. Every change is made inside a sub-transaction
-- that is rolled back, so nothing stays. Every row should read passed = true (8 rows).

create or replace function pg_temp.da_probe(p_setup text, p_probe text)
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
  ('1 one row, id 1',
   (select count(*) = 1 and min(id) = 1 from public.discord_settings)),
  ('2 RLS is on',
   (select relrowsecurity from pg_class where oid = 'public.discord_settings'::regclass)),
  ('3 anon and authenticated cannot read it',
   not has_table_privilege('anon', 'public.discord_settings', 'select')
   and not has_table_privilege('authenticated', 'public.discord_settings', 'select')
   and not has_table_privilege('authenticated', 'public.discord_settings', 'update')),
  ('4 service_role reads and writes',
   has_table_privilege('service_role', 'public.discord_settings', 'select')
   and has_table_privilege('service_role', 'public.discord_settings', 'update')),
  ('5 a Discord webhook URL is accepted',
   pg_temp.da_probe(
     $s$update public.discord_settings set webhook_url = 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz_-0123456789' where id = 1$s$,
     $p$select 'ok'$p$) = 'ok'),
  ('6 any other URL is refused',
   pg_temp.da_probe(
     $s$update public.discord_settings set webhook_url = 'https://evil.example.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz' where id = 1$s$,
     $p$select 'ok'$p$) = 'ERR 23514'),
  ('7 a second row is refused',
   pg_temp.da_probe(
     $s$insert into public.discord_settings (id) values (2)$s$,
     $p$select 'ok'$p$) = 'ERR 23514'),
  ('8 defaults: errors, backup, data check on; daily OK off',
   (select string_agg(column_name || '=' || column_default, ',' order by column_name)
      from information_schema.columns
     where table_schema = 'public' and table_name = 'discord_settings' and column_name like 'send\_%')
   = 'send_backup=true,send_daily_ok=false,send_errors=true,send_integrity=true')
) as t(test, passed);
