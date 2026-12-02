-- CEO и оборот по обекти във времето (Владимир, 2026-12-02).
--
-- 1. Нова роля „CEO“ над администратора. CEO винаги е и Администратор, така че
--    users.role остава 'admin' и всички досегашни проверки и RLS правила работят
--    за него без промяна. Само CEO дава или маха ролята CEO и само CEO променя
--    ролите или деактивира профил на CEO. Сървърът (service role) и SQL Editor
--    (без влязъл потребител) минават: проверката там е в приложението.
-- 2. Функции, които сумират продажбите в базата (по ден, обект и продавач),
--    вместо приложението да тегли всеки ред (12 месеца са десетки хиляди реда):
--    - sales_turnover_by_day: оборот (Табло, за всички администратори);
--    - sales_profit_by_day: и покупната цена (само за CEO, проверката е в
--      приложението). Правилото за цената е като в „Стоката в пари“: всяка бройка
--      по цената на партидата си; партида с цена 0 и бройки без движение взимат
--      cost_price от каталога; ред без никаква цена не влиза в печалбата.
--    - sales_by_product: какво се продава къде и от кого (само за CEO);
--    - stale_stock: какво застоява в обектите (само за CEO).
--    Само за service_role: приложението проверява ролята и ги вика от сървъра.
-- 3. Индекс на stock_movements(sale_id) за втората функция.
--
-- Пуска се първо в staging, после в production. Само добавя; старият код
-- работи със същата база.

-- 1. Ролята ---------------------------------------------------------------

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_roles_known;
ALTER TABLE public.users ADD CONSTRAINT users_roles_known
  CHECK (roles <@ ARRAY['ceo', 'admin', 'office', 'seller', 'driver', 'accountant']::text[]);

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_ceo_is_admin;
ALTER TABLE public.users ADD CONSTRAINT users_ceo_is_admin
  CHECK (NOT ('ceo' = ANY (roles)) OR 'admin' = ANY (roles));

COMMENT ON COLUMN public.users.roles IS
  'Roles of the person: ceo, admin, office, seller, driver, accountant (several allowed; ceo always with admin). '
  'users.role is derived from it by users_sync_role: admin when roles hold admin, seller otherwise.';

-- Same as 20261112_user_roles, with 'ceo' first in the fixed order.
CREATE OR REPLACE FUNCTION public.users_sync_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.roles IS NULL OR cardinality(NEW.roles) = 0 THEN
      NEW.roles := ARRAY[coalesce(NEW.role, 'seller')];
    END IF;
  ELSIF NEW.roles IS NOT DISTINCT FROM OLD.roles AND NEW.role IS DISTINCT FROM OLD.role THEN
    -- Old code changed only role: swap admin/seller, keep the other roles.
    NEW.roles := array_remove(array_remove(OLD.roles, 'admin'), 'seller') || ARRAY[coalesce(NEW.role, 'seller')];
  END IF;

  -- No duplicates, fixed order.
  NEW.roles := ARRAY(
    SELECT r FROM unnest(ARRAY['ceo', 'admin', 'office', 'seller', 'driver', 'accountant']) WITH ORDINALITY AS k(r, i)
    WHERE r = ANY (NEW.roles) ORDER BY i
  ) || ARRAY(SELECT DISTINCT r FROM unnest(NEW.roles) AS x(r)
             WHERE r <> ALL (ARRAY['ceo', 'admin', 'office', 'seller', 'driver', 'accountant']));
  -- (an unknown role is kept here so the CHECK refuses it with a clear error)

  IF cardinality(NEW.roles) = 0 THEN
    RAISE EXCEPTION 'Потребителят трябва да има поне една роля' USING ERRCODE = '23514';
  END IF;

  NEW.role := CASE WHEN 'admin' = ANY (NEW.roles) THEN 'admin' ELSE 'seller' END;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.users_sync_role() FROM PUBLIC, anon, authenticated;

