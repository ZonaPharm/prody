-- Предложения към CEO на „Развитие“: поръчка към доставчик и прехвърляне между обекти.
--
-- Prody само предлага (смята го всеки път наново от продажбите и наличностите),
-- CEO одобрява или отказва. Тук се пази само решението:
--   order     одобрено = чернова поръчка (ПР) с разпределение; админ я праща или
--             отбелязва „Поръчах я сам“. Отказано = редовете не се предлагат 14 дни.
--   transfer  одобрено = прехвърляне от обект А в обект Б (както „Прехвърли“) и
--             задача за хората в А да изпратят стоката. Отказано = 14 дни не се предлага.
--
-- lines: [{product_id, qty, plan?: [{store_id, planned_qty}]}] — какво е одобрено
-- или отказано. Връзките към други таблици са само за сведение (без FK), за да не
-- пречи редът на изтриване на продукт, поръчка или човек.
--
-- Таблицата е само за service_role: пише и чете се през /api/ceo/suggestions след
-- проверка, че човекът е CEO.

CREATE TABLE IF NOT EXISTS public.ceo_suggestions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CONSTRAINT ceo_suggestions_kind_check CHECK (kind IN ('order', 'transfer')),
  decision      text NOT NULL CONSTRAINT ceo_suggestions_decision_check CHECK (decision IN ('approved', 'rejected')),
  supplier_id   uuid,
  from_store_id uuid,
  to_store_id   uuid,
  lines         jsonb NOT NULL DEFAULT '[]'::jsonb
                CONSTRAINT ceo_suggestions_lines_check CHECK (jsonb_typeof(lines) = 'array'),
  reason        text CONSTRAINT ceo_suggestions_reason_check CHECK (reason IS NULL OR length(reason) <= 500),
  -- Одобрена поръчка: черновата ПР. Одобрено прехвърляне: задачата към обект А.
  order_id      uuid,
  task_id       uuid,
  -- Колко реда не минаха при прехвърляне (например някой продаде междувременно).
  failed        jsonb,
  decided_by    uuid,
  decided_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ceo_suggestions_target_check CHECK (
    (kind = 'order' AND supplier_id IS NOT NULL)
    OR (kind = 'transfer' AND from_store_id IS NOT NULL AND to_store_id IS NOT NULL AND from_store_id <> to_store_id)
  )
);

CREATE INDEX IF NOT EXISTS ceo_suggestions_decided_idx ON public.ceo_suggestions (decided_at DESC);

ALTER TABLE public.ceo_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ceo_suggestions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ceo_suggestions TO service_role;

COMMENT ON TABLE public.ceo_suggestions IS
  'CEO decisions on Prody''s proposals (order from a supplier, move between stores). Service role only; the proposals themselves are computed live.';
