/**
 * Срок на годност (Владимир, 2026-12-11): warn 60 and 30 days before a date and
 * when it has passed, for the units still in each store. Pure logic, no database
 * (expiry-data.ts reads).
 *
 * - The date comes from the delivery line of each batch, or for stock from before
 *   the deliveries from the product's „Наличност без доставка“ (SQL expiring_stock).
 * - Levels: up to 60 days „наближава“, up to 30 days „спешно“, past „изтекъл“.
 * - „Видях“ closes a warning for one store, product and date at its level; it
 *   comes back once at the next level. Expired units stay until they are taken
 *   out of sale (write_off_expired) or the date is corrected.
 * - His rule (card, 11.12): a delivery line received without a date counts as
 *   expired from the day it was received (`auto`; only lines received from the
 *   day the migration ran). Those ask to type the real date or take them out.
 */

import { formatExpiry } from '@/lib/products/lots'
import type { Task } from '@/lib/deliveries/tasks'

export const WARN_DAYS = 60
export const URGENT_DAYS = 30

export type ExpiryLevel = 'expired' | 'urgent' | 'soon'

/** As stored in expiry_checks.level. */
export const LEVEL_NUM: Record<ExpiryLevel, 0 | 30 | 60> = { expired: 0, urgent: 30, soon: 60 }

export const LEVEL_TEXT: Record<ExpiryLevel, { label: string; short: string }> = {
  expired: { label: 'Изтекъл срок', short: 'изтекъл' },
  urgent: { label: 'Изтича до 30 дни', short: 'до 30 дни' },
  soon: { label: 'Изтича до 60 дни', short: 'до 60 дни' },
}

/** A row of SQL expiring_stock: units of one product in one store with one date and lot. */
export type ExpiringRow = {
  store_id: string
  product_id: string
  expiry_date: string
  lot_number: string | null
  quantity: number | string
  cost: number | string | null
  /** No date was typed: the day of receipt counts (his rule). */
  auto?: boolean | null
  /** The delivery line of an `auto` row, to type its date. */
  delivery_item_id?: string | null
}

/** A row of expiry_checks. */
export type CheckRow = {
  store_id: string
  product_id: string
  expiry_date: string
  level: number
  action: 'seen' | 'written_off' | string
}

/** One product and date in one store, with what is to be done about it. */
export type ExpiryItem = {
  store_id: string
  product_id: string
  expiry_date: string
  /** The lots with this date (usually one, often none). */
  lots: string[]
  quantity: number
  /** Purchase cost of the units (only for the CEO). */
  cost: number
  /** Days left until the date; negative once past. */
  days: number
  level: ExpiryLevel
  /** „Видях“ was pressed at this level (never for expired). */
  seen: boolean
  /** No date was typed at receipt: counts as expired; the date can be typed on its line. */
  auto: boolean
  delivery_item_id: string | null
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const dayMs = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))

/** Whole days from today to the date (negative once past). Both YYYY-MM-DD. */
export function daysLeft(expiry: string, today: string): number {
  return Math.round((dayMs(expiry) - dayMs(today)) / 86_400_000)
}

/** The level of a date, or null when it is further than WARN_DAYS. */
export function levelOf(days: number): ExpiryLevel | null {
  if (days < 0) return 'expired'
  if (days <= URGENT_DAYS) return 'urgent'
  if (days <= WARN_DAYS) return 'soon'
  return null
}

const keyOf = (r: { store_id: string; product_id: string; expiry_date: string }) =>
  `${r.store_id}|${r.product_id}|${r.expiry_date.slice(0, 10)}`

/** Rows without a typed date stay apart, one per delivery line. */
const itemKey = (r: ExpiringRow) => (r.auto ? `${keyOf(r)}|auto|${r.delivery_item_id ?? ''}` : keyOf(r))

/**
 * The rows of expiring_stock as items: one per store, product and date (the lots
 * of that date together), with the level and whether it was seen at that level.
 * Soonest first.
 */
