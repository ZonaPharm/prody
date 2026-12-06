-- Сутрешен бриф за CEO и напомняния (Владимир, 2026-12-04): „Изоставащите
-- задачи да се напомнят и бутат напред“. Избра „Сами, веднъж на ден“:
--  - всяка сутрин (cron-ът в 07:00) който има закъсняла задача получава
--    известие в „Задачи“; ако никой не я е поел — екипът (Офис, магазинът,
--    админите);
--  - от брифа CEO може да напомни веднага („Напомни“) или да даде задачата на
--    някого („Възложи“), който също получава известие.
--
-- Тук: два нови вида известия и дневник на напомнянията, за да не се праща
-- едно и също два пъти в един ден и CEO да вижда кога е напомнено.

-- Нови видове известия. ЦЕЛИЯТ списък (20261112_user_roles.sql + новите две).
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
    ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
      'trip_assigned', 'trip_unassigned', 'trip_changed', 'trip_cancelled',
      'shipment_coming', 'shipment_sent', 'shipment_removed',
      'shipment_issue', 'label_waiting',
      'task_late', 'task_assigned'));
  END IF;
END $$;

-- Едно напомняне за една задача (както в task_timeline / task_claims):
--   label = доставка, pack и send = курс, store = пратка, problem = сигнал.
-- by_user е празно за автоматичното сутрешно напомняне.
CREATE TABLE IF NOT EXISTS public.task_reminders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL
              CONSTRAINT task_reminders_kind_check CHECK (kind IN ('label', 'pack', 'send', 'store', 'problem')),
  ref_id      uuid NOT NULL,
  reminded_at timestamptz NOT NULL DEFAULT now(),
  by_user     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recipients  integer NOT NULL DEFAULT 0 CONSTRAINT task_reminders_recipients_check CHECK (recipients >= 0)
);

CREATE INDEX IF NOT EXISTS task_reminders_task_idx ON public.task_reminders (kind, ref_id, reminded_at DESC);
CREATE INDEX IF NOT EXISTS task_reminders_at_idx ON public.task_reminders (reminded_at DESC);

ALTER TABLE public.task_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_reminders TO service_role;

COMMENT ON TABLE public.task_reminders IS
  'Напомняния за закъснели задачи: сутрешните (by_user празно) и „Напомни“ от брифа на CEO. Само за сървъра.';
