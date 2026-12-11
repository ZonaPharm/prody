import { codeVariants } from './index'

/**
 * A PostgREST filter that finds products by an exact scanned code (factory or
 * internal, UPC with or without the leading 0). Null when the text cannot be a
 * barcode: then there is nothing to look up, and nothing odd reaches the query.
 */
export function exactCodeFilter(text: string | null | undefined): string | null {
  const codes = codeVariants(text)
  if (codes.length === 0 || codes.some(c => !/^[A-Za-z0-9\-./+]{1,48}$/.test(c))) return null
  const list = codes.join(',')
  return `barcode.in.(${list}),internal_barcode.in.(${list})`
}
