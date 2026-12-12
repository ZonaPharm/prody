/**
 * Наличности към сайта (zonapharm.com, WooCommerce).
 *
 * The shop says only „Наличен“ or „Изчерпан“ (stock_status); it never counts
 * units (manage_stock stays false). Владимир's choice, 11.12.2026: shop orders
 * do not enter Prody yet, so a counted quantity would drop on an order and come
 * back up on the next push until the Office writes the order off.
 *
 * The number behind it is what the Office can send: office_free_stock().free
 * (Офис stock minus what open deliveries and packed shipments already need),
 * minus a reserve kept for the Office itself. Only products Prody pushed to the
 * shop (products.wp_product_id) are touched; everything else on the shop is
 * left as it is and listed, so someone can decide about it.
 *
 * Pure: no database, no network. sync.ts feeds it and applies the result.
 */

export type ShopStockStatus = 'instock' | 'outofstock'

/** One product as the shop holds it (GET /products, a few fields). */
export type ShopItem = {
  id: number
  name: string
  /** publish, draft, pending, private, trash */
  status: string
  /** simple, variable, grouped, external */
  type: string
  manage_stock: boolean | null
  /** instock, outofstock, onbackorder */
  stock_status: string
}

/** A Prody product that is on the shop. */
export type LinkedProduct = {
  id: string
  name: string
  wp_product_id: number
  /** Free units in the Office (office_free_stock().free); 0 when the Office holds none. */
  free: number
}

export type SkipReason =
  /** The shop has no product with that id (deleted). */
  | 'missing'
  /** In the WordPress trash: invisible in the shop. */
  | 'trash'
  /** Someone set the shop to count units itself; stock_status would be ignored. */
  | 'counts_units'
  /** Variable product: the shop derives its status from the variations. */
  | 'not_simple'

export type PlanRow = {
  product_id: string
  name: string
  wp_product_id: number
  shop_name: string | null
  free: number
  /** What the shop says now; null when it has no such product. */
  current: string | null
  /** What it should say; null for a skipped row. */
  target: ShopStockStatus | null
  action: 'change' | 'same' | 'skip'
  skip_reason?: SkipReason
}

export type ShopStockPlan = {
  reserve: number
  rows: PlanRow[]
  /** Exactly what goes to POST /products/batch. */
  changes: { id: number; stock_status: ShopStockStatus }[]
  /** Shop products no Prody product points to (trash left out). */
  unlinked: { id: number; name: string; stock_status: string; status: string }[]
  counts: { linked: number; to_instock: number; to_outofstock: number; same: number; skipped: number; unlinked: number }
}

export const RESERVE_MIN = 0
export const RESERVE_MAX = 50
export const DEFAULT_RESERVE = 1

export function clampReserve(n: unknown): number {
  const v = Math.floor(Number(n))
  if (!Number.isFinite(v)) return DEFAULT_RESERVE
  return Math.min(RESERVE_MAX, Math.max(RESERVE_MIN, v))
}

/** „Наличен“ only when the Office keeps its reserve and still has one to send. */
export function targetStatus(free: number, reserve: number): ShopStockStatus {
  return free - reserve > 0 ? 'instock' : 'outofstock'
}

export function planShopStock(linked: LinkedProduct[], shop: ShopItem[], reserveIn: number): ShopStockPlan {
  const reserve = clampReserve(reserveIn)
  const byId = new Map(shop.map(s => [s.id, s]))
  const linkedIds = new Set(linked.map(l => l.wp_product_id))

  const rows: PlanRow[] = linked.map(p => {
    const s = byId.get(p.wp_product_id)
    const base = {
      product_id: p.id,
      name: p.name,
      wp_product_id: p.wp_product_id,
      shop_name: s?.name ?? null,
      free: Math.max(0, Math.floor(p.free || 0)),
      current: s?.stock_status ?? null,
    }
    const skip = (skip_reason: SkipReason): PlanRow => ({ ...base, target: null, action: 'skip', skip_reason })
    if (!s) return skip('missing')
    if (s.status === 'trash') return skip('trash')
    if (s.manage_stock === true) return skip('counts_units')
    if (s.type !== 'simple') return skip('not_simple')
    const target = targetStatus(base.free, reserve)
    return { ...base, target, action: s.stock_status === target ? 'same' : 'change' }
  })

  // Changes first (what the person must look at), then the rest; by name inside.
  const order = { change: 0, skip: 1, same: 2 } as const
  rows.sort((a, b) => order[a.action] - order[b.action] || a.name.localeCompare(b.name, 'bg'))

  const changes = rows
    .filter(r => r.action === 'change')
    .map(r => ({ id: r.wp_product_id, stock_status: r.target! }))

  const unlinked = shop
    .filter(s => !linkedIds.has(s.id) && s.status !== 'trash')
    .map(s => ({ id: s.id, name: s.name, stock_status: s.stock_status, status: s.status }))
    .sort((a, b) => a.name.localeCompare(b.name, 'bg'))

  return {
    reserve,
    rows,
    changes,
    unlinked,
    counts: {
      linked: rows.length,
      to_instock: changes.filter(c => c.stock_status === 'instock').length,
      to_outofstock: changes.filter(c => c.stock_status === 'outofstock').length,
      same: rows.filter(r => r.action === 'same').length,
      skipped: rows.filter(r => r.action === 'skip').length,
      unlinked: unlinked.length,
    },
  }
}

export const STATUS_LABEL: Record<string, string> = {
  instock: 'Наличен',
  outofstock: 'Изчерпан',
  onbackorder: 'По поръчка',
}

export const SKIP_LABEL: Record<SkipReason, string> = {
  missing: 'Няма го в сайта (изтрит)',
  trash: 'В кошчето на сайта',
  counts_units: 'Сайтът сам брои бройките му — не се пипа',
  not_simple: 'Продукт с варианти — не се пипа',
}

/** One line for the activity log and the „последно“ line on the screen. */
export function summaryText(r: { to_instock: number; to_outofstock: number; failed: number }): string {
  if (r.to_instock + r.to_outofstock + r.failed === 0) return 'Без промени'
  const parts: string[] = []
  if (r.to_outofstock) parts.push(`${r.to_outofstock} → Изчерпан`)
  if (r.to_instock) parts.push(`${r.to_instock} → Наличен`)
  if (r.failed) parts.push(`${r.failed} не минаха`)
  return parts.join(', ')
}
