/**
 * Оборот по обекти във времето: по дни, седмици и месеци (Табло, и „Развитие“
 * за CEO). Чиста логика, без база: получава сумите по ден и обект и ги нарежда
 * по периоди.
 *
 * - Седмицата е от понеделник до неделя, месецът е календарен.
 * - Последният период е текущият и още не е свършил („досега“). Затова
 *   сравнението „спрямо предишния“ е между последните два завършени периода,
 *   а текущият се сравнява със същата част от предишния (до същия ден).
 * - При дните последният завършен ден (вчера) се сравнява със същия ден
 *   миналата седмица: понеделник с понеделник, не с неделя.
 */

export type Grain = 'day' | 'week' | 'month'

export const GRAINS: Grain[] = ['day', 'week', 'month']
export const GRAIN_LABEL: Record<Grain, string> = { day: 'Дни', week: 'Седмици', month: 'Месеци' }
/** How many periods each view shows, the current one included. */
export const GRAIN_COUNT: Record<Grain, number> = { day: 14, week: 12, month: 12 }

export function isGrain(v: unknown): v is Grain {
  return v === 'day' || v === 'week' || v === 'month'
}

export type Period = {
  key: string
  /** First and last day, YYYY-MM-DD. For the current period `to` is today. */
  from: string
  to: string
  /** Short label for the chart axis. */
  short: string
  /** Full label for the tooltip and the table. */
  label: string
  /** The current period, not over yet. */
  partial: boolean
}

/** One row per day and store, as the database sums it. */
export type DayRow = {
  sale_date: string
  store_id: string
  /** Who sold (CEO view per seller). */
  sold_by?: string | null
  revenue: number | string
  /** CEO only: revenue of the lines whose purchase cost is known, and that cost. */
  revenue_with_cost?: number | string | null
  cost?: number | string | null
}

const MONTHS_SHORT = ['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек']
const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември']
const WEEKDAYS = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

// Dates are plain calendar days: work in UTC so no time zone moves a day.
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const toIso = (d: Date) => d.toISOString().slice(0, 10)

export function addDays(iso: string, days: number): string {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return toIso(d)
}

