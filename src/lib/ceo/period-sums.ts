/**
 * Sums for one period on „Развитие“: per store and per employee, with the
 * period before for comparison. Pure; the rows come from the day sums
 * sales_turnover_by_day (units) and sales_profit_by_day (cost).
 */

export type SumRow = {
  sale_date: string
  store_id: string
  sold_by: string | null
  revenue: number | string
  units?: number | string | null
  revenue_with_cost?: number | string | null
  cost?: number | string | null
}

export type Sum = {
  revenue: number
  units: number
  /** Days with at least one sale (per seller: days they sold). */
  days: number
  /** Null where no purchase cost is known. */
  profit: number | null
  marginPct: number | null
  /** Share of the revenue whose cost is known, percent. */
  coverage: number | null
  prevRevenue: number
  /** Change against the period before, percent; null when that was 0. */
  changePct: number | null
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const r2 = (n: number) => Math.round(n * 100) / 100
const r1 = (n: number) => Math.round(n * 10) / 10

/** Joins the units and the cost rows of the same day, store and seller. */
export function mergeRows(units: SumRow[], costs: SumRow[]): SumRow[] {
  const key = (r: SumRow) => `${r.sale_date}|${r.store_id}|${r.sold_by ?? '-'}`
  const map = new Map<string, SumRow>()
  for (const r of units) map.set(key(r), { ...r, revenue_with_cost: 0, cost: 0 })
  for (const r of costs) {
    const k = key(r)
    const m = map.get(k)
    if (m) { m.revenue_with_cost = r.revenue_with_cost; m.cost = r.cost }
    else map.set(k, { ...r, units: 0 })
  }
  return [...map.values()]
}

export function sumPeriod(cur: SumRow[], prev: SumRow[], by: 'store_id' | 'sold_by'): { total: Sum; rows: Record<string, Sum> } {
  type Acc = { revenue: number; units: number; days: Set<string>; rwc: number; cost: number; prev: number }
  const newAcc = (): Acc => ({ revenue: 0, units: 0, days: new Set(), rwc: 0, cost: 0, prev: 0 })
  const total = newAcc()
  const map = new Map<string, Acc>()
  const get = (id: string) => { let a = map.get(id); if (!a) { a = newAcc(); map.set(id, a) } return a }

  for (const r of cur) {
    const id = r[by]
    for (const a of [total, id ? get(id) : null]) {
      if (!a) continue
      a.revenue += num(r.revenue)
      a.units += num(r.units)
      a.rwc += num(r.revenue_with_cost)
      a.cost += num(r.cost)
      if (num(r.revenue) !== 0) a.days.add(r.sale_date)
    }
  }
  for (const r of prev) {
    const id = r[by]
    total.prev += num(r.revenue)
    if (id) get(id).prev += num(r.revenue)
  }

  const out = (a: Acc): Sum => ({
    revenue: r2(a.revenue),
    units: Math.round(a.units),
    days: a.days.size,
    profit: a.rwc > 0 ? r2(a.rwc - a.cost) : null,
    marginPct: a.rwc > 0 ? r1(((a.rwc - a.cost) / a.rwc) * 100) : null,
    coverage: a.revenue > 0 ? r1((a.rwc / a.revenue) * 100) : null,
    prevRevenue: r2(a.prev),
    changePct: a.prev > 0 ? r1(((a.revenue - a.prev) / a.prev) * 100) : null,
  })
  return { total: out(total), rows: Object.fromEntries([...map].map(([id, a]) => [id, out(a)])) }
}
