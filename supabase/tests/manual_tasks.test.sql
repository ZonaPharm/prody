-- Tests for migration 20261212_manual_tasks (ръчни задачи). Run against STAGING
-- first, after the migration, in the SQL Editor. Every made-up row is written
-- inside a sub-transaction that is rolled back.
-- Every row should read passed = true (6 rows).

create or replace function pg_temp.mt_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  raise exception 'ROLLBACK';
exception when others then
  if sqlerrm = 'ROLLBACK' then return 'ok'; end if;
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.mt_user() returns uuid language sql as $$
  select id from public.users where is_active is not false order by created_at limit 1 $$;

create or replace function pg_temp.mt_insert(p_extra text) returns text language sql as $$
  select format($f$insert into public.manual_tasks (title, assignee_id, created_by, estimate_hours, due_at %s)
                   values ('Тест: подреди витрината', %L, %L, 1.5, now() + interval '1 day' %s)$f$,
                split_part(p_extra, '|', 1), pg_temp.mt_user(), pg_temp.mt_user(), split_part(p_extra, '|', 2)) $$;

select * from (values
  ('M1 manual tasks are for the server only',
   not has_table_privilege('authenticated', 'public.manual_tasks', 'select')
   and not has_table_privilege('anon', 'public.manual_tasks', 'select')
   and not has_table_privilege('authenticated', 'public.manual_tasks', 'insert')
   and has_table_privilege('service_role', 'public.manual_tasks', 'insert')),
  ('M2 a task is given: open, with an estimate and a deadline',
   pg_temp.mt_try(pg_temp.mt_insert('|')) = 'ok'),
  ('M3 done needs the moment it was done; open must not have one',
   pg_temp.mt_try(pg_temp.mt_insert(', status|, ''done''')) like 'ERR 23514%'
   and pg_temp.mt_try(pg_temp.mt_insert(', status, done_at|, ''done'', now()')) = 'ok'
   and pg_temp.mt_try(pg_temp.mt_insert(', done_at|, now()')) like 'ERR 23514%'),
  ('M4 no empty title, no zero or negative estimate',
   pg_temp.mt_try(format($q$insert into public.manual_tasks (title, assignee_id) values ('  ', %L)$q$, pg_temp.mt_user())) like 'ERR 23514%'
   and pg_temp.mt_try(format($q$insert into public.manual_tasks (title, assignee_id, estimate_hours) values ('x', %L, 0)$q$, pg_temp.mt_user())) like 'ERR 23514%'),
  ('M5 reminders take manual tasks; task_done notifications are allowed, older kinds too',
   pg_temp.mt_try($q$insert into public.task_reminders (kind, ref_id) values ('manual', gen_random_uuid())$q$) = 'ok'
   and pg_temp.mt_try(format($q$insert into public.notifications (user_id, kind, title, link) values (%L, 'task_done', 'Тест', '/ceo')$q$, pg_temp.mt_user())) = 'ok'
   and pg_temp.mt_try(format($q$insert into public.notifications (user_id, kind, title, link) values (%L, 'task_late', 'Тест', '/tasks')$q$, pg_temp.mt_user())) = 'ok'
   and pg_temp.mt_try(format($q$insert into public.notifications (user_id, kind, title, link) values (%L, 'label_waiting', 'Тест', '/tasks')$q$, pg_temp.mt_user())) = 'ok'),
  ('M6 an unknown notification or reminder kind is still refused',
   pg_temp.mt_try(format($q$insert into public.notifications (user_id, kind, title) values (%L, 'whatever', 'Тест')$q$, pg_temp.mt_user())) like 'ERR 23514%'
   and pg_temp.mt_try($q$insert into public.task_reminders (kind, ref_id) values ('sale', gen_random_uuid())$q$) like 'ERR 23514%')
) as t(test, passed);
