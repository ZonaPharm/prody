-- Проверка след 20261230_ai_assistant_roles.sql. Само чете.
-- Очаквано: 5 реда, всички с ok = true.
SELECT 'ai_actions allows product_image and the staff cards' AS check_name,
       pg_get_constraintdef(oid) LIKE '%product_image%' AND pg_get_constraintdef(oid) LIKE '%delivery_draft%'
       AND pg_get_constraintdef(oid) LIKE '%stock_request%' AND pg_get_constraintdef(oid) LIKE '%leave_request%'
       AND pg_get_constraintdef(oid) LIKE '%task_done%' AS ok
FROM pg_constraint WHERE conname = 'ai_actions_kind_check' AND conrelid = 'public.ai_actions'::regclass
UNION ALL
SELECT 'only one kind check',
       (SELECT count(*) = 1 FROM pg_constraint WHERE conname = 'ai_actions_kind_check' AND conrelid = 'public.ai_actions'::regclass)
UNION ALL
SELECT 'ai_assistant_settings.staff_enabled exists, default false',
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'ai_assistant_settings' AND column_name = 'staff_enabled'
                 AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
UNION ALL
SELECT 'ai_assistant_settings.staff_actions exists, default false',
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'ai_assistant_settings' AND column_name = 'staff_actions'
                 AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
UNION ALL
SELECT 'discord_settings.send_ai exists, default true',
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'discord_settings' AND column_name = 'send_ai'
                 AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'true');
