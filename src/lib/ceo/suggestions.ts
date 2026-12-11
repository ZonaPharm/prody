import { lowReason, minOf, shareOffice, targetQty, type LowReason } from '@/lib/deliveries/low-stock'

/**
 * „Предложения“ for the CEO (Владимир, 2026-12-11): Prody only proposes, the
 * CEO approves or rejects. Nothing is ordered or moved by itself.
 *
 *  1. Order from a supplier: products whose stock in the whole chain (stores +
 *     Офис) and what is already ordered run out within ORDER_TRIGGER_DAYS at the
 *     pace of the last 30 days. One proposal per supplier, with the split per
 *     store. Approved = a DRAFT order (ПР) that admins check and send, or mark
 *     „Поръчах я сам“ (Temu and the like are not ordered by e-mail).
 *  2. Move between stores: a product that stands in store A (hardly sold there)
 *     while store B runs out of it and Офис has none free. One proposal per
 *     route A → B. Офис and stores that sell nothing (Телекомплект, the courier
 *     store) are never A or B.
 *
 * A rejected line is not proposed again for REJECT_DAYS. Pure functions; the
 * data comes from suggestions-data.ts.
 */

export const SALES_DAYS = 30
export const ORDER_TRIGGER_DAYS = 21
export const ORDER_COVER_DAYS = 45
/** Fewer units sold in the chain in 30 days is noise, not a pace. */
export const ORDER_MIN_SOLD = 2
export const STALE_DAYS = 60
/** Store A has more than this many days of its own sales: the rest can go. */
export const STALE_COVER_DAYS = 90
/** Store A always keeps at least this many. */
export const KEEP_MIN = 2
/** Store B must really sell it: at least this many in 30 days, or a move is not worth a trip. */
export const MOVE_MIN_SOLD = 2
export const REJECT_DAYS = 14

export type SStore = {
  id: string
  name: string
  is_warehouse: boolean
  /** Sells to customers: active, not the courier store, not an outside storage, sold something lately. */
  selling: boolean
}
export type SProduct = {
  id: string
  name: string
  sku: string | null
  min_quantity: number | null
  supplier_id: string | null
  /** Units in a pack the last time it came; the order is rounded up to it. */
  pack: number
}
export type SSupplier = { id: string; name: string }
export type Qty = { store_id: string; product_id: string; qty: number }

export type SuggestInput = {
  stores: SStore[]
  products: SProduct[]
  suppliers: SSupplier[]
  stock: Qty[]
  /** Units sold per store in the last SALES_DAYS days. */
  sold30: Qty[]
  /** Units sold per store in the last STALE_DAYS days. */
  sold60: Qty[]
  /** On a shipment from Офис that has not left yet. */
  onTrip: Qty[]
  /** Open store requests („Заявки“). */
  requested: Qty[]
  /** Free in Офис per product (office_free_stock). */
  officeFree: Record<string, number>
  /** Units in open supplier orders (draft or sent) per product. */
  ordered: Record<string, number>
  /** Line keys rejected within REJECT_DAYS (orderLineKey / moveLineKey). */
  rejected: Set<string>
}

export type OrderLine = {
  product_id: string
  name: string
  sku: string | null
  /** Sold in the whole chain in 30 days. */
  sold: number
  /** In the stores and Офис now. */
  have: number
  /** Already in an open order. */
  ordered: number
  /** Days until the chain runs out, counting what is ordered. */
  days_left: number
  qty: number
  /** store_id → units for that store; the rest stays in Офис. */
  plan: Record<string, number>
}

export type OrderSuggestion = {
  key: string
  supplier_id: string
  supplier_name: string
  lines: OrderLine[]
  units: number
  /** Fewest days left among the lines. */
  days_left: number
}

export type MoveLine = {
  product_id: string
  name: string
  sku: string | null
  qty: number
  /** Store A: what it has and sold in STALE_DAYS days. */
  from_qty: number
  from_sold: number
  /** Store B: what it has, sold in SALES_DAYS days, days left, why it is low. */
  to_qty: number
  to_sold: number
  to_days_left: number | null
  reason: LowReason
}

export type MoveSuggestion = {
  key: string
  from_store_id: string
  from_name: string
  to_store_id: string
  to_name: string
  lines: MoveLine[]
  units: number
}

export type Suggestions = {
  orders: OrderSuggestion[]
  moves: MoveSuggestion[]
  /** Products that should be ordered but have no known supplier. */
  noSupplier: { product_id: string; name: string; days_left: number; qty: number }[]
}

export const orderLineKey = (productId: string) => `order:${productId}`
export const moveLineKey = (productId: string, from: string, to: string) => `move:${productId}:${from}:${to}`

const k = (store: string, product: string) => `${store}|${product}`

function sumBy(rows: Qty[], keep?: (storeId: string) => boolean): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    if (keep && !keep(r.store_id)) continue
    const key = k(r.store_id, r.product_id)
    m.set(key, (m.get(key) ?? 0) + (Number(r.qty) || 0))
  }
  return m
}

