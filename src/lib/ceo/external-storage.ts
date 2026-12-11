/**
 * „Развитие“ (CEO): what we keep in a външен склад (Телекомплект) — Владимир,
 * 2026-12-11: „в дашборда на ceo трябва да има какво има в склада на
 * телекомплект“. Stock now at purchase price, what came in and went out in the
 * period, and what was written out to big clients (Изписване към клиент).
 */

export interface ExtBatch { store_id: string; product_id: string; quantity_remaining: number; unit_cost: number | string | null }
export interface ExtMovement { store_id: string; type: string; quantity: number }
export interface ExtDispatch {
  store_id: string
  client_name: string
  units: number
  cancelled_at: string | null
  lines: { qty: number; unit_price: number | string | null }[]
}

export interface ExternalStorageCard {
  id: string
  name: string
  units: number
  /** At purchase price (stock_batches.unit_cost); units without a price add 0. */
  value: number
  /** Units whose batch has no purchase price. */
  unitsWithoutCost: number
  products: number
  top: { productId: string; units: number; value: number }[]
  period: { in: number; out: number }
  dispatched: { count: number; units: number; value: number; clients: { name: string; units: number }[] }
}

const num = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}
const round2 = (v: number) => Math.round(v * 100) / 100

export function buildExternalStorage(input: {
  stores: { id: string; name: string }[]
  batches: ExtBatch[]
  movements: ExtMovement[]
  dispatches: ExtDispatch[]
  topN?: number
}): ExternalStorageCard[] {
  const topN = input.topN ?? 5
  return input.stores.map(s => {
    const perProduct = new Map<string, { units: number; value: number }>()
    let unitsWithoutCost = 0
    for (const b of input.batches) {
      if (b.store_id !== s.id || b.quantity_remaining <= 0) continue
      const p = perProduct.get(b.product_id) ?? { units: 0, value: 0 }
      p.units += b.quantity_remaining
      p.value += b.quantity_remaining * num(b.unit_cost)
      if (b.unit_cost == null) unitsWithoutCost += b.quantity_remaining
      perProduct.set(b.product_id, p)
    }
    const all = [...perProduct.entries()].map(([productId, p]) => ({ productId, units: p.units, value: round2(p.value) }))
    const units = all.reduce((a, p) => a + p.units, 0)
    const value = round2(all.reduce((a, p) => a + p.value, 0))

    let inQty = 0
    let outQty = 0
    for (const m of input.movements) {
      if (m.store_id !== s.id) continue
      if (m.quantity > 0) inQty += m.quantity
      else outQty -= m.quantity
    }

    const live = input.dispatches.filter(d => d.store_id === s.id && !d.cancelled_at)
    const byClient = new Map<string, number>()
    for (const d of live) byClient.set(d.client_name, (byClient.get(d.client_name) ?? 0) + d.units)

    return {
      id: s.id,
      name: s.name,
      units,
      value,
      unitsWithoutCost,
      products: all.length,
      top: all.sort((a, b) => b.units - a.units || b.value - a.value).slice(0, topN),
      period: { in: inQty, out: outQty },
      dispatched: {
        count: live.length,
        units: live.reduce((a, d) => a + d.units, 0),
        value: round2(live.reduce((a, d) => a + d.lines.reduce((x, l) => x + (l.unit_price == null ? 0 : num(l.unit_price) * l.qty), 0), 0)),
        clients: [...byClient.entries()].map(([name, u]) => ({ name, units: u })).sort((a, b) => b.units - a.units || a.name.localeCompare(b.name, 'bg')),
      },
    }
  })
}
