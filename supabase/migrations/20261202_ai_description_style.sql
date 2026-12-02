-- How AI writes product descriptions (Владимир, 2026-12-02): rules and 2-3 example
-- descriptions, ONE set for everybody, set in Настройки → AI. Used by „Напиши с AI“ in
-- the product form (/api/ai/describe), which can also read the product's source link.
--
-- Until now the rules were per user (users.ai_description_instructions) and the rewrite
-- did not even read them. That column stays: the app falls back to the user's own text
-- while the shared rules are empty, and Настройки starts from it.
--
-- ai_assistant_settings is the one-row settings table of the AI (service_role only, read
-- and written by the server after it checks the user is an admin). No new function, no
-- new grant. Re-runnable. Run in staging first, then production, BEFORE merging.

ALTER TABLE public.ai_assistant_settings
  ADD COLUMN IF NOT EXISTS description_rules text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description_examples text NOT NULL DEFAULT '';

ALTER TABLE public.ai_assistant_settings DROP CONSTRAINT IF EXISTS ai_assistant_settings_description_len;
ALTER TABLE public.ai_assistant_settings ADD CONSTRAINT ai_assistant_settings_description_len
  CHECK (length(description_rules) <= 4000 AND length(description_examples) <= 12000);

INSERT INTO public.ai_assistant_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

COMMENT ON COLUMN public.ai_assistant_settings.description_rules IS
  'Rules for „Напиши с AI“ (tone, what to include and leave out), for every admin.';
COMMENT ON COLUMN public.ai_assistant_settings.description_examples IS
  'Example product descriptions „Напиши с AI“ copies the style of.';
