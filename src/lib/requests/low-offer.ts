import { type OfficeStockMap } from './office-stock'

/**
 * "Ниски наличности" in a store's Заявки: the products under their minimum here
 * that Офис can send now. A low product that Офис does not have is not offered
 * (Владимир, 2026-12-08: „при заявки искам от ниски наличности да предлага ако има
 * в офиса, не всички ниска наличност при тях“).
 */

export type LowProduct = {
  id: string
  name: string
  price: number | null
  min_quantity: number | null
  category?: unknown
}

export type LowOffer = {
  id: string
  name: string
  price: number | null
  category: string | null
  min_quantity: number
  current_qty: number
  /** Free in Офис: the most that can be asked for now (always above 0 here). */
  office_qty: number
  office_reason: null
}

/** The default minimum when a product has none (as before). */
export const DEFAULT_MIN = 5

function categoryName(c: unknown): string | null {
  if (Array.isArray(c)) return (c[0] as { name?: string } | undefined)?.name ?? null
  if (c && typeof c === 'object') return (c as { name?: string }).name ?? null
  return null
}

/** Store stock by product, from its batches. */
export function storeQuantities(batches: { product_id: string; quantity_remaining: number }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const b of batches) out[b.product_id] = (out[b.product_id] || 0) + Number(b.quantity_remaining || 0)
  return out
}

/**
 * Low here and free in Офис, the emptiest first (then by name). `products` are the
 * products the store has batches of; `qty` is the store's stock by product.
 */
export function lowStockOffer(
  products: LowProduct[],
  qty: Record<string, number>,
  office: OfficeStockMap,
): LowOffer[] {
  return products
    .map(p => ({
      id: p.id,
      name: p.name,
      price: p.price ?? null,
      category: categoryName(p.category),
      min_quantity: p.min_quantity || DEFAULT_MIN,
      current_qty: qty[p.id] || 0,
      office_qty: office[p.id]?.free ?? 0,
      office_reason: null,
    }))
    .filter(p => p.current_qty <= p.min_quantity && p.office_qty > 0)
    .sort((a, b) => a.current_qty - b.current_qty || a.name.localeCompare(b.name, 'bg'))
}
