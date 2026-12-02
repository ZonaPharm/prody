-- Tests for migration 20261202_ai_description_style. Run against STAGING (SQL Editor),
-- after the migration. The write is undone ('ROLLBACK'). Every row should read passed = true (4 rows).

create or replace function pg_temp.ads_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare v_t text; v_err text; v_n int;
begin
  test := 'S1 both columns are there, text, not null, default empty';
  select string_agg(format('%s:%s:%s:%s', column_name, data_type, is_nullable, column_default), ' ' order by column_name) into v_t
  from information_schema.columns
  where table_schema = 'public' and table_name = 'ai_assistant_settings' and column_name in ('description_rules', 'description_examples');
  passed := v_t = 'description_examples:text:NO:''''::text description_rules:text:NO:''''::text';
  detail := coalesce(v_t, 'missing');
  return next;

  test := 'S2 the settings row is there';
  select count(*) into v_n from public.ai_assistant_settings where id = 1;
  passed := v_n = 1; detail := format('rows=%s', v_n); return next;

  test := 'S3 anon and authenticated cannot read the settings';
  passed := not has_table_privilege('anon', 'public.ai_assistant_settings', 'SELECT')
        and not has_table_privilege('authenticated', 'public.ai_assistant_settings', 'SELECT');
  detail := 'service_role only'; return next;

  begin
    update public.ai_assistant_settings set description_rules = 'Кратко.', description_examples = 'Пример 1' where id = 1;
    select description_rules || '|' || description_examples into v_t from public.ai_assistant_settings where id = 1;
    begin update public.ai_assistant_settings set description_rules = repeat('а', 4001) where id = 1; exception when others then v_err := sqlerrm; end;
    raise exception 'ROLLBACK';
  exception when others then
    test := 'S4 saved and read back; too long is refused';
    if sqlerrm = 'ROLLBACK' then
      passed := v_t = 'Кратко.|Пример 1' and v_err like '%ai_assistant_settings_description_len%';
      detail := format('%s / %s', v_t, v_err);
    else passed := false; detail := 'unexpected: ' || sqlerrm; end if;
    return next;
  end;
end $$;

select * from pg_temp.ads_tests();
