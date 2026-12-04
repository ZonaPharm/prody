-- Tests for migration 20261210_employee_leave (Отпуски). Run against STAGING first,
-- after the migration, in the SQL Editor. Every made-up row is created inside a
-- sub-transaction that is rolled back, so nothing stays; the dates are in 2099,
-- far from any real leave.
-- Every row should read passed = true (25 rows).

-- Runs p_setup, then p_probe (one value), and rolls both back.
create or replace function pg_temp.lv_probe(p_setup text, p_probe text)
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

-- The CEO: a real one, else the first admin (made CEO inside the test only).
create or replace function pg_temp.lv_ceo() returns uuid language sql as $$
  select id from public.users where is_active is not false and 'admin' = any (roles)
  order by ('ceo' = any (roles)) desc, created_at limit 1 $$;
-- Three other active people: A asks, B and C are A's substitutes.
create or replace function pg_temp.lv_p(n int) returns uuid language sql as $$
  select id from public.users where is_active is not false and id <> pg_temp.lv_ceo()
  order by created_at, id offset n - 1 limit 1 $$;

create or replace function pg_temp.lv_setup() returns text language sql as $$
  select format($f$
    update public.users set roles = (select array(select distinct unnest(roles || array['admin', 'ceo']))) where id = %1$L;
    insert into public.leave_substitutes (user_id, substitute_id, position) values (%2$L, %3$L, 1), (%2$L, %4$L, 2);
  $f$, pg_temp.lv_ceo(), pg_temp.lv_p(1), pg_temp.lv_p(2), pg_temp.lv_p(3)) $$;

-- request_leave(person, kind, from, to, note, by) as SQL text.
create or replace function pg_temp.lv_req(who uuid, kind text, d1 text, d2 text, by_ uuid default null) returns text language sql as $$
  select format('select public.request_leave(%L, %L, %L::date, %L::date, null, %L)', who, kind, d1, d2, coalesce(by_, who)) $$;

