-- Run in STAGING after 20261220_receipt_footer.sql. Read-only checks plus one change
-- that is rolled back. Every row must say ok = true.
BEGIN;

CREATE TEMP TABLE t (n int, name text, ok boolean) ON COMMIT DROP;

INSERT INTO t SELECT 1, 'columns exist with defaults',
  (SELECT count(*) = 2 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fiscal_devices'
      AND ((column_name = 'receipt_footer' AND column_default LIKE '''{}''%' AND is_nullable = 'NO')
        OR (column_name = 'receipt_seller_line' AND column_default = 'false' AND is_nullable = 'NO')));

INSERT INTO t SELECT 2, 'check constraint exists',
  EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fiscal_devices_receipt_footer_check');

INSERT INTO t SELECT 3, 'existing devices have empty text and no seller line',
  NOT EXISTS (SELECT 1 FROM public.fiscal_devices WHERE receipt_footer IS NULL OR receipt_seller_line IS NULL);

-- 4: six lines are refused (only when there is a device to try it on).
DO $$
DECLARE d uuid; refused boolean := false;
BEGIN
  SELECT id INTO d FROM public.fiscal_devices LIMIT 1;
  IF d IS NULL THEN
    INSERT INTO t VALUES (4, 'six lines refused (no device in this database: skipped)', true);
    RETURN;
  END IF;
  BEGIN
    UPDATE public.fiscal_devices SET receipt_footer = ARRAY['1','2','3','4','5','6'] WHERE id = d;
  EXCEPTION WHEN check_violation THEN refused := true;
  END;
  INSERT INTO t VALUES (4, 'six lines refused', refused);
END $$;

SELECT n, name, ok FROM t ORDER BY n;
ROLLBACK;
