-- Обект в разпределението на доставки (Владимир, 2026-12-11): „да има отметка при
-- магазините дали да се включва при разпределение на продукти при доставка“.
-- Телекомплект (партньор, без продавачи) излизаше в разпределението излишно.
--
-- stores.in_distribution: true = обектът има поле в „Разпределение“ на доставката и на
-- поръчката към доставчик. Всички обекти досега участват, затова DEFAULT true.
-- Офисът (is_warehouse) не е поле там: той взима остатъка и тази отметка не го засяга.
--
-- Additive: the code before this change does not read the column; the new code reads
-- stores with select('*') and treats a missing column as true, so the order of SQL and
-- deploy does not matter. A store taken out keeps any split it already has: the screens
-- still show it where it has units planned.

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS in_distribution boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.stores.in_distribution IS
  'Shown as a field in the delivery / supplier order distribution (Разпределение). The warehouse takes the rest and is not affected.';