with a as (select pg_temp.lv_p(1) a, pg_temp.lv_p(2) b, pg_temp.lv_p(3) c, pg_temp.lv_ceo() ceo)
select test, got, expected, got = expected as passed from (
  select 'L01 three people besides the CEO exist' as test, ((select a from a) is not null and (select c from a) is not null)::text as got, 'true' as expected
  union all
  select 'L02 signed-in users cannot read the tables',
    (has_table_privilege('authenticated', 'public.leave_requests', 'select')
     or has_table_privilege('authenticated', 'public.leave_substitutes', 'select')
     or has_table_privilege('anon', 'public.leave_requests', 'select'))::text, 'false'
  union all
  select 'L03 signed-in users cannot run the functions',
    (has_function_privilege('authenticated', 'public.request_leave(uuid, text, date, date, text, uuid)', 'execute')
     or has_function_privilege('anon', 'public.decide_leave(uuid, uuid, boolean, uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'public.set_leave_substitutes(uuid, uuid[], uuid)', 'execute'))::text, 'false'
  union all
  -- A asks: pending, the first of the list (B) stands in, at A's own store.
  select 'L04 ask: pending with the first substitute',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      format($p$select status || ':' || (substitute_id = %L)::text || ':' || (store_id is not distinct from (select store_id from public.users where id = %L))::text
               from public.leave_requests where user_id = %L and start_date = '2099-01-10'$p$, (select b from a), (select a from a), (select a from a))),
    'pending:true:true'
  union all
  select 'L05 the same person cannot overlap own leave',
    left(pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      pg_temp.lv_req((select a from a), 'unpaid', '2099-01-12', '2099-01-14')), 9), 'ERR 23P01'
  union all
  -- B is on leave on one of the days: C stands in.
  select 'L06 substitute on leave: the next one',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select b from a), 'paid', '2099-01-11', '2099-01-11') || ';'
        || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      format($p$select (substitute_id = %L)::text from public.leave_requests where user_id = %L and start_date = '2099-01-10'$p$, (select c from a), (select a from a))),
    'true'
  union all
  -- B on leave, C already stands in for B: nobody left.
  select 'L07 nobody free: refused with the reason',
    pg_temp.lv_probe(pg_temp.lv_setup()
        || format(';insert into public.leave_substitutes (user_id, substitute_id) values (%L, %L);', (select b from a), (select c from a))
        || pg_temp.lv_req((select b from a), 'paid', '2099-01-11', '2099-01-11'),
      pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12')),
    'ERR P0001 Няма кой да ви замести в тези дни'
  union all
  select 'L08 the substitute of B is counted busy (C stands in for B)',
    pg_temp.lv_probe(pg_temp.lv_setup()
        || format(';insert into public.leave_substitutes (user_id, substitute_id) values (%L, %L);', (select b from a), (select c from a))
        || pg_temp.lv_req((select b from a), 'paid', '2099-01-11', '2099-01-11'),
      format($p$select public.leave_person_busy(%L, '2099-01-11', '2099-01-11')::text || public.leave_person_busy(%L, '2099-01-12', '2099-01-12')::text$p$,
        (select c from a), (select c from a))),
    'truefalse'
  union all
  select 'L09 sick leave goes in without a substitute',
    pg_temp.lv_probe(pg_temp.lv_setup()
        || format(';insert into public.leave_substitutes (user_id, substitute_id) values (%L, %L);', (select b from a), (select c from a))
        || pg_temp.lv_req((select b from a), 'paid', '2099-01-11', '2099-01-11') || ';'
        || pg_temp.lv_req((select a from a), 'sick', '2099-01-10', '2099-01-12'),
      format($p$select status || ':' || coalesce(substitute_id::text, 'none') from public.leave_requests where user_id = %L and start_date = '2099-01-10'$p$, (select a from a))),
    'pending:none'
  union all
  select 'L10 paid leave cannot start in the past',
    left(pg_temp.lv_probe(pg_temp.lv_setup(), pg_temp.lv_req((select a from a), 'paid', (public.leave_today() - 1)::text, (public.leave_today() + 1)::text)), 9),
    'ERR 22023'
  union all
  select 'L11 someone else cannot enter leave for A',
    left(pg_temp.lv_probe(pg_temp.lv_setup(), pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12', (select b from a))), 9),
    'ERR 42501'
  union all
  select 'L12 the CEO enters leave for A: approved at once',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12', (select ceo from a)),
      format($p$select status || ':' || (decided_by = %L)::text from public.leave_requests where user_id = %L and start_date = '2099-01-10'$p$,
        (select ceo from a), (select a from a))),
    'approved:true'
  union all
  select 'L13 the CEO''s own leave needs no approval',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select ceo from a), 'paid', '2099-02-01', '2099-02-03'),
      format($p$select status from public.leave_requests where user_id = %L and start_date = '2099-02-01'$p$, (select ceo from a))),
    'approved'
  union all
  select 'L14 only the CEO approves',
    left(pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      format($p$select public.decide_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L, true, null, null)$p$,
        (select a from a), (select b from a))), 9),
    'ERR 42501'
  union all
  select 'L15 approve with C instead of B',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12') || ';'
        || format($s$select public.decide_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L, true, %L, null)$s$,
             (select a from a), (select ceo from a), (select c from a)),
      format($p$select status || ':' || (substitute_id = %L)::text || ':' || (decided_by = %L)::text || ':' || public.leave_person_busy(%L, '2099-01-10', '2099-01-12')::text
               from public.leave_requests where user_id = %L and start_date = '2099-01-10'$p$,
        (select c from a), (select ceo from a), (select b from a), (select a from a))),
    'approved:true:true:false'
  union all
  select 'L16 approve with someone who is off then: refused',
    left(pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select c from a), 'paid', '2099-01-12', '2099-01-20') || ';'
        || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      format($p$select public.decide_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L, true, %L, null)$p$,
        (select a from a), (select ceo from a), (select c from a))), 9),
    'ERR 23P01'
  union all
  select 'L17 refuse: reason kept, B free again, A may ask again',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12') || ';'
        || format($s$select public.decide_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L, false, null, 'Инвентаризация')$s$,
             (select a from a), (select ceo from a)) || ';'
        || pg_temp.lv_req((select a from a), 'unpaid', '2099-01-11', '2099-01-11'),
      format($p$select string_agg(status || ':' || coalesce(refuse_reason, '-') || ':' || coalesce((substitute_id = %L)::text, 'none'), ',' order by start_date)
               from public.leave_requests where user_id = %L and start_date >= '2099-01-01'$p$, (select b from a), (select a from a))),
    'refused:Инвентаризация:none,pending:-:true'
  union all
  select 'L18 a colleague cannot cancel A''s leave',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12'),
      format($p$select public.cancel_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L)$p$,
        (select a from a), (select b from a))),
    'not_yours'
  union all
  select 'L19 A cancels: the substitute is free again',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select a from a), 'paid', '2099-01-10', '2099-01-12') || ';'
        || format($s$select public.cancel_leave((select id from public.leave_requests where user_id = %L and start_date = '2099-01-10'), %L)$s$,
             (select a from a), (select a from a)),
      format($p$select (select status from public.leave_requests where user_id = %L and start_date = '2099-01-10') || ':' || public.leave_person_busy(%L, '2099-01-10', '2099-01-12')::text$p$,
        (select a from a), (select b from a))),
    'cancelled:false'
  union all
  select 'L20 only the CEO sets the list',
    left(pg_temp.lv_probe(pg_temp.lv_setup(),
      format($p$select public.set_leave_substitutes(%L, array[%L]::uuid[], %L)::text$p$, (select b from a), (select c from a), (select a from a))), 9),
    'ERR 42501'
  union all
  select 'L21 the CEO sets the list: order kept, no self, no doubles',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' ||
      format($s$select public.set_leave_substitutes(%1$L, array[%3$L, %2$L, %1$L, %3$L]::uuid[], %4$L)$s$,
        (select a from a), (select b from a), (select c from a), (select ceo from a)),
      format($p$select count(*)::text || ':' || string_agg((substitute_id = %2$L)::text, ',' order by position)
               from public.leave_substitutes where user_id = %1$L$p$, (select a from a), (select c from a))),
    '2:true,false'
  union all
  select 'L22 no list: no check, no substitute',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' || pg_temp.lv_req((select b from a), 'paid', '2099-03-01', '2099-03-02'),
      format($p$select status || ':' || coalesce(substitute_id::text, 'none') from public.leave_requests where user_id = %L and start_date = '2099-03-01'$p$, (select b from a))),
    'pending:none'
  union all
  select 'L23 only the CEO sets the agreed days',
    left(pg_temp.lv_probe(pg_temp.lv_setup(),
      format($p$select public.set_leave_allowance(%L, 2099, 20, %L)$p$, (select a from a), (select b from a))), 9),
    'ERR 42501'
  union all
  select 'L24 the CEO sets, changes and clears the agreed days',
    pg_temp.lv_probe(pg_temp.lv_setup() || ';' ||
      format($s$select public.set_leave_allowance(%1$L, 2099, 20, %2$L); select public.set_leave_allowance(%1$L, 2099, 22, %2$L);
                select public.set_leave_allowance(%1$L, 2098, 20, %2$L); select public.set_leave_allowance(%1$L, 2098, null, %2$L)$s$,
        (select a from a), (select ceo from a)),
      format($p$select string_agg(year || ':' || days, ',') from public.leave_allowances where user_id = %L and year >= 2098$p$, (select a from a))),
    '2099:22'
  union all
  select 'L25 signed-in users cannot read the agreed days',
    (has_table_privilege('authenticated', 'public.leave_allowances', 'select')
     or has_function_privilege('authenticated', 'public.set_leave_allowance(uuid, integer, integer, uuid)', 'execute'))::text, 'false'
) t;
