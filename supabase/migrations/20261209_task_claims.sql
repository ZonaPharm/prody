-- „Поемам“ (Владимир, 2026-12-04): a person takes a task in „Задачи“ on their own
-- name, so the CEO sees on „Развитие“ who let it wait, not only the team.
-- No reminders: it only shows on the CEO board (his choice).
--
-- What can be taken, and what ref_id is:
--   label   the labelling of one delivery      deliveries.id    (Офис / admin)
--   pack    the packing for one trip           trips.id         (Офис / admin)
--   store   accepting one shipment in a store  shipments.id     (that store / admin)
--   problem one „Не е наред“                   delivery_signals.id (admin)
-- Sending is already personal (the trip's driver or who hands over to the courier).
--
-- One row per task: whoever took it last. Someone else may take it over (the
-- first one is away). It can be let go only while the task is still open, so a
-- late task stays on the name of whoever had it.

CREATE TABLE IF NOT EXISTS public.task_claims (
  kind       text NOT NULL
             CONSTRAINT task_claims_kind_check CHECK (kind IN ('label', 'pack', 'store', 'problem')),
  ref_id     uuid NOT NULL,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id)
);

CREATE INDEX IF NOT EXISTS task_claims_user_idx ON public.task_claims (user_id);

ALTER TABLE public.task_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_claims TO service_role;

COMMENT ON TABLE public.task_claims IS
  'Who took a task in Задачи („Поемам“): label = delivery, pack = trip, store = shipment, problem = signal. Server only.';

-- Can the task still be done? Same rules as the cards in Задачи.
CREATE OR REPLACE FUNCTION public.task_is_open(p_kind text, p_ref uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE p_kind
    WHEN 'label' THEN EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.id = p_ref AND d.status NOT IN ('draft', 'cancelled')
        AND EXISTS (SELECT 1 FROM public.delivery_events e WHERE e.delivery_id = d.id AND e.type = 'received')
        AND EXISTS (SELECT 1 FROM public.delivery_items i WHERE i.delivery_id = d.id AND i.unlabelled_qty > 0))
    WHEN 'pack' THEN EXISTS (
      SELECT 1 FROM public.trips t JOIN public.shipments s ON s.trip_id = t.id
      WHERE t.id = p_ref AND t.status = 'open' AND s.status = 'packing')
    WHEN 'store' THEN EXISTS (
      SELECT 1 FROM public.shipments s WHERE s.id = p_ref AND s.status = 'sent')
    WHEN 'problem' THEN EXISTS (
      SELECT 1 FROM public.delivery_signals g WHERE g.id = p_ref AND g.status = 'open')
    ELSE false
  END
$$;

