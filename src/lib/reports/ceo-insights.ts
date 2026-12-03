/**
 * „Развитие“ (само за CEO): кой какво продава повече от колегите си, какво се
 * продава къде и какво застоява. Чиста логика, без база.
 */

export type ProductSaleRow = {
  store_id: string
  sold_by: string | null
  product_id: string
  units: number | string
  revenue: number | string
}

export type StaleRow = {
  store_id: string
  product_id: string
  units: number | string
  value: number | string
  last_sale: string | null
  since: string
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n: number) => Math.round(n * 100) / 100

export type TopProduct = { product_id: string; units: number; revenue: number }

/** The best sellers of each store by turnover. */
export function topProductsByStore(rows: ProductSaleRow[], limit = 5): Record<string, TopProduct[]> {
  const by = new Map<string, Map<string, TopProduct>>()
  for (const r of rows) {
    const store = by.get(r.store_id) || new Map<string, TopProduct>()
    const p = store.get(r.product_id) || { product_id: r.product_id, units: 0, revenue: 0 }
    p.units += num(r.units)
    p.revenue += num(r.revenue)
    store.set(r.product_id, p)
    by.set(r.store_id, store)
  }
  return Object.fromEntries([...by].map(([store, m]) => [
    store,
    [...m.values()]
      .map(p => ({ ...p, revenue: round2(p.revenue) }))
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, limit),
  ]))
}

export type Strength = {
  product_id: string
  store_id: string
  /** Units this seller sold. */
  units: number
  /** Units the seller would have sold at the store's usual mix for their volume. */
  expected: number
  /** How many times more than the colleagues, in the seller's share. */
  times: number
}

/**
 * What a seller sells more of than the colleagues in the same store: their
 * share of a product's units against their share of all units in that store.
 * Only where colleagues sell too, the product sold at least `minUnits` by the
 * seller, and at least 1.5 times the usual. Best `limit` per seller by the
 * units above what was expected.
 */
export function sellerStrengths(rows: ProductSaleRow[], opts: { minUnits?: number; limit?: number } = {}): Record<string, Strength[]> {
  const minUnits = opts.minUnits ?? 3
  const limit = opts.limit ?? 3
  const storeUnits = new Map<string, number>()
  const sellerUnits = new Map<string, number>() // store|seller
  const productUnits = new Map<string, number>() // store|product
  const sellersIn = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.sold_by) continue
    const u = num(r.units)
    storeUnits.set(r.store_id, (storeUnits.get(r.store_id) || 0) + u)
    sellerUnits.set(`${r.store_id}|${r.sold_by}`, (sellerUnits.get(`${r.store_id}|${r.sold_by}`) || 0) + u)
    productUnits.set(`${r.store_id}|${r.product_id}`, (productUnits.get(`${r.store_id}|${r.product_id}`) || 0) + u)
    const set = sellersIn.get(r.store_id) || new Set<string>()
    set.add(r.sold_by)
    sellersIn.set(r.store_id, set)
  }

  const out = new Map<string, Strength[]>()
  for (const r of rows) {
    if (!r.sold_by) continue
    if ((sellersIn.get(r.store_id)?.size || 0) < 2) continue
    const units = num(r.units)
    if (units < minUnits) continue
    const total = storeUnits.get(r.store_id) || 0
    const seller = sellerUnits.get(`${r.store_id}|${r.sold_by}`) || 0
    const product = productUnits.get(`${r.store_id}|${r.product_id}`) || 0
    // Nobody else sold it: nothing to compare with.
    if (product <= units) continue
    const expected = (seller * product) / total
    if (expected <= 0) continue
    const times = units / expected
    if (times < 1.5) continue
    const list = out.get(r.sold_by) || []
    list.push({ product_id: r.product_id, store_id: r.store_id, units, expected: Math.round(expected * 10) / 10, times: Math.round(times * 10) / 10 })
    out.set(r.sold_by, list)
  }
  return Object.fromEntries([...out].map(([seller, list]) => [
    seller,
    list.sort((a, b) => (b.units - b.expected) - (a.units - a.expected)).slice(0, limit),
  ]))
}

export type StaleSummary = {
  count: number
  units: number
  value: number
  top: { product_id: string; units: number; value: number; last_sale: string | null; since: string }[]
}

/** Stagnant stock per store: how much in money and the biggest items. */
export function staleByStore(rows: StaleRow[], limit = 5): Record<string, StaleSummary> {
  const by = new Map<string, StaleRow[]>()
  for (const r of rows) by.set(r.store_id, [...(by.get(r.store_id) || []), r])
  return Object.fromEntries([...by].map(([store, list]) => {
    const sorted = [...list].sort((a, b) => num(b.value) - num(a.value) || num(b.units) - num(a.units))
    return [store, {
      count: list.length,
      units: list.reduce((n, r) => n + num(r.units), 0),
      value: round2(list.reduce((n, r) => n + num(r.value), 0)),
      top: sorted.slice(0, limit).map(r => ({
        product_id: r.product_id, units: num(r.units), value: round2(num(r.value)), last_sale: r.last_sale, since: r.since,
      })),
    }]
  }))
}
