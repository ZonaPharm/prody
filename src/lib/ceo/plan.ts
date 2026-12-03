/**
 * Plan per store against what was sold (Владимир, 2026-12-02). The CEO sets a
 * turnover target per store and month; for any period the plan is the part of
 * each month's target that falls in it, by days. Pure logic.
 */
import { addDays, dayCount, type Range } from './period'

export type Target = { store_id: string; month: string; revenue: number | string }

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}
export const monthOf = (day: string) => `${day.slice(0, 7)}-01`

/** The months a period touches, with how many of their days fall in it. */
export function monthsIn(r: Range): { month: string; days: number; daysInMonth: number }[] {
  const out: { month: string; days: number; daysInMonth: number }[] = []
  let day = r.from
  while (day <= r.to) {
    const month = monthOf(day)
    const end = monthEnd(month)
    const last = end < r.to ? end : r.to
    out.push({ month, days: dayCount({ from: day, to: last }), daysInMonth: Number(end.slice(8, 10)) })
    day = addDays(last, 1)
  }
  return out
}

export type StorePlan = {
  /** The plan for the period, or null when a month in it has no plan. */
  plan: number | null
  actual: number
  /** Percent of the plan done. */
  done: number | null
  /** For a period ending today inside a month: where the month lands at this pace. */
  forecast: number | null
  monthPlan: number | null
  forecastPct: number | null
}

const r2 = (n: number) => Math.round(n * 100) / 100
const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * @param actual turnover in the period per store
 * @param monthToDate turnover of the current month up to today per store (for the forecast)
 */
export function buildPlan(
  targets: Target[], range: Range, actual: Record<string, number>, storeIds: string[], today: string,
  monthToDate: Record<string, number> = {},
): { stores: Record<string, StorePlan>; total: StorePlan } {
  const months = monthsIn(range)
  const byKey = new Map(targets.map(t => [`${t.store_id}|${t.month.slice(0, 10)}`, Number(t.revenue)]))
  const curMonth = monthOf(today)
  const forecastable = range.to === today
  const elapsed = Number(today.slice(8, 10))
  const daysInCur = Number(monthEnd(curMonth).slice(8, 10))

  const one = (id: string): StorePlan => {
    let plan: number | null = 0
    for (const m of months) {
      const t = byKey.get(`${id}|${m.month}`)
      if (t === undefined) { plan = null; break }
      plan += (t * m.days) / m.daysInMonth
    }
    const monthPlan = byKey.get(`${id}|${curMonth}`) ?? null
    const a = actual[id] || 0
    const forecast = forecastable && monthPlan != null ? r2(((monthToDate[id] || 0) / elapsed) * daysInCur) : null
    return {
      plan: plan == null ? null : r2(plan),
      actual: r2(a),
      done: plan ? r1((a / plan) * 100) : null,
      forecast,
      monthPlan,
      forecastPct: forecast != null && monthPlan ? r1((forecast / monthPlan) * 100) : null,
    }
  }

  const stores = Object.fromEntries(storeIds.map(id => [id, one(id)]))
  const planned = storeIds.filter(id => stores[id].plan != null)
  const sum = (f: (p: StorePlan) => number | null) => planned.reduce((s, id) => s + (f(stores[id]) || 0), 0)
  const totalPlan = planned.length ? sum(p => p.plan) : null
  const totalActual = sum(p => p.actual)
  const withMonth = storeIds.filter(id => stores[id].monthPlan != null)
  const totalMonthPlan = withMonth.length ? withMonth.reduce((s, id) => s + (stores[id].monthPlan || 0), 0) : null
  const totalForecast = forecastable && withMonth.length ? r2(withMonth.reduce((s, id) => s + (stores[id].forecast || 0), 0)) : null
  return {
    stores,
    total: {
      plan: totalPlan == null ? null : r2(totalPlan),
      actual: r2(totalActual),
      done: totalPlan ? r1((totalActual / totalPlan) * 100) : null,
      forecast: totalForecast,
      monthPlan: totalMonthPlan,
      forecastPct: totalForecast != null && totalMonthPlan ? r1((totalForecast / totalMonthPlan) * 100) : null,
    },
  }
}

/** A target from the form: a number over 0, null for „без план“, undefined when wrong. */
export function parseTarget(v: unknown): number | null | undefined {
  if (v === null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0 || n >= 1e8) return undefined
  return Math.round(n * 100) / 100
}

export function isMonth(v: unknown): v is string {
  return typeof v === 'string' && /^20\d{2}-(0[1-9]|1[0-2])-01$/.test(v)
}
