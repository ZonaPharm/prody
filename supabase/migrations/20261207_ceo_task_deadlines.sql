-- Срокове на задачите по вид и кой закъснява (Владимир, 2026-12-02): само CEO
-- ги задава и вижда. Тихо: никакви известия към другите.
--
-- 1. task_deadlines: срокът в часове за всеки вид задача, броен от момента, в
--    който задачата влиза в работа. Без ред = без срок. RLS без правила: пише и
--    чете само сървърът (service role), след като провери, че човекът е CEO.
-- 2. task_timeline(p_since): всяка стъпка от доставките до магазина, която е
--    отворена сега или е свършена след p_since: кога е започнала, кога е
--    свършена и от кого. Видовете:
--      label    стоката е получена в Офис     -> всичко от доставката е етикетирано
--      pack     пратката е в курс             -> опакована
--      send     пратката е опакована          -> курсът тръгва (шофьор / предаване)
--      store    пратката е тръгнала           -> магазинът я е приел
--      problem  „Не е наред“ е отворен        -> решен
--    owner_id: кой е определен да я свърши, когато е ясно (шофьорът или
--    човекът, който предава на куриера). link_id: доставката или курсът.
--
-- Пуска се първо в staging, после в production. Само добавя.

CREATE TABLE IF NOT EXISTS public.task_deadlines (
  kind       text PRIMARY KEY
             CONSTRAINT task_deadlines_kind_check
             CHECK (kind IN ('label', 'pack', 'send', 'store', 'problem')),
  hours      numeric(6,1) NOT NULL CONSTRAINT task_deadlines_hours_check CHECK (hours > 0 AND hours <= 2000),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.task_deadlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_deadlines FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_deadlines TO service_role;

COMMENT ON TABLE public.task_deadlines IS
  'CEO-only deadline in hours per task kind, counted from when the step becomes actionable. No row = no deadline.';

DROP FUNCTION IF EXISTS public.task_timeline(timestamptz);
CREATE FUNCTION public.task_timeline(p_since timestamptz)
RETURNS TABLE (
  kind       text,
  ref_id     uuid,
  ref_number integer,
  link_id    uuid,
  store_id   uuid,
  started_at timestamptz,
  done_at    timestamptz,
  done_by    uuid,
  owner_id   uuid
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  -- label: from the first receipt in the delivery to its last label, once
  -- nothing received is left unlabelled.
  SELECT 'label'::text, d.id, d.number, d.id, NULL::uuid, rcv.first_at,
         CASE WHEN open.n = 0 THEN lab.last_at END,
         CASE WHEN open.n = 0 THEN lab.last_by END,
         NULL::uuid
  FROM public.deliveries d
  JOIN LATERAL (
    SELECT min(e.created_at) AS first_at
    FROM public.delivery_events e
    WHERE e.delivery_id = d.id AND e.type = 'received'
  ) rcv ON rcv.first_at IS NOT NULL
  CROSS JOIN LATERAL (
    SELECT count(*) AS n FROM public.delivery_items i
    WHERE i.delivery_id = d.id AND i.unlabelled_qty > 0
  ) open
  LEFT JOIN LATERAL (
    SELECT e.created_at AS last_at, e.created_by AS last_by
    FROM public.delivery_events e
    WHERE e.delivery_id = d.id AND e.type = 'labelled'
    ORDER BY e.created_at DESC LIMIT 1
  ) lab ON true
  WHERE d.status NOT IN ('draft', 'cancelled')
    AND (open.n > 0 OR lab.last_at >= p_since)

  UNION ALL
  -- pack: from the shipment on a trip to packed.
  SELECT 'pack', s.id, s.number, s.trip_id, s.store_id, s.created_at, s.packed_at, s.packed_by, NULL::uuid
  FROM public.shipments s
  WHERE s.status = 'packing' OR s.packed_at >= p_since

  UNION ALL
  -- send: from packed to the trip leaving; the planned driver, or whoever hands
  -- it to the courier, is the owner.
  SELECT 'send', s.id, s.number, s.trip_id, s.store_id, s.packed_at, s.sent_at, s.sent_by,
         coalesce(t.handover_user_id, t.planned_driver_id)
  FROM public.shipments s
  JOIN public.trips t ON t.id = s.trip_id
  WHERE s.packed_at IS NOT NULL
    AND ((s.status = 'packed' AND t.status = 'open') OR s.sent_at >= p_since)

  UNION ALL
  -- store: from leaving to the store accepting it.
  SELECT 'store', s.id, s.number, s.trip_id, s.store_id, s.sent_at, s.received_at, s.received_by, NULL::uuid
  FROM public.shipments s
  WHERE s.sent_at IS NOT NULL
    AND (s.status = 'sent' OR s.received_at >= p_since)

  UNION ALL
  -- problem: from raised to resolved.
  SELECT 'problem', g.id, dd.number, g.delivery_id, sh.store_id, g.created_at, g.resolved_at, g.resolved_by, NULL::uuid
  FROM public.delivery_signals g
  LEFT JOIN public.shipments sh ON sh.id = g.shipment_id
  LEFT JOIN public.deliveries dd ON dd.id = g.delivery_id
  WHERE g.status = 'open' OR g.resolved_at >= p_since
$$;

REVOKE ALL ON FUNCTION public.task_timeline(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_timeline(timestamptz) TO service_role;

CREATE INDEX IF NOT EXISTS delivery_events_delivery_type_idx
  ON public.delivery_events (delivery_id, type) WHERE delivery_id IS NOT NULL;