-- Admins may write public.users straight through the API ("Admins full access
-- users"), so the rule "only a CEO gives CEO" has to hold here too.
-- The trigger fires before users_sync_role (triggers run in name order).
CREATE OR REPLACE FUNCTION public.users_guard_ceo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_is_ceo boolean;
BEGIN
  -- No signed-in person: the server with the service key, or the SQL Editor.
  IF v_actor IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  SELECT 'ceo' = ANY (u.roles) AND 'admin' = ANY (u.roles) AND u.is_active IS NOT FALSE
    INTO v_is_ceo
    FROM public.users u WHERE u.id = v_actor;
  IF coalesce(v_is_ceo, false) THEN
    RETURN coalesce(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF 'ceo' = ANY (coalesce(NEW.roles, '{}')) THEN
      RAISE EXCEPTION 'Само CEO може да дава ролята CEO' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF ('ceo' = ANY (coalesce(OLD.roles, '{}')) OR 'ceo' = ANY (coalesce(NEW.roles, '{}')))
       AND (NEW.roles IS DISTINCT FROM OLD.roles
            OR NEW.role IS DISTINCT FROM OLD.role
            OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
      RAISE EXCEPTION 'Само CEO може да дава ролята CEO и да променя профил на CEO' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF 'ceo' = ANY (coalesce(OLD.roles, '{}')) THEN
      RAISE EXCEPTION 'Само CEO може да изтрие профил на CEO' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

REVOKE ALL ON FUNCTION public.users_guard_ceo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS users_guard_ceo ON public.users;
CREATE TRIGGER users_guard_ceo
  BEFORE INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_guard_ceo();

-- 2. Оборот и печалба по ден и обект ----------------------------------------

-- (DROP first: an earlier copy of this file returned fewer columns.)
DROP FUNCTION IF EXISTS public.sales_turnover_by_day(date, date);
DROP FUNCTION IF EXISTS public.sales_profit_by_day(date, date);

CREATE OR REPLACE FUNCTION public.sales_turnover_by_day(p_from date, p_to date)
RETURNS TABLE (sale_date date, store_id uuid, sold_by uuid, revenue numeric, units bigint)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT s.sale_date, s.store_id, s.sold_by, sum(s.quantity * s.sale_price), sum(s.quantity)::bigint
  FROM public.sales s
  WHERE s.voided = false
    AND s.sale_date BETWEEN p_from AND p_to
  GROUP BY s.sale_date, s.store_id, s.sold_by
$$;

REVOKE ALL ON FUNCTION public.sales_turnover_by_day(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_turnover_by_day(date, date) TO service_role;

CREATE OR REPLACE FUNCTION public.sales_profit_by_day(p_from date, p_to date)
RETURNS TABLE (sale_date date, store_id uuid, sold_by uuid, revenue numeric, revenue_with_cost numeric, cost numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH s AS (
    SELECT s.id, s.sale_date, s.store_id, s.sold_by, s.quantity,
           s.quantity * s.sale_price AS revenue,
           CASE WHEN p.cost_price > 0 THEN p.cost_price END AS fallback
    FROM public.sales s
    LEFT JOIN public.products p ON p.id = s.product_id
    WHERE s.voided = false
      AND s.sale_date BETWEEN p_from AND p_to
  ),
  mv AS (
    SELECT m.sale_id,
           sum(abs(m.quantity)) AS units,
           sum(abs(m.quantity) * coalesce(CASE WHEN m.unit_cost > 0 THEN m.unit_cost END, s.fallback)) AS cost,
           bool_or(coalesce(CASE WHEN m.unit_cost > 0 THEN m.unit_cost END, s.fallback) IS NULL) AS unknown
    FROM public.stock_movements m
    JOIN s ON s.id = m.sale_id
    WHERE m.type = 'sell'
    GROUP BY m.sale_id
  ),
  line AS (
    SELECT s.sale_date, s.store_id, s.sold_by, s.revenue,
           CASE
             WHEN coalesce(mv.unknown, false) THEN NULL
             WHEN s.quantity - coalesce(mv.units, 0) > 0 AND s.fallback IS NULL THEN NULL
             ELSE coalesce(mv.cost, 0) + greatest(s.quantity - coalesce(mv.units, 0), 0) * coalesce(s.fallback, 0)
           END AS line_cost
    FROM s
    LEFT JOIN mv ON mv.sale_id = s.id
  )
  SELECT l.sale_date, l.store_id, l.sold_by,
         sum(l.revenue),
         coalesce(sum(l.revenue) FILTER (WHERE l.line_cost IS NOT NULL), 0),
         coalesce(sum(l.line_cost), 0)
  FROM line l
  GROUP BY l.sale_date, l.store_id, l.sold_by
$$;

REVOKE ALL ON FUNCTION public.sales_profit_by_day(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_profit_by_day(date, date) TO service_role;

-- Какво се продава къде и кой какво продава: бройки и оборот по обект,
-- продавач и продукт (само за CEO).
DROP FUNCTION IF EXISTS public.sales_by_store_product(date, date);
CREATE OR REPLACE FUNCTION public.sales_by_product(p_from date, p_to date)
RETURNS TABLE (store_id uuid, sold_by uuid, product_id uuid, units bigint, revenue numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT s.store_id, s.sold_by, s.product_id, sum(s.quantity)::bigint, sum(s.quantity * s.sale_price)
  FROM public.sales s
  WHERE s.voided = false
    AND s.sale_date BETWEEN p_from AND p_to
  GROUP BY s.store_id, s.sold_by, s.product_id
$$;

REVOKE ALL ON FUNCTION public.sales_by_product(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_by_product(date, date) TO service_role;

-- Какво застоява: стока в обекта, която стои там поне p_days дни и не е
-- продадена там през последните p_days дни. Стойността е по покупната цена на
-- партидите (0 -> cost_price от каталога), като в „Стоката в пари“.
CREATE OR REPLACE FUNCTION public.stale_stock(p_days int)
RETURNS TABLE (store_id uuid, product_id uuid, units bigint, value numeric, last_sale date, since timestamptz)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH stock AS (
    SELECT b.store_id, b.product_id,
           sum(b.quantity_remaining)::bigint AS units,
           sum(b.quantity_remaining * coalesce(CASE WHEN b.unit_cost > 0 THEN b.unit_cost END,
                                              CASE WHEN p.cost_price > 0 THEN p.cost_price END, 0)) AS value,
           min(b.created_at) AS since
    FROM public.stock_batches b
    JOIN public.products p ON p.id = b.product_id
    WHERE b.quantity_remaining > 0
    GROUP BY b.store_id, b.product_id
  ),
  last AS (
    SELECT s.store_id, s.product_id, max(s.sale_date) AS last_sale
    FROM public.sales s
    WHERE s.voided = false
    GROUP BY s.store_id, s.product_id
  )
  SELECT st.store_id, st.product_id, st.units, st.value, l.last_sale, st.since
  FROM stock st
  LEFT JOIN last l ON l.store_id = st.store_id AND l.product_id = st.product_id
  WHERE (l.last_sale IS NULL OR l.last_sale < current_date - p_days)
    AND st.since < now() - make_interval(days => p_days)
$$;

REVOKE ALL ON FUNCTION public.stale_stock(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stale_stock(int) TO service_role;

-- 3. Индекс -------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_movements_sale ON public.stock_movements (sale_id) WHERE sale_id IS NOT NULL;

-- 4. Ключ „Админите виждат сметнатото“ ----------------------------------------
-- Владимир, 2026-12-02: сметнатите продажби (оборот, графики, Отчети, експорт по
-- обекти и продукти) вижда само CEO. Не е сигурен колко е нужно, затова е един
-- ключ, който CEO включва на „Развитие“, и админите пак ги виждат. Един ред,
-- по подразбиране изключен. Чете и пише само сървърът (service role), след като
-- провери, че човекът е CEO.

CREATE TABLE IF NOT EXISTS public.ceo_settings (
  id                 integer PRIMARY KEY DEFAULT 1 CONSTRAINT ceo_settings_one_row CHECK (id = 1),
  admins_see_figures boolean NOT NULL DEFAULT false,
  updated_by         uuid REFERENCES public.users(id),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ceo_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.ceo_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ceo_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ceo_settings TO service_role;
