-- Пълният списък видове събития в историята на доставките (2026-12-03). Пуснат в прода като 05_SPESHNO_vidove_sabitiya.sql.
--
-- Миграцията за поправка на приемане (01) и миграциите за куриери (20261203_courier_trips,
-- 20261204_courier_handover) пренаписват един и същ списък с позволени видове събития
-- в историята на доставките. Която се пусне последна, изтрива видовете на другата.
-- Ако 01 е пусната след куриерите, куриерските действия (товарителница, „пристигна“)
-- спират с грешка. Ако куриерската е пусната след 01, спира „Поправи приемането“.
-- Този файл слага пълния списък: всички стари + куриери етап 1 и 2 + поправка.

ALTER TABLE public.delivery_events DROP CONSTRAINT IF EXISTS delivery_events_type_check;
ALTER TABLE public.delivery_events ADD CONSTRAINT delivery_events_type_check
  CHECK (type IN ('created', 'saved', 'received', 'plan_changed', 'ready', 'trip_created',
                  'packed', 'sent', 'store_received', 'signal_raised', 'signal_resolved',
                  'cancelled', 'completed', 'labelled', 'trip_changed', 'unpacked', 'office_added',
                  'carrier_set', 'waybill_set', 'arrived',
                  'handover_set', 'pickup_requested', 'collect_set', 'collected',
                  'receipt_corrected'));

