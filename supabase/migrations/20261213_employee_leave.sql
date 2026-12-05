-- Отпуски (Владимир, 2026-12-04): every employee asks for leave in Prody, the CEO
-- approves it with one tap and chooses who stands in, colleagues see who is off
-- when, and leave is refused when nobody from the person's list of substitutes
-- is free (his choice: „Списък заместници“).
--
--   leave_substitutes  who may stand in for whom, in order (the CEO sets it).
--                      An empty list means the person needs no substitute.
--   leave_requests     one row per leave: pending → approved / refused, or
--                      cancelled. substitute_id = who stands in; store_id = the
--                      person's own store when they asked (where the substitute
--                      goes; the till opens there on those days).
--
-- A person is "busy" on a day when they are on leave (pending or approved) or
-- already stand in for someone (pending or approved). Pending counts too, so two
-- people cannot both count on the same substitute.
--
-- Server only: every read and write goes through the app with the service role,
-- which hides the kind of leave (sick, unpaid) from colleagues.

CREATE TABLE IF NOT EXISTS public.leave_substitutes (
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  substitute_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  position      integer NOT NULL DEFAULT 0,
  updated_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, substitute_id),
  CONSTRAINT leave_substitutes_not_self CHECK (user_id <> substitute_id)
);

CREATE INDEX IF NOT EXISTS leave_substitutes_substitute_idx ON public.leave_substitutes (substitute_id);

CREATE TABLE IF NOT EXISTS public.leave_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind          text NOT NULL CONSTRAINT leave_requests_kind_check CHECK (kind IN ('paid', 'unpaid', 'sick')),
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  note          text CONSTRAINT leave_requests_note_check CHECK (note IS NULL OR length(note) <= 500),
  status        text NOT NULL DEFAULT 'pending'
                CONSTRAINT leave_requests_status_check CHECK (status IN ('pending', 'approved', 'refused', 'cancelled')),
  substitute_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  store_id      uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  refuse_reason text CONSTRAINT leave_requests_reason_check CHECK (refuse_reason IS NULL OR length(refuse_reason) <= 300),
  cancelled_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  cancelled_at  timestamptz,
  CONSTRAINT leave_requests_dates_check CHECK (end_date >= start_date AND end_date - start_date <= 366),
  CONSTRAINT leave_requests_sub_not_self CHECK (substitute_id IS NULL OR substitute_id <> user_id)
);

CREATE INDEX IF NOT EXISTS leave_requests_user_idx ON public.leave_requests (user_id, start_date);
CREATE INDEX IF NOT EXISTS leave_requests_substitute_idx ON public.leave_requests (substitute_id)
  WHERE substitute_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leave_requests_live_idx ON public.leave_requests (end_date, start_date)
  WHERE status IN ('pending', 'approved');

ALTER TABLE public.leave_substitutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leave_substitutes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.leave_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_substitutes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_requests TO service_role;

COMMENT ON TABLE public.leave_substitutes IS
  'Отпуски: who may stand in for whom (position = order of preference). Set by the CEO. Server only.';
COMMENT ON TABLE public.leave_requests IS
  'Отпуски: pending/approved/refused/cancelled; substitute_id stands in at store_id. Server only.';

-- Today in Bulgaria (the server runs in UTC).
CREATE OR REPLACE FUNCTION public.leave_today()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT (now() AT TIME ZONE 'Europe/Sofia')::date $$;

REVOKE ALL ON FUNCTION public.leave_today() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_today() TO service_role;

-- Is this person off or standing in for someone on any day of [p_start, p_end]?
-- p_ignore: a leave not to count (the one being decided).
CREATE OR REPLACE FUNCTION public.leave_person_busy(p_person uuid, p_start date, p_end date, p_ignore uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.leave_requests r
    WHERE r.status IN ('pending', 'approved')
      AND r.id IS DISTINCT FROM p_ignore
      AND (r.user_id = p_person OR r.substitute_id = p_person)
      AND r.start_date <= p_end AND r.end_date >= p_start)
$$;

