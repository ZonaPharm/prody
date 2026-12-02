-- Срокове на задачите по вид и кой закъснява (Владимир, 2026-12-02): само CEO
-- ги задава и вижда. Тихо: никакви известия към другите.
--
-- 1. task_deadlines: срокът в часове за всеки вид задача, броен от момента, в
--    който задачата влиза в работа. Без ред = без срок. RLS без правила: пише и
--    чете само сървърът (service role), след като провери, че човекът е CEO.
-- 2. task_timeline(p_since): всяка стъпка на доставките, която е отворена сега
--    или е свършена след p_since: кога е започнала, кога е свършена и от кого.
--    Видовете:
--      receive  доставката е въведена        -> всичко е получено в Офис
--      label    стоката е получена в Офис    -> всичко е етикетирано
--      pack     пратката е в курс            -> опакована
--      send     пратката е опакована         -> курсът тръгва (шофьорът)
--      store    пратката е тръгнала          -> магазинът я е приел
--      problem  „Не е наред“ е отворен       -> решен
--    owner_id: определеният шофьор при send.
--
-- Пуска се първо в staging, после в production, след 20261202_ceo_role_turnover.
-- Само добавя.

CREATE TABLE IF NOT EXISTS public.task_deadlines (
  kind       text PRIMARY KEY
             CONSTRAINT task_deadlines_kind_check
             CHECK (kind IN ('receive', 'label', 'pack', 'send', 'store', 'problem')),
  hours      numeric(6,1) NOT NULL CONSTRAINT task_deadlines_hours_check CHECK (hours > 0 AND hours <= 2000),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.task_deadlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_deadlines FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_deadlines TO service_role;

COMMENT ON TABLE public.task_deadlines IS
  'CEO-only deadline in hours per task kind, counted from when the step becomes actionable. No row = no deadline.';

CREATE OR REPLACE FUNCTION public.task_timeline(p_since timestamptz)
RETURNS TABLE (
  kind       text,
  ref_id     uuid,
  ref_number integer,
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
  -- receive: from entering the delivery to the last line received.
  SELECT 'receive', d.id, d.number, NULL::uuid, d.created_at,
         CASE WHEN open.n = 0 THEN rcv.last_at END,
         CASE WHEN open.n = 0 THEN rcv.last_by END,
         NULL::uuid
  FROM public.deliveries d
  CROSS JOIN LATERAL (
    SELECT count(*) AS n FROM public.delivery_items i
    WHERE i.delivery_id = d.id AND i.received_qty < i.quantity
  ) open
  LEFT JOIN LATERAL (
    SELECT e.created_at AS last_at, e.created_by AS last_by
    FROM public.delivery_events e
    WHERE e.delivery_id = d.id AND e.type = 'received'
    ORDER BY e.created_at DESC LIMIT 1
  ) rcv ON true
  WHERE d.status NOT IN ('draft', 'cancelled')
    AND ((open.n > 0 AND d.status IN ('expected', 'in_progress')) OR (open.n = 0 AND rcv.last_at >= p_since))

  UNION ALL
  -- label: from the first receipt of a line to its last label.
  SELECT 'label', i.id, d.number, NULL::uuid, rcv.first_at,
         CASE WHEN i.unlabelled_qty = 0 THEN lab.last_at END,
         CASE WHEN i.unlabelled_qty = 0 THEN lab.last_by END,
         NULL::uuid
  FROM public.delivery_items i
  JOIN public.deliveries d ON d.id = i.delivery_id
  JOIN LATERAL (
    SELECT min(e.created_at) AS first_at
    FROM public.delivery_events e
    WHERE e.delivery_item_id = i.id AND e.type = 'received'
  ) rcv ON rcv.first_at IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT e.created_at AS last_at, e.created_by AS last_by
    FROM public.delivery_events e
    WHERE e.delivery_item_id = i.id AND e.type = 'labelled'
    ORDER BY e.created_at DESC LIMIT 1
  ) lab ON true
  WHERE d.status NOT IN ('draft', 'cancelled')
    AND i.received_qty > 0
    AND ((i.unlabelled_qty > 0) OR (lab.last_at >= p_since))

  UNION ALL
  -- pack: from the shipment on a trip to packed.
  SELECT 'pack', s.id, s.number, s.store_id, s.created_at, s.packed_at, s.packed_by, NULL::uuid
  FROM public.shipments s
  WHERE s.status = 'packing' OR s.packed_at >= p_since

  UNION ALL
  -- send: from packed to the trip leaving; the planned driver is the owner.
  SELECT 'send', s.id, s.number, s.store_id, s.packed_at, s.sent_at, s.sent_by, t.planned_driver_id
  FROM public.shipments s
  JOIN public.trips t ON t.id = s.trip_id
  WHERE s.packed_at IS NOT NULL
    AND ((s.status = 'packed' AND t.status = 'open') OR s.sent_at >= p_since)

  UNION ALL
  -- store: from leaving to the store accepting it.
  SELECT 'store', s.id, s.number, s.store_id, s.sent_at, s.received_at, s.received_by, NULL::uuid
  FROM public.shipments s
  WHERE s.sent_at IS NOT NULL
    AND (s.status = 'sent' OR s.received_at >= p_since)

  UNION ALL
  -- problem: from raised to resolved.
  SELECT 'problem', g.id, NULL::integer, sh.store_id, g.created_at, g.resolved_at, g.resolved_by, NULL::uuid
  FROM public.delivery_signals g
  LEFT JOIN public.shipments sh ON sh.id = g.shipment_id
  WHERE g.status = 'open' OR g.resolved_at >= p_since
$$;

REVOKE ALL ON FUNCTION public.task_timeline(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_timeline(timestamptz) TO service_role;

CREATE INDEX IF NOT EXISTS delivery_events_item_type_idx
  ON public.delivery_events (delivery_item_id, type) WHERE delivery_item_id IS NOT NULL;
