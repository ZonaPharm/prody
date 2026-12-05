-- Tests for migration 20261211_task_reminders (сутрешен бриф и напомняния).
-- Run against STAGING first, after the migration, in the SQL Editor. Every
-- made-up row is written inside a sub-transaction that is rolled back.
-- Every row should read passed = true (6 rows).

-- Runs p_sql and rolls it back: 'ok', or the error code and message.
create or replace function pg_temp.tr_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  raise exception 'ROLLBACK';
exception when others then
  if sqlerrm = 'ROLLBACK' then return 'ok'; end if;
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.tr_user() returns uuid language sql as $$
  select id from public.users where is_active is not false order by created_at limit 1 $$;

create or replace function pg_temp.tr_note(p_kind text) returns text language sql as $$
  select format($f$insert into public.notifications (user_id, kind, title, body, link)
                   values (%L, %L, 'Тест', 'Тест', '/tasks')$f$, pg_temp.tr_user(), p_kind) $$;

select * from (values
  ('R1 the reminders log is for the server only',
   not has_table_privilege('authenticated', 'public.task_reminders', 'select')
   and not has_table_privilege('anon', 'public.task_reminders', 'select')
   and not has_table_privilege('authenticated', 'public.task_reminders', 'insert')
   and has_table_privilege('service_role', 'public.task_reminders', 'insert')),
  ('R2 the two new notifications can be written',
   pg_temp.tr_try(pg_temp.tr_note('task_late')) = 'ok'
   and pg_temp.tr_try(pg_temp.tr_note('task_assigned')) = 'ok'),
  ('R3 every older kind is still allowed',
   (select bool_and(pg_temp.tr_try(pg_temp.tr_note(k)) = 'ok') from unnest(array[
     'trip_assigned', 'trip_unassigned', 'trip_changed', 'trip_cancelled',
     'shipment_coming', 'shipment_sent', 'shipment_removed', 'shipment_issue', 'label_waiting']) k)),
  ('R4 an unknown kind is still refused',
   pg_temp.tr_try(pg_temp.tr_note('whatever')) like 'ERR 23514%'),
  ('R5 a reminder is logged; an unknown task kind is refused',
   pg_temp.tr_try($q$insert into public.task_reminders (kind, ref_id, recipients) values ('label', gen_random_uuid(), 2)$q$) = 'ok'
   and pg_temp.tr_try($q$insert into public.task_reminders (kind, ref_id) values ('sale', gen_random_uuid())$q$) like 'ERR 23514%'),
  ('R6 real data: the timeline the reminders read still works',
   not exists (select 1 from public.task_timeline(now() - interval '30 days')
               where started_at is null or done_at < started_at - interval '1 minute'))
) as t(test, passed);