REVOKE ALL ON FUNCTION public.leave_person_busy(uuid, date, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_person_busy(uuid, date, date, uuid) TO service_role;

-- The first free substitute from the person's list (in its order), or NULL.
CREATE OR REPLACE FUNCTION public.leave_free_substitute(p_user uuid, p_start date, p_end date, p_ignore uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT s.substitute_id
  FROM public.leave_substitutes s
  JOIN public.users u ON u.id = s.substitute_id
  WHERE s.user_id = p_user
    AND u.is_active IS NOT FALSE
    AND NOT public.leave_person_busy(s.substitute_id, p_start, p_end, p_ignore)
  ORDER BY s.position, u.display_name, u.id
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.leave_free_substitute(uuid, date, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_free_substitute(uuid, date, date, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.leave_is_ceo(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                 WHERE u.id = p_user AND 'ceo' = ANY (u.roles) AND u.is_active IS NOT FALSE)
$$;

REVOKE ALL ON FUNCTION public.leave_is_ceo(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_is_ceo(uuid) TO service_role;

-- Ask for leave (p_by = p_user), or the CEO enters it for someone (p_by = CEO).
-- Returns the new id. Rules:
--  * no overlap with the person's own pending/approved leave;
--  * платен/неплатен cannot start in the past (a sick leave can);
--  * a person with a list of substitutes needs one of them free on every day,
--    else 'Няма кой да ви замести' — except a sick leave and the CEO, who may
--    enter it anyway (the CEO then sees it without a substitute);
--  * the CEO's own leave and leave the CEO enters are approved at once.
CREATE OR REPLACE FUNCTION public.request_leave(
  p_user uuid, p_kind text, p_start date, p_end date, p_note text, p_by uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user   record;
  v_ceo    boolean := public.leave_is_ceo(p_by);
  v_has    boolean;
  v_sub    uuid;
  v_id     uuid;
  v_auto   boolean;
BEGIN
  -- One leave decision at a time, so two people cannot take the same last substitute.
  PERFORM pg_advisory_xact_lock(hashtext('prody_leave'));

  SELECT id, store_id, is_active INTO v_user FROM public.users WHERE id = p_user;
  IF v_user.id IS NULL OR v_user.is_active IS FALSE THEN
    RAISE EXCEPTION 'Непознат служител' USING ERRCODE = '42501';
  END IF;
  IF p_by IS DISTINCT FROM p_user AND NOT v_ceo THEN
    RAISE EXCEPTION 'Само CEO въвежда отпуска за друг' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('paid', 'unpaid', 'sick') THEN
    RAISE EXCEPTION 'Непознат вид отпуска' USING ERRCODE = '22023';
  END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start THEN
    RAISE EXCEPTION 'Изберете от кой до кой ден' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start > 366 THEN
    RAISE EXCEPTION 'Отпуската е по-дълга от година' USING ERRCODE = '22023';
  END IF;
  IF p_kind <> 'sick' AND NOT v_ceo AND p_start < public.leave_today() THEN
    RAISE EXCEPTION 'Отпуската не може да започва в миналото' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.leave_requests r
             WHERE r.user_id = p_user AND r.status IN ('pending', 'approved')
               AND r.start_date <= p_end AND r.end_date >= p_start) THEN
    RAISE EXCEPTION 'Вече има отпуска в някой от тези дни' USING ERRCODE = '23P01';
  END IF;

  v_has := EXISTS (SELECT 1 FROM public.leave_substitutes WHERE user_id = p_user);
  IF v_has THEN
    v_sub := public.leave_free_substitute(p_user, p_start, p_end);
    IF v_sub IS NULL AND p_kind <> 'sick' AND NOT v_ceo THEN
      RAISE EXCEPTION 'Няма кой да ви замести в тези дни' USING ERRCODE = 'P0001', HINT = 'no_substitute';
    END IF;
  END IF;

  v_auto := v_ceo;
  INSERT INTO public.leave_requests (user_id, kind, start_date, end_date, note, status, substitute_id, store_id,
                                     created_by, decided_by, decided_at)
  VALUES (p_user, p_kind, p_start, p_end, nullif(btrim(coalesce(p_note, '')), ''),
          CASE WHEN v_auto THEN 'approved' ELSE 'pending' END, v_sub, v_user.store_id,
          p_by, CASE WHEN v_auto THEN p_by END, CASE WHEN v_auto THEN now() END)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.request_leave(uuid, text, date, date, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_leave(uuid, text, date, date, text, uuid) TO service_role;

-- The CEO approves (p_approve, with the substitute, NULL = nobody) or refuses
-- (with a reason). Approving an approved leave again changes its substitute.
-- Returns 'ok' or 'closed' (refused or cancelled meanwhile).
CREATE OR REPLACE FUNCTION public.decide_leave(
  p_id uuid, p_ceo uuid, p_approve boolean, p_substitute uuid, p_reason text)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  r record;
  v_sub record;
BEGIN
  IF NOT public.leave_is_ceo(p_ceo) THEN
    RAISE EXCEPTION 'Само CEO одобрява отпуски' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('prody_leave'));

  SELECT * INTO r FROM public.leave_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR r.status IN ('refused', 'cancelled') THEN
    RETURN 'closed';
  END IF;

  IF NOT p_approve THEN
    IF r.status <> 'pending' THEN RETURN 'closed'; END IF;
    UPDATE public.leave_requests
    SET status = 'refused', substitute_id = NULL, decided_by = p_ceo, decided_at = now(),
        refuse_reason = nullif(btrim(coalesce(p_reason, '')), '')
    WHERE id = p_id;
    RETURN 'ok';
  END IF;

  IF p_substitute IS NOT NULL THEN
    SELECT id, display_name, is_active INTO v_sub FROM public.users WHERE id = p_substitute;
    IF v_sub.id IS NULL OR v_sub.is_active IS FALSE THEN
      RAISE EXCEPTION 'Непознат заместник' USING ERRCODE = '22023';
    END IF;
    IF p_substitute = r.user_id THEN
      RAISE EXCEPTION 'Служителят не може да замества сам себе си' USING ERRCODE = '22023';
    END IF;
    IF public.leave_person_busy(p_substitute, r.start_date, r.end_date, r.id) THEN
      RAISE EXCEPTION '% е в отпуск или замества друг в тези дни', v_sub.display_name USING ERRCODE = '23P01';
    END IF;
  END IF;

  UPDATE public.leave_requests
  SET status = 'approved', substitute_id = p_substitute,
      decided_by = CASE WHEN r.status = 'pending' THEN p_ceo ELSE decided_by END,
      decided_at = CASE WHEN r.status = 'pending' THEN now() ELSE decided_at END,
      refuse_reason = NULL
  WHERE id = p_id;
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION public.decide_leave(uuid, uuid, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_leave(uuid, uuid, boolean, uuid, text) TO service_role;

-- Cancel: the person their own leave while it waits or has not ended; the CEO any.
-- Returns 'ok', 'closed' (already refused/cancelled or over) or 'not_yours'.
CREATE OR REPLACE FUNCTION public.cancel_leave(p_id uuid, p_by uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  r record;
  v_ceo boolean := public.leave_is_ceo(p_by);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('prody_leave'));
  SELECT * INTO r FROM public.leave_requests WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR r.status IN ('refused', 'cancelled') THEN RETURN 'closed'; END IF;
  IF r.user_id IS DISTINCT FROM p_by AND NOT v_ceo THEN RETURN 'not_yours'; END IF;
  IF NOT v_ceo AND r.end_date < public.leave_today() THEN RETURN 'closed'; END IF;
  UPDATE public.leave_requests SET status = 'cancelled', cancelled_by = p_by, cancelled_at = now() WHERE id = p_id;
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION public.cancel_leave(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_leave(uuid, uuid) TO service_role;

-- The CEO sets the list of substitutes of one person, in order. Replaces it.
CREATE OR REPLACE FUNCTION public.set_leave_substitutes(p_user uuid, p_subs uuid[], p_ceo uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  IF NOT public.leave_is_ceo(p_ceo) THEN
    RAISE EXCEPTION 'Само CEO решава кой кого замества' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат служител' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_subs, '{}')) s(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = s.id)) THEN
    RAISE EXCEPTION 'Непознат заместник' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.leave_substitutes WHERE user_id = p_user;
  INSERT INTO public.leave_substitutes (user_id, substitute_id, position, updated_by)
  SELECT p_user, s.id, min(s.ord)::integer, p_ceo
  FROM unnest(coalesce(p_subs, '{}')) WITH ORDINALITY s(id, ord)
  WHERE s.id <> p_user
  GROUP BY s.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

REVOKE ALL ON FUNCTION public.set_leave_substitutes(uuid, uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_leave_substitutes(uuid, uuid[], uuid) TO service_role;

-- Agreed paid leave days per person and year („колко е заложено при уговорката“).
-- The CEO enters it; the app counts taken / waiting / left (working days of
-- approved / pending „Платен отпуск“).
CREATE TABLE IF NOT EXISTS public.leave_allowances (
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  year       integer NOT NULL CONSTRAINT leave_allowances_year_check CHECK (year BETWEEN 2020 AND 2100),
  days       integer NOT NULL CONSTRAINT leave_allowances_days_check CHECK (days BETWEEN 0 AND 366),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, year)
);

ALTER TABLE public.leave_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leave_allowances FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_allowances TO service_role;

COMMENT ON TABLE public.leave_allowances IS
  'Отпуски: agreed paid leave days per person and year, set by the CEO. Server only.';

-- The CEO sets (p_days) or clears (NULL) one person's days for one year.
CREATE OR REPLACE FUNCTION public.set_leave_allowance(p_user uuid, p_year integer, p_days integer, p_ceo uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT public.leave_is_ceo(p_ceo) THEN
    RAISE EXCEPTION 'Само CEO въвежда полагаемите дни' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    RAISE EXCEPTION 'Непознат служител' USING ERRCODE = '22023';
  END IF;
  IF p_days IS NULL THEN
    DELETE FROM public.leave_allowances WHERE user_id = p_user AND year = p_year;
    RETURN 'ok';
  END IF;
  IF p_days < 0 OR p_days > 366 THEN
    RAISE EXCEPTION 'Дните трябва да са между 0 и 366' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.leave_allowances (user_id, year, days, updated_by)
  VALUES (p_user, p_year, p_days, p_ceo)
  ON CONFLICT (user_id, year) DO UPDATE SET days = EXCLUDED.days, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION public.set_leave_allowance(uuid, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_leave_allowance(uuid, integer, integer, uuid) TO service_role;