function perProduct(rows: Qty[], keep: (storeId: string) => boolean): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    if (!keep(r.store_id)) continue
    m.set(r.product_id, (m.get(r.product_id) ?? 0) + (Number(r.qty) || 0))
  }
  return m
}

export function roundToPack(qty: number, pack: number): number {
  const p = Number.isFinite(pack) && pack > 1 ? Math.floor(pack) : 1
  return Math.ceil(qty / p) * p
}

/** Days until `have` runs out at `sold` units per SALES_DAYS days; null when nothing sold. */
export function daysOf(have: number, sold: number, days = SALES_DAYS): number | null {
  if (sold <= 0) return null
  return Math.floor((Math.max(0, have) * days) / sold)
}

type StoreNeed = { store_id: string; qty: number; min: number; on_trip: number; requested: number; need: number; days: number | null; reason: LowReason }

/**
 * What each selling store lacks of a product, after what Офис can send it now:
 * the most urgent store first (the same rule as „Ниски наличности“).
 */
function storeNeeds(
  p: SProduct, shops: SStore[], stock: Map<string, number>, sold30: Map<string, number>,
  onTrip: Map<string, number>, requested: Map<string, number>, officeFree: number,
): StoreNeed[] {
  const min = minOf(p)
  const rows: StoreNeed[] = []
  for (const s of shops) {
    const sold = sold30.get(k(s.id, p.id)) ?? 0
    const qty = stock.get(k(s.id, p.id)) ?? 0
    const reason = lowReason(qty, min, sold, 'selling')
    if (!reason) continue
    const on_trip = onTrip.get(k(s.id, p.id)) ?? 0
    const req = requested.get(k(s.id, p.id)) ?? 0
    const need = Math.max(0, targetQty(min, sold) - qty - on_trip - req)
    if (need <= 0) continue
    rows.push({ store_id: s.id, qty, min, on_trip, requested: req, need, days: daysOf(qty, sold), reason })
  }
  rows.sort((a, b) => (a.qty <= 0 ? 0 : 1) - (b.qty <= 0 ? 0 : 1) || (a.days ?? Infinity) - (b.days ?? Infinity))
  const fromOffice = shareOffice(rows, officeFree)
  return rows.map((r, i) => ({ ...r, need: r.need - fromOffice[i] })).filter(r => r.need > 0)
}

