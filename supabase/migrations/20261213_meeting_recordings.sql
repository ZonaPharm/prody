-- Записи на срещите (Владимир, 2026-12-05): Jibri records on the Jitsi server
-- (Libra, meet.blv.bg) and keeps the files there. When a file is ready, the
-- server tells Prody (/api/hooks/recording); Prody keeps the list and gives a
-- link that works for a short time, only to who was invited (and admins).
-- The room that is always open has no meeting: its recordings are for admins.
--
-- Server only, like the other meeting tables.

ALTER TABLE public.meetings ADD COLUMN IF NOT EXISTS record boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.meetings.record IS 'Start recording when an admin enters (Jibri)';

CREATE TABLE IF NOT EXISTS public.meeting_recordings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id   uuid REFERENCES public.meetings(id) ON DELETE CASCADE,
  room         text NOT NULL,
  -- Path of the file under the recordings folder on the Jitsi server.
  file_path    text NOT NULL UNIQUE
               CONSTRAINT meeting_recordings_path_check CHECK (length(file_path) <= 300 AND file_path ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]*$' AND file_path !~ '\.\.'),
  size_bytes   bigint CONSTRAINT meeting_recordings_size_check CHECK (size_bytes IS NULL OR size_bytes >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- Hidden from the list by an admin; the file itself is removed on the server.
  deleted_at   timestamptz,
  deleted_by   uuid REFERENCES public.users(id)
);

CREATE INDEX IF NOT EXISTS meeting_recordings_meeting_idx ON public.meeting_recordings (meeting_id, created_at);

ALTER TABLE public.meeting_recordings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_recordings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meeting_recordings TO service_role;

COMMENT ON TABLE public.meeting_recordings IS 'Recordings of meetings kept on the Jitsi server (Jibri). Server only.';

-- „Записът е готов“: one more notification kind, the rest kept as they are.
DO $$
DECLARE
  v_def   text;
  v_kinds text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.notifications'::regclass AND c.conname = 'notifications_kind_check';

  SELECT coalesce(array_agg(DISTINCT k), '{}') INTO v_kinds
  FROM regexp_matches(coalesce(v_def, ''), '''([^'']*)''', 'g') AS m,
       regexp_split_to_table(m[1], '[{},[:space:]]+') AS k
  WHERE k ~ '^[a-z_]+$';

  v_kinds := ARRAY(SELECT DISTINCT unnest(v_kinds || ARRAY[
    'trip_assigned', 'trip_unassigned', 'trip_changed', 'trip_cancelled',
    'shipment_coming', 'shipment_sent', 'shipment_removed', 'shipment_issue', 'label_waiting',
    'meeting_invited', 'meeting_changed', 'meeting_cancelled', 'meeting_recording']) ORDER BY 1);

  ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
  EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind = ANY (%L::text[]))', v_kinds);
END $$;
