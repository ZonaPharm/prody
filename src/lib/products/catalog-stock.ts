import { lotOf, lotsInStock, type BatchLotRow, type LotInStock } from './lots'

export type StoreStock = { store_name: string; qty: number }

/** A stock batch as the catalogue reads it: its store and its delivery line (lot, expiry). */
export const CATALOG_BATCH_SELECT = 'product_id, quantity_remaining, store:stores(name), item:delivery_items(lot_number, expiry_date)'

/**
 * Per product: the count in each store (as the cards always showed it) and the lots
 * still in stock with their expiry date (empty when none was typed in).
 */
type CatalogBatch = {
  product_id: string
  quantity_remaining: number
  store?: { name?: string | null } | { name?: string | null }[] | null
  item?: unknown
}

export function catalogStock(batches: CatalogBatch[]): { stock: Record<string, StoreStock[]>; lots: Record<string, LotInStock[]> } {
  const stock: Record<string, StoreStock[]> = {}
  const rows: Record<string, BatchLotRow[]> = {}
  for (const b of batches ?? []) {
    const store = Array.isArray(b.store) ? b.store[0] : b.store
    const storeName = store?.name || '—'
    if (!stock[b.product_id]) stock[b.product_id] = []
    const existing = stock[b.product_id].find(s => s.store_name === storeName)
    if (existing) existing.qty += b.quantity_remaining
    else stock[b.product_id].push({ store_name: storeName, qty: b.quantity_remaining })
    ;(rows[b.product_id] ??= []).push({ quantity_remaining: b.quantity_remaining, store_name: storeName, ...lotOf(b.item) })
  }
  const lots: Record<string, LotInStock[]> = {}
  for (const [id, list] of Object.entries(rows)) {
    const l = lotsInStock(list)
    if (l.length > 0) lots[id] = l
  }
  return { stock, lots }
}