export function suggest(input: SuggestInput): Suggestions {
  const shops = input.stores.filter(s => s.selling && !s.is_warehouse)
  const shopIds = new Set(shops.map(s => s.id))
  const office = new Set(input.stores.filter(s => s.is_warehouse).map(s => s.id))
  // The chain that sells and holds stock for selling: the stores and Офис.
  const chain = (id: string) => shopIds.has(id) || office.has(id)
  const names = new Map(input.stores.map(s => [s.id, s.name]))
  const suppliers = new Map(input.suppliers.map(s => [s.id, s.name]))

  const stock = sumBy(input.stock)
  const sold30 = sumBy(input.sold30)
  const sold60 = sumBy(input.sold60)
  const onTrip = sumBy(input.onTrip)
  const requested = sumBy(input.requested)
  const haveAll = perProduct(input.stock, chain)
  const soldAll = perProduct(input.sold30, chain)

  // 1. Orders.
  const bySupplier = new Map<string, OrderLine[]>()
  const noSupplier: Suggestions['noSupplier'] = []
  for (const p of input.products) {
    const sold = soldAll.get(p.id) ?? 0
    if (sold < ORDER_MIN_SOLD) continue
    if (input.rejected.has(orderLineKey(p.id))) continue
    const have = Math.max(0, haveAll.get(p.id) ?? 0)
    const ordered = Math.max(0, Math.floor(Number(input.ordered[p.id]) || 0))
    const days = daysOf(have + ordered, sold)!
    if (days >= ORDER_TRIGGER_DAYS) continue
    const want = Math.ceil((sold * ORDER_COVER_DAYS) / SALES_DAYS) - have - ordered
    if (want <= 0) continue
    const qty = roundToPack(want, p.pack)
    const supplierName = p.supplier_id ? suppliers.get(p.supplier_id) : undefined
    if (!p.supplier_id || !supplierName) {
      noSupplier.push({ product_id: p.id, name: p.name, days_left: days, qty })
      continue
    }
    // The split: what the stores lack after Офис has sent what it can; the rest stays in Офис.
    const plan: Record<string, number> = {}
    let left = qty
    for (const n of storeNeeds(p, shops, stock, sold30, onTrip, requested, input.officeFree[p.id] ?? 0)) {
      if (left <= 0) break
      const give = Math.min(left, n.need)
      plan[n.store_id] = give
      left -= give
    }
    const list = bySupplier.get(p.supplier_id) ?? []
    list.push({ product_id: p.id, name: p.name, sku: p.sku, sold, have, ordered, days_left: days, qty, plan })
    bySupplier.set(p.supplier_id, list)
  }
  const orders: OrderSuggestion[] = [...bySupplier].map(([supplier_id, lines]) => {
    lines.sort((a, b) => a.days_left - b.days_left || b.sold - a.sold || a.name.localeCompare(b.name, 'bg'))
    return {
      key: `order:${supplier_id}`,
      supplier_id,
      supplier_name: suppliers.get(supplier_id)!,
      lines,
      units: lines.reduce((s, l) => s + l.qty, 0),
      days_left: lines[0].days_left,
    }
  }).sort((a, b) => a.days_left - b.days_left || b.lines.length - a.lines.length)
  noSupplier.sort((a, b) => a.days_left - b.days_left || a.name.localeCompare(b.name, 'bg'))

  // 2. Moves between stores.
  const byRoute = new Map<string, MoveLine[]>()
  for (const p of input.products) {
    const needs = storeNeeds(p, shops, stock, sold30, onTrip, requested, input.officeFree[p.id] ?? 0)
      .filter(n => (sold30.get(k(n.store_id, p.id)) ?? 0) >= MOVE_MIN_SOLD)
    if (needs.length === 0) continue
    const min = minOf(p)
    // What each store can give without running low itself.
    const spare = new Map<string, number>()
    for (const a of shops) {
      const qty = stock.get(k(a.id, p.id)) ?? 0
      if (qty <= 0) continue
      const s60 = sold60.get(k(a.id, p.id)) ?? 0
      const s30 = sold30.get(k(a.id, p.id)) ?? 0
      const cover = daysOf(qty, s60, STALE_DAYS)
      if (cover !== null && cover < STALE_COVER_DAYS) continue
      const keep = Math.max(KEEP_MIN, s60, s30 > 0 ? min + 1 : 0)
      if (qty - keep > 0) spare.set(a.id, qty - keep)
    }
    if (spare.size === 0) continue
    for (const n of needs) {
      let need = n.need
      const donors = [...spare].filter(([id, q]) => id !== n.store_id && q > 0).sort((x, y) => y[1] - x[1])
      for (const [from, q] of donors) {
        if (need <= 0) break
        if (input.rejected.has(moveLineKey(p.id, from, n.store_id))) continue
        const move = Math.min(q, need)
        // One unit is worth a trip only to a store that has none.
        if (move < 2 && n.qty > 0) continue
        spare.set(from, q - move)
        need -= move
        const key = `${from}|${n.store_id}`
        const list = byRoute.get(key) ?? []
        list.push({
          product_id: p.id, name: p.name, sku: p.sku, qty: move,
          from_qty: stock.get(k(from, p.id)) ?? 0, from_sold: sold60.get(k(from, p.id)) ?? 0,
          to_qty: n.qty, to_sold: sold30.get(k(n.store_id, p.id)) ?? 0, to_days_left: n.days, reason: n.reason,
        })
        byRoute.set(key, list)
      }
    }
  }
  const moves: MoveSuggestion[] = [...byRoute].map(([key, lines]) => {
    const [from, to] = key.split('|')
    lines.sort((a, b) => (a.to_qty <= 0 ? 0 : 1) - (b.to_qty <= 0 ? 0 : 1) || b.qty - a.qty || a.name.localeCompare(b.name, 'bg'))
    return {
      key: `move:${from}:${to}`,
      from_store_id: from, from_name: names.get(from) ?? '—',
      to_store_id: to, to_name: names.get(to) ?? '—',
      lines,
      units: lines.reduce((s, l) => s + l.qty, 0),
    }
  }).sort((a, b) => b.units - a.units || a.from_name.localeCompare(b.from_name, 'bg'))

  return { orders, moves, noSupplier }
}

/**
 * Which supplier a product comes from: the newest delivery or order line,
 * otherwise its old free-text „Източник“ (resolved by the caller).
 */
export function supplierOfProducts(
  lines: { product_id: string; supplier_id: string | null; pack_size?: number | null; at: string }[],
): Map<string, { supplier_id: string; pack: number; at: string }> {
  const out = new Map<string, { supplier_id: string; pack: number; at: string }>()
  // The pack comes from the newest line that has one (order lines have none).
  const packs = new Map<string, { pack: number; at: string }>()
  for (const l of lines) {
    if (l.pack_size && l.pack_size > 0) {
      const p = packs.get(l.product_id)
      if (!p || p.at < l.at) packs.set(l.product_id, { pack: l.pack_size, at: l.at })
    }
    if (!l.supplier_id) continue
    const cur = out.get(l.product_id)
    if (cur && cur.at >= l.at) continue
    out.set(l.product_id, { supplier_id: l.supplier_id, pack: 1, at: l.at })
  }
  for (const [pid, v] of out) v.pack = packs.get(pid)?.pack ?? 1
  return out
}

/** „3 продукта, 14 бр.“ */
export function linesText(lines: number, units: number): string {
  return `${lines} ${lines === 1 ? 'продукт' : 'продукта'}, ${units} бр.`
}

/** The plan as save_supplier_order takes it. */
export function planRows(plan: Record<string, number>): { store_id: string; planned_qty: number }[] {
  return Object.entries(plan).filter(([, n]) => n > 0).map(([store_id, planned_qty]) => ({ store_id, planned_qty }))
}
