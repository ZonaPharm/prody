-- Ръчни задачи (Владимир, 2026-12-05): „да може да му се назначат ако е нужно…
-- може да има работа по друг повод, който не можем да изчислим“. CEO възлага
-- направо работа, която не идва от доставките: какво, на кого, за колко време
-- (оценка в часове) и до кога. Човекът я вижда в „Задачи“ и натиска „Готово“.
-- Влиза в натоварването и в сутрешните напомняния, когато срокът мине.
--
-- Тук: таблицата, нов вид напомняне (manual) и известие „Готово“ към този,
-- който е възложил. Пише и чете само сървърът (ролите се проверяват в
-- приложението, както при task_claims).

CREATE TABLE IF NOT EXISTS public.manual_tasks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title          text NOT NULL CONSTRAINT manual_tasks_title_check CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  note           text CONSTRAINT manual_tasks_note_check CHECK (note IS NULL OR length(note) <= 2000),
  assignee_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_by     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- Колко време ще отнеме, по оценка на възложилия (часове).
  estimate_hours numeric(6, 1) CONSTRAINT manual_tasks_estimate_check CHECK (estimate_hours IS NULL OR (estimate_hours > 0 AND estimate_hours <= 2000)),
  due_at         timestamptz,
  status         text NOT NULL DEFAULT 'open'
                 CONSTRAINT manual_tasks_status_check CHECK (status IN ('open', 'done', 'cancelled')),
  done_at        timestamptz,
  done_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  done_note      text CONSTRAINT manual_tasks_done_note_check CHECK (done_note IS NULL OR length(done_note) <= 2000),
  CONSTRAINT manual_tasks_done_check CHECK ((status = 'open') = (done_at IS NULL))
);

CREATE INDEX IF NOT EXISTS manual_tasks_open_idx ON public.manual_tasks (assignee_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS manual_tasks_done_idx ON public.manual_tasks (done_at DESC) WHERE status = 'done';

ALTER TABLE public.manual_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.manual_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manual_tasks TO service_role;

COMMENT ON TABLE public.manual_tasks IS
  'Задачи, възложени направо от CEO (не идват от доставките): какво, на кого, оценка в часове, срок. Само за сървъра.';

-- Напомнянията: и ръчните задачи (ref_id = manual_tasks.id).
ALTER TABLE public.task_reminders DROP CONSTRAINT IF EXISTS task_reminders_kind_check;
ALTER TABLE public.task_reminders ADD CONSTRAINT task_reminders_kind_check
  CHECK (kind IN ('label', 'pack', 'send', 'store', 'problem', 'manual'));

-- Известия: ЦЕЛИЯТ списък (20261211_task_reminders.sql + task_done).
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
    ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
      'trip_assigned', 'trip_unassigned', 'trip_changed', 'trip_cancelled',
      'shipment_coming', 'shipment_sent', 'shipment_removed',
      'shipment_issue', 'label_waiting',
      'task_late', 'task_assigned', 'task_done'));
  END IF;
END $$;