REVOKE ALL ON FUNCTION public.task_is_open(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_is_open(text, uuid) TO service_role;

-- Take (p_take = true) or let go (false). Returns 'ok', 'closed' (the task is
-- done or gone) or 'not_yours' (letting go of someone else's). Raises when the
-- person may not do this kind of task.
CREATE OR REPLACE FUNCTION public.claim_task(p_kind text, p_ref uuid, p_user uuid, p_take boolean)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user record;
  v_store uuid;
BEGIN
  SELECT id, roles, store_id, is_active INTO v_user FROM public.users WHERE id = p_user;
  IF v_user.id IS NULL OR v_user.is_active IS FALSE THEN
    RAISE EXCEPTION 'Непознат потребител' USING ERRCODE = '42501';
  END IF;

  IF p_kind IN ('label', 'pack') THEN
    IF NOT (v_user.roles && ARRAY['admin', 'office']) THEN
      RAISE EXCEPTION 'Само Офис или администратор поема тази задача' USING ERRCODE = '42501';
    END IF;
  ELSIF p_kind = 'problem' THEN
    IF NOT ('admin' = ANY (v_user.roles)) THEN
      RAISE EXCEPTION 'Само администратор поема проблем' USING ERRCODE = '42501';
    END IF;
  ELSIF p_kind = 'store' THEN
    SELECT store_id INTO v_store FROM public.shipments WHERE id = p_ref;
    IF NOT ('admin' = ANY (v_user.roles)) AND v_user.store_id IS DISTINCT FROM v_store THEN
      RAISE EXCEPTION 'Само магазинът на пратката поема приемането' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'Непозната задача: %', p_kind USING ERRCODE = '22023';
  END IF;

  IF NOT public.task_is_open(p_kind, p_ref) THEN
    RETURN 'closed';
  END IF;

  IF p_take THEN
    INSERT INTO public.task_claims AS c (kind, ref_id, user_id)
    VALUES (p_kind, p_ref, p_user)
    ON CONFLICT (kind, ref_id) DO UPDATE
      SET user_id = EXCLUDED.user_id, claimed_at = now()
      WHERE c.user_id IS DISTINCT FROM EXCLUDED.user_id;
    RETURN 'ok';
  END IF;

  DELETE FROM public.task_claims WHERE kind = p_kind AND ref_id = p_ref AND user_id = p_user;
  RETURN CASE WHEN FOUND THEN 'ok' ELSE 'not_yours' END;
END $$;

REVOKE ALL ON FUNCTION public.claim_task(text, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_task(text, uuid, uuid, boolean) TO service_role;

-- The CEO timeline (20261207_ceo_task_deadlines.sql), now with whoever took the
-- task as its owner. Same columns, so the app reads it the same way.
CREATE OR REPLACE FUNCTION public.task_timeline(p_since timestamptz)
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
  -- Labelling, per delivery: from the first receipt to the last label.
  SELECT 'label'::text, d.id, d.number, d.id, NULL::uuid, rcv.first_at,
         CASE WHEN open.n = 0 THEN lab.last_at END,
         CASE WHEN open.n = 0 THEN lab.last_by END,
         (SELECT c.user_id FROM public.task_claims c WHERE c.kind = 'label' AND c.ref_id = d.id)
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
  -- Packing, per shipment: taken per trip.
  SELECT 'pack', s.id, s.number, s.trip_id, s.store_id, s.created_at, s.packed_at, s.packed_by,
         (SELECT c.user_id FROM public.task_claims c WHERE c.kind = 'pack' AND c.ref_id = s.trip_id)
  FROM public.shipments s
  WHERE s.status = 'packing' OR s.packed_at >= p_since

  UNION ALL
  -- Sending: the trip's driver, or who hands it to the courier.
  SELECT 'send', s.id, s.number, s.trip_id, s.store_id, s.packed_at, s.sent_at, s.sent_by,
         coalesce(t.handover_user_id, t.planned_driver_id)
  FROM public.shipments s
  JOIN public.trips t ON t.id = s.trip_id
  WHERE s.packed_at IS NOT NULL
    AND ((s.status = 'packed' AND t.status = 'open') OR s.sent_at >= p_since)

  UNION ALL
  -- Accepting in the store.
  SELECT 'store', s.id, s.number, s.trip_id, s.store_id, s.sent_at, s.received_at, s.received_by,
         (SELECT c.user_id FROM public.task_claims c WHERE c.kind = 'store' AND c.ref_id = s.id)
  FROM public.shipments s
  WHERE s.sent_at IS NOT NULL
    AND (s.status = 'sent' OR s.received_at >= p_since)

  UNION ALL
  -- „Не е наред“.
  SELECT 'problem', g.id, dd.number, g.delivery_id, sh.store_id, g.created_at, g.resolved_at, g.resolved_by,
         (SELECT c.user_id FROM public.task_claims c WHERE c.kind = 'problem' AND c.ref_id = g.id)
  FROM public.delivery_signals g
  LEFT JOIN public.shipments sh ON sh.id = g.shipment_id
  LEFT JOIN public.deliveries dd ON dd.id = g.delivery_id
  WHERE g.status = 'open' OR g.resolved_at >= p_since
$$;

REVOKE ALL ON FUNCTION public.task_timeline(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_timeline(timestamptz) TO service_role;
