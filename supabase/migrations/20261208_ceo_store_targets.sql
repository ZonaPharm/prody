-- План по обекти (Владимир, 2026-12-02: „хубавата статистика е много важна,
-- както и плана“): CEO задава колко оборот очаква от всеки обект за месеца, а
-- „Развитие“ показва колко е изпълнено за избрания период и накъде върви
-- месецът. Вижда и пише само CEO: RLS без правила, само service role.
--
-- Пуска се първо в staging, после в production. Само добавя.

CREATE TABLE IF NOT EXISTS public.store_targets (
  store_id   uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  month      date NOT NULL CONSTRAINT store_targets_month_check CHECK (extract(day FROM month) = 1),
  revenue    numeric(12,2) NOT NULL CONSTRAINT store_targets_revenue_check CHECK (revenue > 0 AND revenue < 100000000),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, month)
);

ALTER TABLE public.store_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_targets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.store_targets TO service_role;

COMMENT ON TABLE public.store_targets IS
  'CEO-only monthly turnover target per store (month = first day of the month).';