/** Monday of the week the day is in. */
export function weekStart(iso: string): string {
  const d = toDate(iso)
  const back = (d.getUTCDay() + 6) % 7
  return addDays(iso, -back)
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

function addMonths(iso: string, months: number): string {
  const d = toDate(monthStart(iso))
  d.setUTCMonth(d.getUTCMonth() + months)
  return toIso(d)
}

function monthEnd(iso: string): string {
  return addDays(addMonths(iso, 1), -1)
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`

/** The key of the period a day falls in. */
export function periodKey(grain: Grain, iso: string): string {
  if (grain === 'day') return iso
  if (grain === 'week') return weekStart(iso)
  return monthStart(iso)
}

/**
 * The periods to show, oldest first, ending with the one today is in.
 */
export function periodsFor(grain: Grain, today: string, count = GRAIN_COUNT[grain]): Period[] {
  const out: Period[] = []
  for (let i = count - 1; i >= 0; i--) {
    if (grain === 'day') {
      const day = addDays(today, -i)
      const wd = WEEKDAYS[toDate(day).getUTCDay()]
      out.push({ key: day, from: day, to: day, short: `${wd} ${dm(day)}`, label: `${wd}, ${dm(day)}`, partial: i === 0 })
    } else if (grain === 'week') {
      const from = addDays(weekStart(today), -7 * i)
      const end = addDays(from, 6)
      out.push({
        key: from, from, to: i === 0 ? today : end,
        short: dm(from), label: `${dm(from)} – ${dm(end)}`, partial: i === 0,
      })
    } else {
      const from = addMonths(today, -i)
      const m = Number(from.slice(5, 7)) - 1
      const y = from.slice(0, 4)
      out.push({
        key: from, from, to: i === 0 ? today : monthEnd(from),
        short: m === 0 || i === count - 1 ? `${MONTHS_SHORT[m]} ${y.slice(2)}` : MONTHS_SHORT[m],
        label: `${MONTHS[m]} ${y}`, partial: i === 0,
      })
    }
  }
  return out
}

/** First day whose sales the view needs. */
export function rangeStart(grain: Grain, today: string): string {
  return periodsFor(grain, today)[0].from
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n: number) => Math.round(n * 100) / 100

export type Change = {
  /** What is compared, for the hint under the number. */
  current: number
  previous: number
  /** Percent, null when the earlier figure is 0 (nothing to compare with). */
  pct: number | null
  currentLabel: string
  previousLabel: string
}

function change(current: number, previous: number, currentLabel: string, previousLabel: string): Change {
  return {
    current: round2(current),
    previous: round2(previous),
    pct: previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null,
    currentLabel,
    previousLabel,
  }
}

export type Series = {
  /** Turnover per period, same order as the periods. */
  values: number[]
  /** Last complete period against the one before it (days: yesterday against the same weekday a week earlier). */
  lastChange: Change
  /** The current period so far against the same part of the previous one. */
  soFar: Change
  /** CEO only: profit and margin per period (null where no cost is known). */
  profit?: (number | null)[]
  marginPct?: (number | null)[]
  /** CEO only: share of the turnover whose purchase cost is known, per period, percent. */
  costCoverage?: (number | null)[]
}

export type TurnoverView = {
  grain: Grain
  today: string
  periods: Period[]
  total: Series
  byStore: Record<string, Series>
  /** CEO only: per seller (users.id). */
  bySeller?: Record<string, Series>
}

function sameOffset(grain: Grain, prevFrom: string, curFrom: string, today: string): string {
  // The same point in the previous period as today is in the current one.
  if (grain === 'month') {
    const day = Number(today.slice(8, 10))
    const end = monthEnd(prevFrom)
    const want = `${prevFrom.slice(0, 8)}${String(day).padStart(2, '0')}`
    return want > end ? end : want
  }
  const offset = Math.round((toDate(today).getTime() - toDate(curFrom).getTime()) / 86400000)
  return addDays(prevFrom, offset)
}

/**
 * Sums the day rows into the periods: the whole chain and each store.
 * `storeIds` fixes which stores get a series (stores without sales get zeros).
 * With `withProfit` each series also carries profit, margin and cost coverage.
 */
export function buildTurnover(
  rows: DayRow[],
  grain: Grain,
  today: string,
  storeIds: string[],
  withProfit = false,
  withSellers = false,
): TurnoverView {
  const periods = periodsFor(grain, today)
  const index = new Map(periods.map((p, i) => [p.key, i]))
  const n = periods.length

  type Acc = { rev: number[]; rwc: number[]; cost: number[]; byDay: Map<string, number> }
  const newAcc = (): Acc => ({ rev: Array(n).fill(0), rwc: Array(n).fill(0), cost: Array(n).fill(0), byDay: new Map() })
  const total = newAcc()
  const stores = new Map(storeIds.map(id => [id, newAcc()]))
  const sellers = new Map<string, Acc>()
  const sellerAcc = (id: string | null | undefined) => {
    if (!withSellers || !id) return undefined
    let a = sellers.get(id)
    if (!a) { a = newAcc(); sellers.set(id, a) }
    return a
  }

  for (const r of rows) {
    if (r.sale_date > today) continue
    const i = index.get(periodKey(grain, r.sale_date))
    if (i === undefined) continue
    const rev = num(r.revenue)
    const rwc = num(r.revenue_with_cost)
    const cost = num(r.cost)
    for (const acc of [total, stores.get(r.store_id), sellerAcc(r.sold_by)]) {
      if (!acc) continue
      acc.rev[i] += rev
      acc.rwc[i] += rwc
      acc.cost[i] += cost
      acc.byDay.set(r.sale_date, (acc.byDay.get(r.sale_date) || 0) + rev)
    }
  }

  const cur = periods[n - 1]
  const prev = periods[n - 2]
  const prevSameDay = sameOffset(grain, prev.from, cur.from, today)

  const series = (acc: Acc): Series => {
    const values = acc.rev.map(round2)
    const sumDays = (from: string, to: string) => {
      let s = 0
      for (const [d, v] of acc.byDay) if (d >= from && d <= to) s += v
      return s
    }

    let lastChange: Change
    if (grain === 'day') {
      // Yesterday against the same weekday a week before.
      const y = periods[n - 2]
      const w = periods[n - 9]
      lastChange = change(acc.rev[n - 2], acc.rev[n - 9], y.label, w.label)
    } else {
      lastChange = change(acc.rev[n - 2], acc.rev[n - 3], periods[n - 2].label, periods[n - 3].label)
    }

    const soFar = grain === 'day'
      ? change(acc.rev[n - 1], acc.rev[n - 8], 'днес досега', `${periods[n - 8].label}, целия ден`)
      : change(
          acc.rev[n - 1],
          sumDays(prev.from, prevSameDay),
          grain === 'week' ? 'тази седмица досега' : 'този месец досега',
          `${grain === 'week' ? 'миналата седмица' : 'миналия месец'} до ${dm(prevSameDay)}`,
        )

    const out: Series = { values, lastChange, soFar }
    if (withProfit) {
      out.profit = acc.rwc.map((rwc, i) => (rwc > 0 ? round2(rwc - acc.cost[i]) : null))
      out.marginPct = acc.rwc.map((rwc, i) => (rwc > 0 ? Math.round(((rwc - acc.cost[i]) / rwc) * 1000) / 10 : null))
      out.costCoverage = acc.rwc.map((rwc, i) => (acc.rev[i] > 0 ? Math.round((rwc / acc.rev[i]) * 1000) / 10 : null))
    }
    return out
  }

  const view: TurnoverView = {
    grain,
    today,
    periods,
    total: series(total),
    byStore: Object.fromEntries([...stores].map(([id, acc]) => [id, series(acc)])),
  }
  if (withSellers) view.bySeller = Object.fromEntries([...sellers].map(([id, acc]) => [id, series(acc)]))
  return view
}

/**
 * Sales rows (quantity × price) summed by day and store, for when the
 * database function is not there yet.
 */
export function sumSalesByDay(sales: { sale_date: string; store_id: string; quantity: number | string; sale_price: number | string }[]): DayRow[] {
  const map = new Map<string, DayRow>()
  for (const s of sales) {
    const k = `${s.sale_date}|${s.store_id}`
    const row = map.get(k) || { sale_date: s.sale_date, store_id: s.store_id, revenue: 0 }
    row.revenue = num(row.revenue) + num(s.quantity) * num(s.sale_price)
    map.set(k, row)
  }
  return [...map.values()]
}

/** Link to Продажби for one period (and one store). */
export function salesHref(period: Pick<Period, 'from' | 'to'>, storeId?: string): string {
  const q = new URLSearchParams()
  if (storeId) q.set('store', storeId)
  q.set('from', period.from)
  q.set('to', period.to)
  return `/sales?${q.toString()}`
}
