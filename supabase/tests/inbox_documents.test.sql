-- Tests for migration 20261222_inbox_documents: incoming documents by e-mail.
--
-- Run against STAGING. Checks the tables, rights and rules; the few test writes
-- are undone inside the function. Every row should read
-- passed = true (8 rows).

create or replace function pg_temp.inbox_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_n int; v_err text; v_s uuid;
begin
  -- I1 all six tables are there, with row level security on.
  select count(*) into v_n from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relrowsecurity
     and c.relname in ('inbox_settings', 'inbox_messages', 'inbox_documents', 'inbox_senders', 'inbox_product_links', 'inbox_supplier_hints');
  test := 'I1 six tables with RLS'; passed := v_n = 6; detail := v_n::text; return next;

  -- I2 sessions (anon, authenticated) cannot read any of them: the mailbox password lives here.
  select count(*) into v_n from unnest(array['inbox_settings', 'inbox_messages', 'inbox_documents', 'inbox_senders', 'inbox_product_links', 'inbox_supplier_hints']) t
   where has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('authenticated', 'public.' || t, 'SELECT')
      or has_table_privilege('authenticated', 'public.' || t, 'INSERT') or has_table_privilege('authenticated', 'public.' || t, 'UPDATE');
  test := 'I2 no rights for sessions'; passed := v_n = 0; detail := v_n::text; return next;

  -- I3 the service key can.
  select count(*) into v_n from unnest(array['inbox_settings', 'inbox_messages', 'inbox_documents', 'inbox_senders', 'inbox_product_links', 'inbox_supplier_hints']) t
   where has_table_privilege('service_role', 'public.' || t, 'SELECT') and has_table_privilege('service_role', 'public.' || t, 'UPDATE');
  test := 'I3 service role reads and writes'; passed := v_n = 6; detail := v_n::text; return next;

  -- I4 one settings row, off until an admin turns it on, SuperHosting defaults.
  select count(*) into v_n from public.inbox_settings where id = 1 and imap_port = 993 and imap_secure and folder = 'INBOX';
  test := 'I4 settings row with defaults'; passed := v_n = 1 and (select count(*) from public.inbox_settings) = 1; detail := v_n::text; return next;

  -- I5 a second settings row is refused.
  begin
    insert into public.inbox_settings (id) values (2);
    v_err := null;
  exception when others then v_err := sqlerrm;
  end;
  test := 'I5 only one settings row'; passed := v_err is not null; detail := coalesce(v_err, 'inserted'); return next;

  -- I6 the private bucket for the files.
  select count(*) into v_n from storage.buckets where id = 'inbox-files' and not public;
  test := 'I6 private bucket inbox-files'; passed := v_n = 1; detail := v_n::text; return next;

  -- I7 a supplier ЕИК is 9 or 13 digits. The test supplier is undone by the outer block.
  begin
    insert into public.suppliers (name) values ('TEST inbox ЕИК ' || gen_random_uuid()) returning id into v_s;
    update public.suppliers set eik = '123456789' where id = v_s;
    begin
      update public.suppliers set eik = 'BG12' where id = v_s;
      v_err := 'accepted';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then v_err := sqlerrm; end if;
  end;
  test := 'I7 bad ЕИК refused'; passed := v_err like '%suppliers_eik_check%'; detail := v_err; return next;

  -- I8 a message is taken once (same Message-ID). Both rows are undone.
  begin
    insert into public.inbox_messages (message_key) values ('<test-inbox@prody>');
    insert into public.inbox_messages (message_key) values ('<test-inbox@prody>');
    v_err := 'twice';
    raise exception 'undo';
  exception
    when unique_violation then v_err := 'unique';
    when others then if sqlerrm <> 'undo' then v_err := sqlerrm; end if;
  end;
  test := 'I8 one row per Message-ID'; passed := v_err = 'unique'; detail := v_err; return next;
end $$;

-- Every write above is undone inside the function, so this changes nothing.
select * from pg_temp.inbox_tests();
