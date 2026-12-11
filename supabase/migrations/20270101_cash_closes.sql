-- Затваряне на касата (Владимир, 2026-12-11): в края на деня продавачът брои
-- парите в касата на обекта, а Prody ги сравнява с това, което трябва да има
-- (разменни + внесени − изнесени + продажби в брой − върнати). Пази и сумата
-- от отчета на картовия терминал, преписана от продавача.
--
-- Всяко броене е отделен ред (нищо не се трие и не се поправя, освен бележката):
-- последното за обекта и деня е валидното. Пише и чете само сървърът (service
-- role); CEO вижда справката „Каса по дни“.
--
-- Пуска се първо в staging, после в production. Само добавя.

CREATE TABLE IF NOT EXISTS public.cash_closes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  day               date NOT NULL,
  -- What the seller counted in the drawer.
  counted           numeric(12, 2) NOT NULL CONSTRAINT cash_closes_counted_check CHECK (counted >= 0 AND counted < 10000000),
  -- What Prody computed at that moment, and from what.
  expected          numeric(12, 2) NOT NULL,
  difference        numeric(12, 2) GENERATED ALWAYS AS (counted - expected) STORED,
  opening           numeric(12, 2) NOT NULL DEFAULT 0 CONSTRAINT cash_closes_opening_check CHECK (opening >= 0),
  deposits          numeric(12, 2) NOT NULL DEFAULT 0 CONSTRAINT cash_closes_deposits_check CHECK (deposits >= 0),
  withdrawals       numeric(12, 2) NOT NULL DEFAULT 0 CONSTRAINT cash_closes_withdrawals_check CHECK (withdrawals >= 0),
  cash_sales        numeric(12, 2) NOT NULL DEFAULT 0,
  refunds           numeric(12, 2) NOT NULL DEFAULT 0 CONSTRAINT cash_closes_refunds_check CHECK (refunds >= 0),
  -- The store has a касов апарат: deposits/withdrawals come from it, no opening.
  has_device        boolean NOT NULL DEFAULT false,
  -- Card: the sales the terminal charged, and the terminal's own day total (typed, optional).
  card_sales        numeric(12, 2) NOT NULL DEFAULT 0,
  card_terminal     numeric(12, 2) CONSTRAINT cash_closes_card_terminal_check CHECK (card_terminal IS NULL OR (card_terminal >= 0 AND card_terminal < 10000000)),
  -- Stays in the drawer for tomorrow (разменни); the rest goes to the office.
  left_for_tomorrow numeric(12, 2) NOT NULL DEFAULT 0 CONSTRAINT cash_closes_left_check CHECK (left_for_tomorrow >= 0 AND left_for_tomorrow <= counted),
  note              text CONSTRAINT cash_closes_note_check CHECK (note IS NULL OR char_length(note) <= 500),
  created_by        uuid NOT NULL REFERENCES public.users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cash_closes_store_day_idx ON public.cash_closes (store_id, day, created_at DESC);
CREATE INDEX IF NOT EXISTS cash_closes_day_idx ON public.cash_closes (day);

ALTER TABLE public.cash_closes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cash_closes FROM PUBLIC, anon, authenticated, service_role;
-- Supabase gives service_role everything by default: reading, adding, and the note only.
GRANT SELECT, INSERT ON public.cash_closes TO service_role;
GRANT UPDATE (note) ON public.cash_closes TO service_role;

COMMENT ON TABLE public.cash_closes IS
  'End-of-day cash count per store (Затваряне на касата). One row per count, the latest per store and day counts. Server only.';
