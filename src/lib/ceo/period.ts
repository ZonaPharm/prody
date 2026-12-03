/**
 * The period every report on „Развитие“ follows (Владимир, 2026-12-03: „да може
 * да сменя периодите за всички отчети“). Plain calendar days, YYYY-MM-DD, in
 * Sofia; pure arithmetic, no time zones.
 */
import { usableDate } from '@/lib/date-ranges'

export type Range = { from: string; to: string }
export type PresetKey = 'week' | 'last_week' | 'month' | 'last_month' | 'd30' | 'd90' | 'year'

export const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'week', label: 'Тази седмица' },
  { key: 'last_week', label: 'Миналата седмица' },
  { key: 'month', label: 'Този месец' },
  { key: 'last_month', label: 'Миналия месец' },
  { key: 'd30', label: '30 дни' },
  { key: 'd90', label: '90 дни' },
  { key: 'year', label: 'Тази година' },
]

/** The longest period the reports read at once. */
export const MAX_DAYS = 400

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`)
const toIso = (d: Date) => d.toISOString().slice(0, 10)

export function addDays(iso: string, days: number): string {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return toIso(d)
}

function monthStart(iso: string) { return `${iso.slice(0, 7)}-01` }
function monthEnd(iso: string) {
  const d = toDate(monthStart(iso))
  d.setUTCMonth(d.getUTCMonth() + 1)
  d.setUTCDate(0)
  return toIso(d)
}
function addMonths(iso: string, n: number) {
  // Same day in the month n months away, or that month's last day.
  const [y, m, day] = iso.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return toIso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last))))
}
function weekStart(iso: string) {
  const back = (toDate(iso).getUTCDay() + 6) % 7
  return addDays(iso, -back)
}

/** Days in the period, both ends included. */
export function dayCount(r: Range): number {
  return Math.round((toDate(r.to).getTime() - toDate(r.from).getTime()) / 86400000) + 1
}

/** A preset as dates. Current periods end today (they are not over yet). */
export function presetRange(key: PresetKey, today: string): Range {
  switch (key) {
    case 'week': return { from: weekStart(today), to: today }
    case 'last_week': { const from = addDays(weekStart(today), -7); return { from, to: addDays(from, 6) } }
    case 'month': return { from: monthStart(today), to: today }
    case 'last_month': { const from = addMonths(monthStart(today), -1); return { from, to: monthEnd(from) } }
    case 'd30': return { from: addDays(today, -29), to: today }
    case 'd90': return { from: addDays(today, -89), to: today }
    case 'year': return { from: `${today.slice(0, 4)}-01-01`, to: today }
  }
}

export function matchPreset(r: Range, today: string): PresetKey | null {
  for (const p of PRESETS) {
    const x = presetRange(p.key, today)
    if (x.from === r.from && x.to === r.to) return p.key
  }
  return null
}

/**
 * The period to compare with: a month (or its first days) with the same days
 * of the month before, a year with the same days a year before, anything else
 * with as many days right before it.
 */
export function previousRange(r: Range): Range {
  if (r.from === monthStart(r.from) && r.to.slice(0, 7) === r.from.slice(0, 7)) {
    const from = addMonths(r.from, -1)
    const to = r.to === monthEnd(r.to) ? monthEnd(from) : addMonths(r.to, -1)
    return { from, to }
  }
  if (r.from.slice(5) === '01-01' && r.to.slice(0, 4) === r.from.slice(0, 4)) {
    return { from: addMonths(r.from, -12), to: addMonths(r.to, -12) }
  }
  const n = dayCount(r)
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) }
}

/** Why the period cannot be used, or null when it can. */
export function rangeError(r: Range, today: string): string | null {
  if (!usableDate(r.from) || !usableDate(r.to)) return 'Невалидна дата'
  if (r.from > r.to) return '„От“ е след „До“'
  if (r.from > today) return 'Периодът е в бъдещето'
  if (dayCount(r) > MAX_DAYS) return `Най-много ${MAX_DAYS} дни наведнъж`
  return null
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`

/** „1.12 – 3.12.2026“, or one day „3.12.2026“. */
export function rangeLabel(r: Range): string {
  if (r.from === r.to) return `${dm(r.from)}.${r.from.slice(0, 4)}`
  const sameYear = r.from.slice(0, 4) === r.to.slice(0, 4)
  return `${dm(r.from)}${sameYear ? '' : `.${r.from.slice(0, 4)}`} – ${dm(r.to)}.${r.to.slice(0, 4)}`
}
