import { labelCode } from '@/lib/barcodes'
import { importerLine, labelBodyText, type LabelOptions } from '@/lib/labels/options'
import { plainText } from '@/lib/labels/sheet'
import type { FaceLabel } from '@/components/labels/label-face'

/** The product fields a label is made from: as saved, or as typed in the form. */
export type LabelSource = {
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
  importer?: string | null
}

/**
 * The label as it prints. One place for the product form's live preview and the
 * product page, so both show the same label.
 */
export function productLabelFace(p: LabelSource, options: LabelOptions): FaceLabel {
  const description = (plainText(p.description) || plainText(p.wp_short_description)).replace(/\s+/g, ' ').trim()
  const price = p.price == null || p.price === '' ? null : typeof p.price === 'number' ? p.price : parseFloat(p.price)
  return {
    name: (p.name ?? '').trim() || 'Име на продукта',
    description: labelBodyText({
      description,
      usage: plainText(p.wp_usage), ingredients: plainText(p.wp_ingredients), warnings: plainText(p.wp_warnings),
    }, options),
    price: price != null && Number.isFinite(price) ? price : null,
    code: labelCode({ barcode: p.barcode, internal_barcode: p.internal_barcode, sku: p.sku }),
    importer: options.importer ? importerLine(p.importer) : '',
    options,
  }
}