export function expiryItems(rows: ExpiringRow[], checks: CheckRow[], today: string): ExpiryItem[] {
  const seen = new Set(checks.filter(c => c.action === 'seen').map(c => `${keyOf(c)}|${Number(c.level)}`))
  const map = new Map<string, ExpiryItem>()
  for (const r of rows) {
    const q = num(r.quantity)
    if (q <= 0 || !r.expiry_date) continue
    const date = r.expiry_date.slice(0, 10)
    const days = daysLeft(date, today)
    const auto = !!r.auto
    const level = auto ? 'expired' : levelOf(days)
    if (!level) continue
    const key = itemKey(r)
    let it = map.get(key)
    if (!it) {
      it = {
        store_id: r.store_id, product_id: r.product_id, expiry_date: date, lots: [], quantity: 0, cost: 0, days, level,
        seen: level !== 'expired' && seen.has(`${keyOf(r)}|${LEVEL_NUM[level]}`),
        auto, delivery_item_id: auto ? r.delivery_item_id ?? null : null,
      }
      map.set(key, it)
    }
    it.quantity += q
    it.cost += num(r.cost)
    const lot = r.lot_number?.trim()
    if (lot && !it.lots.includes(lot)) it.lots.push(lot)
  }
  return [...map.values()].sort((a, b) => a.days - b.days || a.product_id.localeCompare(b.product_id))
}

/** Items that still ask for something: expired ones, and the not seen at their level. */
export function openItems(items: ExpiryItem[]): ExpiryItem[] {
  return items.filter(i => i.level === 'expired' || !i.seen)
}

/** „Видях“ is allowed only at the level the item is at now (60 or 30), never for expired. */
export function canMarkSeen(level: number, days: number): boolean {
  const now = levelOf(days)
  return now !== null && now !== 'expired' && LEVEL_NUM[now] === level
}

/** „годен до 05.2027“ / „изтекъл на 05.2026“, with the lot when there is one. */
export function itemDateText(i: Pick<ExpiryItem, 'expiry_date' | 'days' | 'lots'> & { auto?: boolean }): string {
  if (i.auto) {
    const [y, m, d] = i.expiry_date.slice(0, 10).split('-')
    const got = `без въведен срок, приет ${d}.${m}.${y}`
    return i.lots.length ? `${got} · партида ${i.lots.join(', ')}` : got
  }
  const date = i.days < 0 ? `изтекъл на ${formatExpiry(i.expiry_date)}` : `годен до ${formatExpiry(i.expiry_date)}`
  return i.lots.length ? `${date} · партида ${i.lots.join(', ')}` : date
}

/** „след 12 дни“, „днес е последният ден“, „преди 3 дни“. */
export function daysText(days: number): string {
  if (days === 0) return 'днес е последният ден'
  if (days === 1) return 'остава 1 ден'
  if (days > 1) return `остават ${days} дни`
  if (days === -1) return 'изтече вчера'
  return `изтече преди ${-days} дни`
}

