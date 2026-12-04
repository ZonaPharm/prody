-- Tests for migration 20261210_meetings („Срещи“). Run against STAGING first,
-- after the migration, in the SQL Editor. Every made-up row is created inside a
-- sub-transaction that is rolled back, so nothing stays.
-- Every row should read passed = true (8 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.mt_probe(p_setup text, p_probe text)
returns text language plpgsql as $$
declare v text;
begin
  execute p_setup;
  execute p_probe into v;
  raise exception 'ROLLBACK:%', coalesce(v, '<null>');
exception when others then
  if sqlerrm like 'ROLLBACK:%' then return substr(sqlerrm, 10); end if;
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

create or replace function pg_temp.mt_admin() returns uuid language sql as $$
  select id from public.users where 'admin' = any (roles) and is_active is not false order by created_at limit 1 $$;
create or replace function pg_temp.mt_other() returns uuid language sql as $$
  select id from public.users where id <> pg_temp.mt_admin() and is_active is not false order by created_at limit 1 $$;

-- A made-up meeting (id ends in 9971) with one invitee, one join and one notification.
create or replace function pg_temp.mt_setup() returns text language sql as $$
  select format($f$
    insert into public.meetings (id, title, starts_at, duration_min, room, audience, created_by)
      values ('00000000-0000-4000-8000-000000009971', 'Тест среща', now() + interval '1 hour', 60, 'prody-test9971', 'some', %1$L);
    insert into public.meeting_invitees (meeting_id, user_id) values ('00000000-0000-4000-8000-000000009971', %2$L);
    insert into public.meeting_joins (meeting_id, room, user_id) values ('00000000-0000-4000-8000-000000009971', 'prody-test9971', %2$L);
    insert into public.notifications (user_id, kind, title, link, meeting_id)
      values (%2$L, 'meeting_invited', 'Тест покана', '/my-meetings', '00000000-0000-4000-8000-000000009971');
  $f$, pg_temp.mt_admin(), pg_temp.mt_other()) $$;

select * from (values
  ('M1 meetings are for the server only',
   not has_table_privilege('authenticated', 'public.meetings', 'select')
   and not has_table_privilege('anon', 'public.meetings', 'select')
   and not has_table_privilege('authenticated', 'public.meeting_invitees', 'select')
   and not has_table_privilege('authenticated', 'public.meeting_joins', 'insert')
   and has_table_privilege('service_role', 'public.meetings', 'insert')
   and has_table_privilege('service_role', 'public.meeting_joins', 'insert')),
  ('M2 the notification kinds keep the old ones and add the meeting ones',
   (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check')
   ~ 'label_waiting' and
   (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check')
   ~ 'shipment_issue' and
   (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check')
   ~ 'meeting_cancelled'),
  ('M3 a meeting with an invitee, a join and a notification is saved',
   pg_temp.mt_probe(pg_temp.mt_setup(),
     $q$select (select count(*) from public.meeting_invitees where meeting_id = '00000000-0000-4000-8000-000000009971')::text
       || '/' || (select count(*) from public.notifications where meeting_id = '00000000-0000-4000-8000-000000009971')::text$q$) = '1/1'),
  ('M4 deleting a meeting takes its invitees, joins and notifications with it',
   pg_temp.mt_probe(pg_temp.mt_setup() || $s$delete from public.meetings where id = '00000000-0000-4000-8000-000000009971';$s$,
     $q$select ((select count(*) from public.meeting_invitees where meeting_id = '00000000-0000-4000-8000-000000009971')
       + (select count(*) from public.meeting_joins where meeting_id = '00000000-0000-4000-8000-000000009971')
       + (select count(*) from public.notifications where meeting_id = '00000000-0000-4000-8000-000000009971'))::text$q$) = '0'),
  ('M5 a room name with capitals or spaces is refused',
   pg_temp.mt_probe(format($s$insert into public.meetings (title, starts_at, room, created_by)
       values ('X', now(), 'Bad Room', %L);$s$, pg_temp.mt_admin()), 'select 1') like 'ERR 23514%'),
  ('M6 a meeting longer than 8 hours is refused',
   pg_temp.mt_probe(format($s$insert into public.meetings (title, starts_at, duration_min, room, created_by)
       values ('X', now(), 600, 'prody-long9972', %L);$s$, pg_temp.mt_admin()), 'select 1') like 'ERR 23514%'),
  ('M7 a press of „Влез“ in the room that is always open needs no meeting',
   pg_temp.mt_probe(format($s$insert into public.meeting_joins (room, user_id) values ('zonapharm-staya', %L);$s$, pg_temp.mt_admin()),
     $q$select count(*)::text from public.meeting_joins where room = 'zonapharm-staya' and meeting_id is null$q$) <> '0'),
  ('M8 an unknown notification kind is still refused',
   pg_temp.mt_probe(format($s$insert into public.notifications (user_id, kind, title) values (%L, 'nonsense', 'X');$s$, pg_temp.mt_admin()),
     'select 1') like 'ERR 23514%')
) as t(test, passed);
