-- Входящи документи по мейл (фактури, стокови разписки, приемо-предавателни протоколи).
--
-- Prody проверява една пощенска кутия (IMAP, например dokumenti@zonapharm.com в
-- SuperHosting) на всеки 15 минути и с бутона „Провери сега“. Всяко писмо става ред
-- в inbox_messages, всеки прикачен файл ред в inbox_documents. Документът се чете
-- (XML без AI; PDF и снимки с AI) и админ вижда разчетеното с проверките до него.
-- Доставка се прави САМО с бутон от човек; нищо не се записва в склада само.
--
--   inbox_settings       една редица: адрес, сървър, потребител, парола на кутията.
--                        Паролата не излиза от сървъра (никакви права за сесиите).
--   inbox_messages       писмата: подател, тема, кога, какво е станало с тях.
--   inbox_documents      файловете от писмата и разчетеното от тях.
--   inbox_senders        познатите податели (адрес → доставчик), за да се познава
--                        доставчикът. С „само познати податели“ другите не се взимат.
--   inbox_product_links  кой продукт от каталога е даден ред от документа на даден
--                        доставчик (учи се при всяка направена доставка).
--   inbox_supplier_hints „обучението“ по доставчик: указание, написано от админ
--                        (напр. „количеството е в кутии по 10“), и пример от последния
--                        проверен документ. И двете отиват към AI при следващия документ.
--   suppliers.eik        ЕИК на доставчика, за да се познава от документа.
--   storage inbox-files  частна папка за файловете.
--
-- Само добавя: нови таблици и една празна колона. Старият код не ги вижда.
-- Без връзки (foreign key) към продукти, доставки и поръчки: изтриването на чернова
-- или продукт не бива да спира заради входящ документ. Може да се пусне повторно.
-- Първо STAGING, после PRODUCTION, преди сливането на кода.

BEGIN;

ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS eik text;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'suppliers_eik_check' AND conrelid = 'public.suppliers'::regclass
  ) THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_eik_check
      CHECK (eik IS NULL OR eik ~ '^[0-9]{9}([0-9]{4})?$');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.inbox_settings (
  id               smallint PRIMARY KEY DEFAULT 1 CONSTRAINT inbox_settings_one_row CHECK (id = 1),
  enabled          boolean NOT NULL DEFAULT false,
  address          text,
  imap_host        text DEFAULT 'zonapharm.com',
  imap_port        integer NOT NULL DEFAULT 993 CONSTRAINT inbox_settings_port_check CHECK (imap_port BETWEEN 1 AND 65535),
  imap_secure      boolean NOT NULL DEFAULT true,
  imap_user        text,
  imap_pass        text,
  folder           text NOT NULL DEFAULT 'INBOX',
  -- false (Владимир, 11.12: „нека чете всичко“): всяко писмо се взима.
  -- true: писмо от непознат подател не се взима изобщо (за лична кутия);
  -- пази се само адресът му в skipped_senders, за да се добави с едно натискане.
  only_known       boolean NOT NULL DEFAULT false,
  skipped_senders  jsonb NOT NULL DEFAULT '[]'::jsonb,
  uid_validity     bigint,
  last_uid         bigint NOT NULL DEFAULT 0,
  last_check_at    timestamptz,
  last_check_ok    boolean,
  last_check_error text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES public.users(id)
);
-- Нашите фирми [{name, eik}]: наша фирма купува = доставка; наша фирма продава =
-- изходящ документ, без доставка (Владимир, 11.12: „получаваме ли, продаваме ли“).
ALTER TABLE public.inbox_settings ADD COLUMN IF NOT EXISTS own_companies jsonb NOT NULL DEFAULT '[]'::jsonb;
INSERT INTO public.inbox_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.inbox_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Message-ID на писмото (или uid в кутията): едно писмо влиза веднъж.
  message_key text NOT NULL UNIQUE,
  imap_uid    bigint,
  from_email  text,
  from_name   text,
  subject     text,
  body_text   text,
  received_at timestamptz,
  status      text NOT NULL DEFAULT 'new'
              CONSTRAINT inbox_messages_status_check CHECK (status IN ('new', 'held', 'done', 'ignored')),
  supplier_id uuid,
  handled_by  uuid REFERENCES public.users(id),
  handled_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_messages_created_idx ON public.inbox_messages (created_at DESC);
CREATE INDEX IF NOT EXISTS inbox_messages_status_idx ON public.inbox_messages (status);

CREATE TABLE IF NOT EXISTS public.inbox_documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id        uuid NOT NULL REFERENCES public.inbox_messages(id),
  file_name         text NOT NULL,
  mime              text,
  size_bytes        integer,
  storage_path      text,
  file_kind         text NOT NULL
                    CONSTRAINT inbox_documents_kind_check CHECK (file_kind IN ('pdf', 'image', 'xml', 'sheet', 'other')),
  status            text NOT NULL DEFAULT 'waiting'
                    CONSTRAINT inbox_documents_status_check
                    CHECK (status IN ('waiting', 'held', 'reading', 'read', 'failed', 'skipped', 'done')),
  read_by           text CONSTRAINT inbox_documents_read_by_check CHECK (read_by IS NULL OR read_by IN ('xml', 'ai_text', 'ai_image')),
  result            jsonb,
  error             text,
  attempts          integer NOT NULL DEFAULT 0,
  cost_usd          numeric(12,6) NOT NULL DEFAULT 0,
  reading_since     timestamptz,
  read_at           timestamptz,
  doc_kind          text,
  doc_number        text,
  doc_date          date,
  supplier_id       uuid,
  supplier_order_id uuid,
  delivery_id       uuid,
  done_by           uuid REFERENCES public.users(id),
  done_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_documents_message_idx ON public.inbox_documents (message_id);
CREATE INDEX IF NOT EXISTS inbox_documents_status_idx ON public.inbox_documents (status);

CREATE TABLE IF NOT EXISTS public.inbox_senders (
  email       text PRIMARY KEY CONSTRAINT inbox_senders_email_check CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
  supplier_id uuid,
  added_by    uuid REFERENCES public.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inbox_product_links (
  supplier_id uuid NOT NULL,
  doc_key     text NOT NULL,
  product_id  uuid NOT NULL,
  updated_by  uuid REFERENCES public.users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (supplier_id, doc_key)
);

CREATE TABLE IF NOT EXISTS public.inbox_supplier_hints (
  supplier_id uuid PRIMARY KEY,
  hint        text CONSTRAINT inbox_supplier_hints_hint_check CHECK (hint IS NULL OR length(hint) <= 2000),
  example     jsonb,
  updated_by  uuid REFERENCES public.users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Само сървърът (service role) чете и пише; екраните минават през проверка за админ.
ALTER TABLE public.inbox_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_messages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_documents     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_senders       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_product_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_supplier_hints ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.inbox_settings      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inbox_messages      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inbox_documents     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inbox_senders       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inbox_product_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inbox_supplier_hints FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.inbox_settings      TO service_role;
GRANT ALL ON TABLE public.inbox_messages      TO service_role;
GRANT ALL ON TABLE public.inbox_documents     TO service_role;
GRANT ALL ON TABLE public.inbox_senders       TO service_role;
GRANT ALL ON TABLE public.inbox_product_links TO service_role;
GRANT ALL ON TABLE public.inbox_supplier_hints TO service_role;

-- Частна папка за файловете (до 20 MB на файл).
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('inbox-files', 'inbox-files', false, 20971520)
ON CONFLICT (id) DO NOTHING;

COMMIT;