/** What to do, in a store that sells and in Офис (which sends to the stores). */
export const STORE_TEXT = {
  expired: 'Извадете ги от рафта и ги отбележете. Бройките излизат от наличността.',
  urgent: 'Сложете ги отпред и ги предлагайте първи.',
  soon: 'Предлагайте ги с предимство.',
}
export const WAREHOUSE_TEXT = {
  expired: 'Отделете ги от стоката за изпращане и ги отбележете. Бройките излизат от наличността.',
  urgent: 'Изпратете ги първи към магазините, преди по-новите.',
  soon: 'При следващото изпращане към магазините сложете първо тях.',
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * The cards on „Задачи“ for one store: one per level that waits (expired, 30, 60),
 * listing the products. `href` opens the page where each product is marked.
 */
export function expiryTasks(items: ExpiryItem[], names: Map<string, string>, store: { id: string; name: string; warehouse?: boolean }, href: string): Task[] {
  const say = store.warehouse ? WAREHOUSE_TEXT : STORE_TEXT
  const mine = openItems(items.filter(i => i.store_id === store.id))
  const out: Task[] = []
  const line = (i: ExpiryItem) => `${names.get(i.product_id) ?? 'Продукт'} · ${itemDateText(i)} · ${i.quantity} бр.`
  const MAX_LINES = 6
  const lines = (list: ExpiryItem[]) => {
    const shown = list.slice(0, MAX_LINES).map(line)
    if (list.length > MAX_LINES) shown.push(`и още ${list.length - MAX_LINES}`)
    return shown
  }
  const units = (list: ExpiryItem[]) => list.reduce((n, i) => n + i.quantity, 0)

  const noDate = mine.filter(i => i.auto)
  if (noDate.length) {
    out.push({
      key: `expiry-nodate-${store.id}`,
      tone: 'problem',
      icon: 'alert',
      label: 'Срок на годност',
      title: `Без въведен срок в ${store.name}: ${plural(noDate.length, 'продукт', 'продукта')}, ${units(noDate)} бр.`,
      detail: 'При приемането не е въведен срок, затова се брои за изтекъл. Въведете срока от опаковката или извадете бройките от продажба.',
      items: lines(noDate),
      href,
      cta: 'Въведи срока',
    })
  }
  const expired = mine.filter(i => i.level === 'expired' && !i.auto)
  if (expired.length) {
    out.push({
      key: `expiry-expired-${store.id}`,
      tone: 'problem',
      icon: 'alert',
      label: 'Срок на годност',
      title: `Изтекъл срок в ${store.name}: ${plural(expired.length, 'продукт', 'продукта')}, ${units(expired)} бр.`,
      detail: say.expired,
      items: lines(expired),
      href,
      cta: 'Извади от продажба',
    })
  }
  const urgent = mine.filter(i => i.level === 'urgent')
  if (urgent.length) {
    out.push({
      key: `expiry-urgent-${store.id}`,
      tone: 'late',
      icon: 'calendar',
      label: 'Срок на годност',
      title: `Изтичат до 30 дни в ${store.name}: ${plural(urgent.length, 'продукт', 'продукта')}`,
      detail: say.urgent,
      items: lines(urgent),
      href,
      cta: 'Прегледай',
    })
  }
  const soon = mine.filter(i => i.level === 'soon')
  if (soon.length) {
    out.push({
      key: `expiry-soon-${store.id}`,
      tone: 'do',
      icon: 'calendar',
      label: 'Срок на годност',
      title: `Изтичат до 60 дни в ${store.name}: ${plural(soon.length, 'продукт', 'продукта')}`,
      detail: say.soon,
      items: lines(soon),
      href,
      cta: 'Прегледай',
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Till and morning hints
// ---------------------------------------------------------------------------

/** For the till: expired units per product in the store, with the earliest date. */
export type ExpiredAtTill = { product_id: string; units: number; expiry_date: string }

export function expiredByProduct(items: ExpiryItem[]): ExpiredAtTill[] {
  const map = new Map<string, ExpiredAtTill>()
  for (const i of items) {
    // Without a typed date nobody knows yet: the store's card asks to type it.
    if (i.level !== 'expired' || i.auto) continue
    const cur = map.get(i.product_id)
    if (!cur) map.set(i.product_id, { product_id: i.product_id, units: i.quantity, expiry_date: i.expiry_date })
    else {
      cur.units += i.quantity
      if (i.expiry_date < cur.expiry_date) cur.expiry_date = i.expiry_date
    }
  }
  return [...map.values()]
}

/** The till's note when an expired product goes into the cart. */
export function tillWarning(e: ExpiredAtTill): string {
  return `В обекта има ${e.units} бр. с изтекъл срок (${formatExpiry(e.expiry_date)}). Проверете срока на опаковката.`
}

/**
 * For „Днес може да предложите“: products whose date is not past and within
 * WARN_DAYS, one per product (its soonest date), soonest first.
 */
export function soonByProduct(items: ExpiryItem[]): { product_id: string; units: number; expiry_date: string; days: number }[] {
  const map = new Map<string, { product_id: string; units: number; expiry_date: string; days: number }>()
  for (const i of items) {
    if (i.level === 'expired') continue
    const cur = map.get(i.product_id)
    if (!cur) map.set(i.product_id, { product_id: i.product_id, units: i.quantity, expiry_date: i.expiry_date, days: i.days })
    else {
      cur.units += i.quantity
      if (i.days < cur.days) { cur.days = i.days; cur.expiry_date = i.expiry_date }
    }
  }
  return [...map.values()].sort((a, b) => a.days - b.days || a.product_id.localeCompare(b.product_id))
}

// ---------------------------------------------------------------------------
// CEO: summary and where else it sells
// ---------------------------------------------------------------------------

export type SummaryBucket = 'expired' | 'noDate' | 'urgent' | 'soon'
export type ExpirySummary = Record<SummaryBucket, { products: number; units: number; cost: number }>

/** The bucket of an item on the CEO box: lines without a typed date apart from the expired. */
export const bucketOf = (i: Pick<ExpiryItem, 'level' | 'auto'>): SummaryBucket => (i.auto ? 'noDate' : i.level)

export function summarize(items: ExpiryItem[]): ExpirySummary {
  const buckets: SummaryBucket[] = ['expired', 'noDate', 'urgent', 'soon']
  const s = Object.fromEntries(buckets.map(b => [b, { products: 0, units: 0, cost: 0 }])) as ExpirySummary
  const seen = Object.fromEntries(buckets.map(b => [b, new Set<string>()])) as Record<SummaryBucket, Set<string>>
  for (const i of items) {
    const k = bucketOf(i)
    s[k].units += i.quantity
    s[k].cost += i.cost
    seen[k].add(i.product_id)
  }
  for (const b of buckets) s[b].products = seen[b].size
  return s
}

/** Units sold per store and product in the last SALES_WINDOW_DAYS days. */
export const SALES_WINDOW_DAYS = 30

export type SoldRow = { store_id: string; product_id: string; quantity: number | string | null }

export type MoveHint = {
  /** The store that sells it fastest, other than the one where it expires. */
  to_store_id: string
  /** Units sold there in the window. */
  sold: number
  /** How many of the units would not sell in their own store before the date at its pace. */
  left_over: number
}

/**
 * Where an expiring item would sell in time: when its own store will not sell
 * all units before the date at its pace of the last 30 days, the store (not the
 * same, among `targets`) that sold the most of it, if it sold any. Null when
 * the store sells it in time, nobody else sells it, or it is already past.
 */
export function moveHint(item: ExpiryItem, sold: Map<string, number>, targets: string[]): MoveHint | null {
  if (item.level === 'expired' || item.days <= 0) return null
  const pace = (store: string) => (sold.get(`${store}|${item.product_id}`) ?? 0) / SALES_WINDOW_DAYS
  const willSell = Math.floor(pace(item.store_id) * item.days)
  const leftOver = item.quantity - willSell
  if (leftOver <= 0) return null
  let best: MoveHint | null = null
  for (const s of targets) {
    if (s === item.store_id) continue
    const n = sold.get(`${s}|${item.product_id}`) ?? 0
    if (n > 0 && (!best || n > best.sold)) best = { to_store_id: s, sold: n, left_over: leftOver }
  }
  return best
}

/** Sales rows as `${store}|${product}` → units. */
export function soldMap(rows: SoldRow[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = `${r.store_id}|${r.product_id}`
    m.set(k, (m.get(k) ?? 0) + Math.max(0, num(r.quantity ?? 1)))
  }
  return m
}
