-- AI асистент за всички роли (2026-12-06).
-- 1. Видове карти в ai_actions: 'product_image' (от PR #21) и картите за служителите:
--    'stock_request' (заявка към Офис), 'leave_request' (молба за отпуск), 'task_done' (готова задача).
--    Включва и 20261117_ai_assistant_product_image.sql; безопасно е и двете да се пуснат.
-- 2. Два ключа в Настройки → AI, и двата ИЗКЛЮЧЕНИ отначало:
--    staff_enabled  — асистентът за служители, които не са администратори (всеки пак иска отметка);
--    staff_actions  — техните карти с бутон (заявка, отпуск, готова задача, файл със собствените им цифри).
-- 3. Нова отметка в Настройки → Известия: „AI асистент: въпроси извън ролята“.
-- Само добавя; старият код работи и след нея. Може да се пусне повторно.

BEGIN;

ALTER TABLE public.ai_actions DROP CONSTRAINT IF EXISTS ai_actions_kind_check;
ALTER TABLE public.ai_actions ADD CONSTRAINT ai_actions_kind_check CHECK (kind IN
  ('delivery_draft', 'supplier_order', 'product_create', 'product_update', 'product_image', 'excel', 'document',
   'stock_request', 'leave_request', 'task_done'));

ALTER TABLE public.ai_assistant_settings ADD COLUMN IF NOT EXISTS staff_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.ai_assistant_settings ADD COLUMN IF NOT EXISTS staff_actions boolean NOT NULL DEFAULT false;

ALTER TABLE public.discord_settings ADD COLUMN IF NOT EXISTS send_ai boolean NOT NULL DEFAULT true;

COMMIT;
