-- Fast search in the incoming documents (Владимир 11.12: „да ги съхраняваме някъде,
-- за да може бързо и лесно да се работи с тях“): number, companies and ЕИК, the
-- product lines and the document's own text, in one column with a GIN index.
-- 'simple' keeps the words as written (lower case), so Bulgarian, codes and
-- numbers all match; the search adds :* for the start of a word.
-- Additive only: no DROP, no DELETE.

ALTER TABLE public.inbox_documents
  ADD COLUMN IF NOT EXISTS search tsvector GENERATED ALWAYS AS (
    to_tsvector('simple'::regconfig,
      coalesce(file_name, '') || ' ' ||
      coalesce(doc_number, '') || ' ' ||
      coalesce(result #>> '{doc,number}', '') || ' ' ||
      coalesce(result #>> '{doc,supplier,name}', '') || ' ' ||
      coalesce(result #>> '{doc,supplier,eik}', '') || ' ' ||
      coalesce(result #>> '{doc,buyer,name}', '') || ' ' ||
      coalesce(result #>> '{doc,buyer,eik}', '') || ' ' ||
      coalesce(jsonb_path_query_array(result, '$.doc.lines[*].name')::text, '') || ' ' ||
      coalesce(jsonb_path_query_array(result, '$.doc.lines[*].code')::text, '') || ' ' ||
      coalesce(jsonb_path_query_array(result, '$.doc.lines[*].barcode')::text, '') || ' ' ||
      left(coalesce(result #>> '{source,text}', ''), 20000))
  ) STORED;

CREATE INDEX IF NOT EXISTS inbox_documents_search_idx ON public.inbox_documents USING gin (search);
