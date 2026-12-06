/**
 * The till's product list on a phone: how much of it is drawn and what is in
 * the cart already. Pure, so it is tested without a browser.
 */

/** Rows drawn at first, and added each time the seller reaches the end. */
export const TILL_PAGE = 60

/**
 * A shop has some 800 active products. Drawing them all made the till page
 * about 100 000 px tall on a phone and slow to open; the seller finds a product
 * by searching anyway, so the list is drawn a page at a time.
 */
export function visiblePart<T>(list: T[], limit: number): { shown: T[]; more: number } {
  const n = Math.max(0, Math.floor(limit))
  return { shown: list.slice(0, n), more: Math.max(0, list.length - n) }
}

/** Pieces of each product in the cart, by product id, for the "в количката" mark. */
export function cartCounts(items: { product: { id: string }; qty: number }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) out[i.product.id] = (out[i.product.id] || 0) + i.qty
  return out
}

/** The most pieces of one product a seller can type into the cart in one go. */
export const MAX_TYPED_QTY = 999

/**
 * A quantity typed into the cart („10“ for ten packs instead of ten taps on +).
 * Digits only; an empty or zero box gives null, so the row keeps its old number
 * until the seller types one (removing a product stays the × button's job).
 */
export function parseTypedQty(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const n = parseInt(t, 10)
  if (n < 1) return null
  return Math.min(n, MAX_TYPED_QTY)
}
