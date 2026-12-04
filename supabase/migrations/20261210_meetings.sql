-- „Срещи“ (Владимир, 2026-12-04): video meetings in Prody on our own Jitsi
-- (Coolify, server Libra). Everyone has a button to a room that is always open;
-- an admin or the CEO schedules a meeting for a day and hour and chooses who is
-- to come. The invited see it in „Задачи“ and get a notification.
--
-- The video itself never touches this database: Jitsi lets a person in only with
-- a short token that the Prody server signs (src/lib/meetings/jitsi.ts). Here are
-- only the meetings, who is invited and who pressed „Влез“ (seen by the CEO and
-- by whoever scheduled the meeting).
--
-- Server only, like task_claims: the app reads and writes with the service role
-- and filters to the person itself. Nobody signed in reads these tables directly.

CREATE TABLE IF NOT EXISTS public.meetings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL CONSTRAINT meetings_title_check CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  notes        text CONSTRAINT meetings_notes_check CHECK (notes IS NULL OR length(notes) <= 2000),
  starts_at    timestamptz NOT NULL,
  duration_min integer NOT NULL DEFAULT 60 CONSTRAINT meetings_duration_check CHECK (duration_min BETWEEN 5 AND 480),
  -- Name of the Jitsi room: lowercase letters, digits and dashes.
  room         text NOT NULL UNIQUE CONSTRAINT meetings_room_check CHECK (room ~ '^[a-z0-9-]{6,64}$'),
  -- 'all' = everyone active when it was made; 'some' = people chosen one by one.
  -- Either way the invited are the rows of meeting_invitees.
  audience     text NOT NULL DEFAULT 'some' CONSTRAINT meetings_audience_check CHECK (audience IN ('all', 'some')),
  created_by   uuid NOT NULL REFERENCES public.users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES public.users(id)
);

CREATE INDEX IF NOT EXISTS meetings_starts_idx ON public.meetings (starts_at);

CREATE TABLE IF NOT EXISTS public.meeting_invitees (
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, user_id)
);

CREATE INDEX IF NOT EXISTS meeting_invitees_user_idx ON public.meeting_invitees (user_id);

-- Each press of „Влез“. meeting_id is null for the room that is always open.
CREATE TABLE IF NOT EXISTS public.meeting_joins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid REFERENCES public.meetings(id) ON DELETE CASCADE,
  room       text NOT NULL,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS meeting_joins_meeting_idx ON public.meeting_joins (meeting_id, joined_at);

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_invitees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_joins ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.meetings, public.meeting_invitees, public.meeting_joins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meetings, public.meeting_invitees, public.meeting_joins TO service_role;

COMMENT ON TABLE public.meetings IS 'Scheduled video meetings (Jitsi). Server only.';
COMMENT ON TABLE public.meeting_invitees IS 'Who is invited to a meeting. Server only.';
COMMENT ON TABLE public.meeting_joins IS 'Each press of „Влез“; meeting_id null = the room that is always open. Server only.';

-- Notifications about meetings. The list of kinds is read from the constraint as
-- it is now and the new ones are added, so kinds added elsewhere are kept.
DO $$
DECLARE
  v_def   text;
  v_kinds text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.notifications'::regclass AND c.conname = 'notifications_kind_check';

  -- Every quoted string, split on { , }: covers both IN ('a', 'b') and = ANY ('{a,b}').
  SELECT coalesce(array_agg(DISTINCT k), '{}') INTO v_kinds
  FROM regexp_matches(coalesce(v_def, ''), '''([^'']*)''', 'g') AS m,
       regexp_split_to_table(m[1], '[{},[:space:]]+') AS k
  WHERE k ~ '^[a-z_]+$';

  v_kinds := ARRAY(SELECT DISTINCT unnest(v_kinds || ARRAY[
    'trip_assigned', 'trip_unassigned', 'trip_changed', 'trip_cancelled',
    'shipment_coming', 'shipment_sent', 'shipment_removed', 'shipment_issue', 'label_waiting',
    'meeting_invited', 'meeting_changed', 'meeting_cancelled']) ORDER BY 1);

  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
  EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind = ANY (%L::text[]))', v_kinds);
END $$;

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS meeting_id uuid REFERENCES public.meetings(id) ON DELETE CASCADE;
