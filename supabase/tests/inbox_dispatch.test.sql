-- Tests for migration 20261228_inbox_dispatch (needs 20261226_client_dispatch first).
--
-- Run against STAGING. Every test write is undone inside the function (it ends with
-- an error that is caught). Every row should read passed = true (5 rows).

create or replace function pg_temp.inbox_dispatch_tests()
returns table(test text, passed boolean, detail text) language plpgsql as $$
declare
  v_user uuid; v_office uuid; v_product uuid; v_ext uuid; v_msg uuid; v_doc uuid; v_doc2 uuid;
  v_res jsonb; v_err text; v_err2 text; v_ext_left int; v_office_left int; v_status text; v_units int;
begin
  -- D1 only the service key may call it.
  test := 'D1 sessions cannot call inbox_dispatch';
  passed := not has_function_privilege('anon', 'public.inbox_dispatch(uuid, uuid, uuid, text, text, jsonb, uuid)', 'EXECUTE')
        and not has_function_privilege('authenticated', 'public.inbox_dispatch(uuid, uuid, uuid, text, text, jsonb, uuid)', 'EXECUTE')
        and has_function_privilege('service_role', 'public.inbox_dispatch(uuid, uuid, uuid, text, text, jsonb, uuid)', 'EXECUTE');
  detail := ''; return next;

  begin
    select id into v_user from public.users where role = 'admin' and is_active is not false limit 1;
    select id into v_office from public.stores where is_warehouse and is_active limit 1;
    select id into v_product from public.products limit 1;
    insert into public.stores (name, is_external_storage) values ('Тест външен склад ' || gen_random_uuid(), true) returning id into v_ext;
    insert into public.stock_batches (product_id, store_id, quantity_remaining, unit_cost) values (v_product, v_ext, 2, 1), (v_product, v_office, 3, 1);
    update public.products set quantity_on_hand = quantity_on_hand + 5 where id = v_product;
    insert into public.inbox_messages (message_key) values ('<test-dispatch-' || gen_random_uuid() || '@prody>') returning id into v_msg;
    insert into public.inbox_documents (message_id, file_name, file_kind, status, result) values (v_msg, 't.xml', 'xml', 'read', '{}') returning id into v_doc;
    insert into public.inbox_documents (message_id, file_name, file_kind, status, result) values (v_msg, 't2.xml', 'xml', 'read', '{}') returning id into v_doc2;

    -- 4 wanted, 2 in the external storage: 2 come from Офис first, then all 4 go out.
    v_res := public.inbox_dispatch(v_user, v_doc, v_ext, 'Тест клиент', 'T-1', jsonb_build_array(jsonb_build_object('product_id', v_product, 'qty', 4)), v_office);
    select coalesce(sum(quantity_remaining), 0) into v_ext_left from public.stock_batches where product_id = v_product and store_id = v_ext;
    select status into v_status from public.inbox_documents where id = v_doc;
    select units into v_units from public.client_dispatches where id = (v_res->>'dispatch_id')::uuid;

    -- the same document twice is refused
    begin
      perform public.inbox_dispatch(v_user, v_doc, v_ext, 'Тест клиент', 'T-1', jsonb_build_array(jsonb_build_object('product_id', v_product, 'qty', 1)), v_office);
    exception when others then v_err := sqlerrm;
    end;
    -- more than Офис has: refused, and nothing moves
    select coalesce(sum(quantity_remaining), 0) into v_office_left from public.stock_batches where product_id = v_product and store_id = v_office;
    begin
      perform public.inbox_dispatch(v_user, v_doc2, v_ext, 'Тест клиент', 'T-2', jsonb_build_array(jsonb_build_object('product_id', v_product, 'qty', 50)), v_office);
    exception when others then v_err2 := sqlerrm;
    end;
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then v_err := 'setup: ' || sqlerrm; end if;
  end;

  test := 'D2 shortfall topped up from Офис, then written out';
  passed := (v_res->'topups'->0->>'qty')::int = 2 and v_units = 4 and v_ext_left = 0;
  detail := coalesce(v_res::text, v_err); return next;
  test := 'D3 document done';
  passed := v_status = 'done'; detail := coalesce(v_status, '-'); return next;
  test := 'D4 same document twice refused';
  passed := v_err like '%вече е обработен%'; detail := coalesce(v_err, 'went through'); return next;
  test := 'D5 Офис short: refused';
  passed := v_err2 like '%Липсват%' and v_office_left = 1; detail := coalesce(v_err2, 'went through') || ' / office ' || coalesce(v_office_left::text, '-'); return next;
end $$;

select * from pg_temp.inbox_dispatch_tests();
