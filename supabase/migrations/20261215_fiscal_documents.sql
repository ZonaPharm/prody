-- Електронни копия на документите от касовия апарат (КЛЕН).
--
-- The till reads each document's printed text from the device (Datecs command 125)
-- and keeps it here: receipts, сторно, X/Z reports, money in/out, служебни бонове.
-- One row per document number per device; a document read twice is kept once.
-- Never changed or deleted: what the device printed is a fact.
--
-- Additive: the app before this change reads none of it. Server only (service_role).

CREATE TABLE IF NOT EXISTS public.fiscal_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id     uuid NOT NULL REFERENCES public.fiscal_devices(id) ON DELETE RESTRICT,
  store_id      uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  doc_number    integer NOT NULL CONSTRAINT fiscal_documents_number_check CHECK (doc_number > 0),
  doc_type      text NOT NULL CONSTRAINT fiscal_documents_type_check CHECK (doc_type IN (
                  'sale', 'zreport', 'deposit', 'withdraw', 'xreport', 'service', 'invoice', 'reversal', 'credit-note', 'other')),
  doc_datetime  text,
  doc_date      date,
  z_number      integer,
  lines         text[] NOT NULL CONSTRAINT fiscal_documents_lines_check CHECK (cardinality(lines) <= 400),
  read_by       uuid NOT NULL REFERENCES public.users(id),
  read_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_documents_device_number_key UNIQUE (device_id, doc_number)
);
CREATE INDEX IF NOT EXISTS fiscal_documents_store_date_idx ON public.fiscal_documents (store_id, doc_date, doc_type);

ALTER TABLE public.fiscal_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_documents FROM PUBLIC, anon, authenticated, service_role;
-- Supabase gives service_role everything by default: only reading and adding here.
GRANT SELECT, INSERT ON public.fiscal_documents TO service_role;
COMMENT ON TABLE public.fiscal_documents IS
  'Text of every document read from a store''s fiscal device (КЛЕН): receipts, сторно, X/Z reports. Never changed or deleted. Server only.';
