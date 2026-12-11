-- Staging: run in Supabase SQL Editor. Every row must say true. Changes nothing (rolled back).
BEGIN;

CREATE TEMP TABLE _r (n int, ok boolean, what text) ON COMMIT DROP;

INSERT INTO _r SELECT 1,
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'stores' AND column_name = 'in_distribution'
            AND is_nullable = 'NO' AND column_default = 'true'),
  'колоната stores.in_distribution е NOT NULL DEFAULT true';

INSERT INTO public.stores (name, is_active) VALUES ('__test_in_distribution__', true);
INSERT INTO _r SELECT 2,
  (SELECT in_distribution FROM public.stores WHERE name = '__test_in_distribution__'),
  'нов обект участва по подразбиране';

UPDATE public.stores SET in_distribution = false WHERE name = '__test_in_distribution__';
INSERT INTO _r SELECT 3,
  (SELECT NOT in_distribution FROM public.stores WHERE name = '__test_in_distribution__'),
  'отметката се маха';

SELECT n, ok, what FROM _r ORDER BY n;
ROLLBACK;
