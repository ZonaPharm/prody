/**
 * „Днес може да предложите“: each morning the till shows a few products that
 * have been sitting in the store for a while and hardly sell there, with a line
 * on how to offer them. Pure logic, no database.
 *
 * - A product counts when it has stock in the store, its oldest unit there has
 *   been in the store at least MIN_DAYS_IN_STORE days, and at most MAX_SOLD units
 *   of it were sold in that store in the last SOLD_WINDOW_DAYS days.
 * - The whole store gets the same few products a day, so colleagues on the same
 *   shift talk about the same things.
 * - A product shown once comes back only after GAP_DAYS days and after the others
 *   have had their turn; the ones standing longest (then with more units) first.
 */

export const MIN_DAYS_IN_STORE = 30
export const SOLD_WINDOW_DAYS = 60
export const MAX_SOLD = 1
export const HINTS_PER_DAY = 3
export const GAP_DAYS = 7
export const TIP_MAX = 180

export type HintBatch = { product_id: string; quantity_remaining: number | string; created_at: string }
export type HintSale = { product_id: string; quantity: number | string | null }

export type SlowProduct = {
  product_id: string
  /** Units in the store now. */
  units: number
  /** Days since the oldest unit still in the store arrived. */
  days: number
  /** Units sold in the store in the window. */
  sold: number
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Whole days between two YYYY-MM-DD dates (b − a). */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

/** A YYYY-MM-DD date moved by n days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

const DAY_FMT = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Sofia' })
/** The Sofia calendar day of a timestamp. */
export const sofiaDay = (iso: string) => DAY_FMT.format(new Date(iso))

/**
 * The store's slow products, longest standing first (then more units, then the
 * fewest sold). `sales` are the store's not voided sales of the window.
 */
export function findSlowProducts({ batches, sales, today, activeIds, minDays = MIN_DAYS_IN_STORE, maxSold = MAX_SOLD }: {
  batches: HintBatch[]
  sales: HintSale[]
  today: string
  /** Only these products (active ones); all when left out. */
  activeIds?: Set<string>
  minDays?: number
  maxSold?: number
}): SlowProduct[] {
  const stock = new Map<string, { units: number; oldest: string }>()
  for (const b of batches) {
    const q = num(b.quantity_remaining)
    if (q <= 0 || !b.created_at) continue
    if (activeIds && !activeIds.has(b.product_id)) continue
    const day = sofiaDay(b.created_at)
    const cur = stock.get(b.product_id)
    if (!cur) stock.set(b.product_id, { units: q, oldest: day })
    else { cur.units += q; if (day < cur.oldest) cur.oldest = day }
  }
  const sold = new Map<string, number>()
  for (const s of sales) sold.set(s.product_id, (sold.get(s.product_id) || 0) + Math.max(0, num(s.quantity ?? 1)))

  const out: SlowProduct[] = []
  for (const [product_id, { units, oldest }] of stock) {
    const days = dayDiff(oldest, today)
    const n = sold.get(product_id) || 0
    if (days >= minDays && n <= maxSold) out.push({ product_id, units, days, sold: n })
  }
  return out.sort((a, b) => b.days - a.days || b.units - a.units || a.sold - b.sold || a.product_id.localeCompare(b.product_id))
}

/**
 * Today's few products. `shown` is what the store was shown before (any order,
 * days as YYYY-MM-DD). Never shown ones go first, then the longest not shown; a
 * product shown within `gapDays` only fills in when there is nothing else.
 * Without any history (`shown` empty) it rotates through the list by the day,
 * so the products still change from day to day.
 */
export function pickDailyHints({ slow, shown = [], today, count = HINTS_PER_DAY, gapDays = GAP_DAYS }: {
  slow: SlowProduct[]
  shown?: { product_id: string; day: string }[]
  today: string
  count?: number
  gapDays?: number
}): SlowProduct[] {
  if (slow.length <= count) return slow.slice()
  const last = new Map<string, string>()
  for (const s of shown) {
    if (s.day >= today) continue
    const cur = last.get(s.product_id)
    if (!cur || s.day > cur) last.set(s.product_id, s.day)
  }

  if (last.size === 0) {
    // No history: a window over the list that moves by `count` each day.
    const start = ((Math.floor(Date.parse(`${today}T00:00:00Z`) / 86400000) * count) % slow.length + slow.length) % slow.length
    return Array.from({ length: count }, (_, i) => slow[(start + i) % slow.length])
  }

  const rank = new Map(slow.map((p, i) => [p.product_id, i]))
  const ago = (id: string) => { const d = last.get(id); return d ? dayDiff(d, today) : Infinity }
  const sorted = [...slow].sort((a, b) => {
    const fa = ago(a.product_id), fb = ago(b.product_id)
    const ra = fa > gapDays ? 0 : 1, rb = fb > gapDays ? 0 : 1
    if (ra !== rb) return ra - rb
    if (fa !== fb) return fb - fa // longer ago (or never) first
    return (rank.get(a.product_id) ?? 0) - (rank.get(b.product_id) ?? 0)
  })
  return sorted.slice(0, count)
}

/**
 * With expiry dates (Владимир, 2026-12-11): products whose date is within 60 days
 * come first, soonest first, up to `count` (more of them take turns, coming back
 * after a day); the places left go to the slow products as before. `soon` are
 * the store's products with units and a date within 60 days, not yet past.
 */
export function pickWithExpiring({ soon, slow, shown = [], today, count = HINTS_PER_DAY }: {
  soon: { product_id: string; units: number; days: number }[]
  slow: SlowProduct[]
  shown?: { product_id: string; day: string }[]
  today: string
  count?: number
}): SlowProduct[] {
  const asSlow = soon.map(e => ({ product_id: e.product_id, units: e.units, days: 0, sold: 0 }))
  const first = pickDailyHints({ slow: asSlow, shown, today, count, gapDays: 1 })
  const taken = new Set(first.map(p => p.product_id))
  const rest = pickDailyHints({ slow: slow.filter(p => !taken.has(p.product_id)), shown, today, count: count - first.length })
  return [...first, ...rest].slice(0, count)
}

export type TipTexts = {
  sales_tip?: string | null
  description?: string | null
  wp_short_description?: string | null
  wp_usage?: string | null
}

const plain = (s: string | null | undefined) =>
  (s || '')
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

/** Cuts at a sentence end, else a word, within `max` characters. */
export function shortText(text: string, max = TIP_MAX): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  if (sentence >= max * 0.4) return cut.slice(0, sentence + 1)
  const word = cut.lastIndexOf(' ')
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[,;:\s–-]+$/, '')}…`
}

/**
 * The line on the card: the product's own „Как да го предложите“ when written,
 * else the start of the description (the shop's short one, then usage). Null
 * when there is nothing; the card then just asks to open the „i“.
 */
export function hintTip(t: TipTexts): { text: string; own: boolean } | null {
  const own = plain(t.sales_tip)
  if (own) return { text: own, own: true }
  for (const s of [t.description, t.wp_short_description, t.wp_usage]) {
    const p = plain(s)
    if (p) return { text: shortText(p), own: false }
  }
  return null
}

/** localStorage key: this person closed today's card for this store. */
export const hintsClosedKey = (userId: string, storeId: string, day: string) => `prody_hints_closed:${userId}:${storeId}:${day}`
