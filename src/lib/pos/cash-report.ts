/**
 * „Каса по дни“ for the CEO: per store and day the last count of the drawer
 * (cash-close.ts), how many times it was counted, and the days a store sold but
 * nobody closed the till. Pure: the page reads the rows, this puts them together.
 */
import type { CashCloseRow } from './cash-close-data'

export type ReportDay = {
  day: string
  store_id: string
  store: string
  /** The count that stands: the latest of the day. */
  close: CashCloseRow | null
  /** All counts of the day, newest first (recounts included). */
  counts: CashCloseRow[]
  /** Sold that day, but the till was not closed (not for today: the day is not over). */
  missing: boolean
  /** Card: terminal minus Prody, when the seller typed the terminal's total. */
  cardDiff: number | null
}

export type ReportSummary = {
  /** Missing money (negative differences) summed, in euro, as a positive number. */
  short: number
  /** Money over (positive differences) summed: kept apart, so a surplus never hides a shortage. */
  over: number
  daysWithDifference: number
  missing: number
  closed: number
}

const cents = (x: number) => Math.round(x * 100)

export function buildCashReport(args: {
  closes: readonly CashCloseRow[]
  /** Store and day pairs with at least one sale. */
  soldDays: readonly { store_id: string; day: string }[]
  stores: readonly { id: string; name: string }[]
  today: string
}): { rows: ReportDay[]; summary: ReportSummary } {
  const name = new Map(args.stores.map(s => [s.id, s.name]))
  const byKey = new Map<string, CashCloseRow[]>()
  for (const c of args.closes) {
    const k = `${c.day}|${c.store_id}`
    const list = byKey.get(k) ?? []
    list.push(c)
    byKey.set(k, list)
  }
  const keys = new Set(byKey.keys())
  for (const s of args.soldDays) keys.add(`${s.day}|${s.store_id}`)

  const rows: ReportDay[] = []
  for (const k of keys) {
    const [day, storeId] = k.split('|')
    const counts = [...(byKey.get(k) ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
    const close = counts[0] ?? null
    rows.push({
      day,
      store_id: storeId,
      store: name.get(storeId) ?? '—',
      close,
      counts,
      missing: !close && day < args.today,
      cardDiff: close && close.card_terminal != null ? (cents(close.card_terminal) - cents(close.card_sales)) / 100 : null,
    })
  }
  // Today's store without a count yet is not news: only days with something to show.
  const shown = rows.filter(r => r.close || r.missing)
  shown.sort((a, b) => (a.day === b.day ? a.store.localeCompare(b.store, 'bg') : b.day.localeCompare(a.day)))

  let short = 0
  let over = 0
  let daysWithDifference = 0
  let missing = 0
  let closed = 0
  for (const r of shown) {
    if (r.missing) missing++
    if (!r.close) continue
    closed++
    const d = cents(r.close.difference)
    if (d < 0) short -= d
    else over += d
    if (d !== 0 || (r.cardDiff != null && cents(r.cardDiff) !== 0)) daysWithDifference++
  }
  return { rows: shown, summary: { short: short / 100, over: over / 100, daysWithDifference, missing, closed } }
}
