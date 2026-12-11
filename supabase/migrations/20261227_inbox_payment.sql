-- Payment of an incoming/outgoing document (Владимир 11.12: фактура по поръчка → „да види,
-- че е платена“). Prody does not see the bank: the document says how it is paid
-- (result->doc->payment), and a person marks it „Платена“ here.
-- Additive only: no DROP, no DELETE.

ALTER TABLE public.inbox_documents
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_by uuid REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS inbox_documents_supplier_order_idx
  ON public.inbox_documents (supplier_order_id) WHERE supplier_order_id IS NOT NULL;
