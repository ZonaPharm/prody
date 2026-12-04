-- Вносител на продукта (по избор). Печата се на етикета, ако е отметнато в
-- products.label_options (importer / importerPos). Само добавя колона: старият код работи с нея.
alter table public.products
  add column if not exists importer text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_importer_length') then
    alter table public.products
      add constraint products_importer_length check (importer is null or char_length(importer) <= 150);
  end if;
end $$;

comment on column public.products.importer is 'Вносител (по избор); на етикета според label_options.importer';
