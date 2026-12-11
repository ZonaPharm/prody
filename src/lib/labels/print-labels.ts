import { labelCode } from '@/lib/barcodes'
import { formatDeliveryNumber } from '@/lib/deliveries/format'
import { plainText } from '@/lib/labels/sheet'
import { importerLine, labelBodyText, labelOptionsOf, type LabelOptions } from '@/lib/labels/options'

/** One kind of label on the sheet page, with how many of it to print. */
export type PrintLabel = {
  key: string
  name: string
  description: string
  price: number | null
  /** Factory barcode, else the internal code (else SKU); empty for no barcode. */
  code: string
  /** Where the line comes from, e.g. "Д-000029"; empty when printed from the catalogue. */
  source: string
  count: number
  /** "Само цена": a small sticker with the price only, two to a cell (lib/labels/cells). */
  priceOnly: boolean
  /** The „Вносител: …“ line when the product prints it, else ''. */
  importer: string
  /** The product's label settings (products.label_options); the defaults print as before. */
  options: LabelOptions
}

type ProductRow = {
  name?: string | null
  description?: string | null
  wp_short_description?: string | null
  wp_usage?: string | null
  wp_ingredients?: string | null
  wp_warnings?: string | null
  price?: number | string | null
  barcode?: string | null
  internal_barcode?: string | null
  sku?: string | null
  label_kind?: string | null
  label_options?: unknown
  importer?: string | null
}

function face(p: ProductRow | null | undefined) {
  const options = labelOptionsOf(p?.label_options)
  return {
    name: p?.name ?? '—',
    // The description, and the shop texts the product is set to print (none by default).
    description: labelBodyText({
      description: plainText(p?.description) || plainText(p?.wp_short_description),
      usage: plainText(p?.wp_usage),
      ingredients: plainText(p?.wp_ingredients),
      warnings: plainText(p?.wp_warnings),
    }, options),
    price: p?.price == null ? null : Number(p.price),
    code: labelCode(p ?? {}),
    importer: options.importer ? importerLine(p?.importer) : '',
    // Without the column (old database) a full label, as printed so far.
    priceOnly: p?.label_kind === 'price',
    options,
  }
}

/** A delivery line from "Етикетиране": as many labels as units still without one. */
export function deliveryItemLabel(r: {
  id: string
  received_qty?: number | null
  labelled_qty?: number | null
  delivery?: { number?: number | null } | null
  product?: ProductRow | null
}): PrintLabel {
  return {
    key: r.id,
    ...face(r.product),
    source: formatDeliveryNumber(r.delivery?.number ?? null),
    count: Math.max(0, (r.received_qty ?? 0) - (r.labelled_qty ?? 0)),
  }
}

/** A product from the catalogue: one label to start with, the count is changed on the page. */
export function productLabel(p: ProductRow & { id: string }): PrintLabel {
  return { key: p.id, ...face(p), source: '', count: 1 }
}

/** The small line under the name in the list: source, code and price, the empty ones left out. */
export function labelMeta(l: Pick<PrintLabel, 'source' | 'code'>, price: string): string {
  return [l.source, l.code || 'без баркод', price].filter(Boolean).join(' · ')
}

/**
 * New prices (src/lib/price-changes): one location's units of a product whose price
 * changed, as many labels as units there, the location as the source („за Варна“).
 */
export function priceChangeLabel(p: ProductRow & { id: string }, row: { id: string; units: number }, store: string, kind?: string | null): PrintLabel {
  const f = face(p)
  // The kind at the change: a „Готов“ product with a price stuck by hand gets a
  // „Само цена“ sticker (the admin's answer in the price dialog).
  return { key: row.id, ...f, priceOnly: kind ? kind === 'price' : f.priceOnly, source: store ? `за ${store}` : '', count: Math.max(0, row.units) }
}
