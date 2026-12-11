/**
 * Orders from the web shop (zonapharm.com, WooCommerce) summed up for the CEO
 * on „Развитие“ (Владимир, 2026-12-11: „по дни, дати, от къде идват, стойност,
 * кампания ли е“). Pure functions only: the shop's raw order goes in, a light
 * order without the customer's personal data and the sums come out.
 *
 * Where an order came from is WooCommerce's own order attribution (WooCommerce
 * 8.5+, the shop runs 9.6): it stores the visit's source in the order's meta
 * data under `_wc_order_attribution_*`.
 */

export type Range = { from: string; to: string }

/** The parts of a WooCommerce order this report reads (REST v3 field names). */
export type RawOrder = {
  id: number
  number?: string
  status?: string
  date_created_gmt?: string | null
  date_created?: string | null
  total?: string
  shipping_total?: string
  discount_total?: string
  currency?: string
  created_via?: string
  payment_method_title?: string
  billing?: { city?: string } | null
  shipping?: { city?: string } | null
  coupon_lines?: { code?: string; discount?: string }[]
  line_items?: { name?: string; product_id?: number; quantity?: number; total?: string }[]
  refunds?: { total?: string }[]
  meta_data?: { key?: string; value?: unknown }[]
}

/** One order as the screen gets it: no names, e-mails, phones or addresses. */
export type ShopOrder = {
  id: number
  number: string
  /** Sofia calendar day, YYYY-MM-DD. */
  day: string
  /** Sofia time, HH:MM. */
  time: string
  status: string
  /** Counted as a sale: paid or waiting to be sent (not cancelled, failed, unpaid or refunded). */
  counted: boolean
  /** The total less what was refunded, in the order's currency. */
  value: number
  refunded: number
  shipping: number
  discount: number
  currency: string
  /** Where it came from: a group („Търсачка“) and the source in it („Google“). */
  source: { key: string; group: string; name: string }
  campaign: string | null
  coupons: string[]
  city: string
  device: string
  payment: string
  items: { name: string; qty: number; value: number }[]
}

export const COUNTED_STATUSES = ['processing', 'completed', 'on-hold'] as const

export const STATUS_LABEL: Record<string, string> = {
  processing: 'Обработва се',
  completed: 'Изпълнена',
  'on-hold': 'Задържана',
  pending: 'Чака плащане',
  failed: 'Неуспешна',
  cancelled: 'Отказана',
  refunded: 'Върната',
  'checkout-draft': 'Незавършена',
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}
const round2 = (n: number) => Math.round(n * 100) / 100

/** Sofia calendar day and time of a UTC timestamp. */
export function sofiaDayTime(gmt: string): { day: string; time: string } {
  // WooCommerce gives date_created_gmt without a zone: it is UTC.
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(gmt) ? gmt : `${gmt}Z`
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { day: '', time: '' }
  return {
    day: d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' }),
    time: d.toLocaleTimeString('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit', hour12: false }),
  }
}

const EMPTY = new Set(['', '(none)', '(direct)', '(not set)', 'none', 'null', 'undefined'])
const clean = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  return EMPTY.has(s.toLowerCase()) ? '' : s
}

/** A readable name for a source: a referrer host or a utm_source token. */
export function sourceName(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
  if (!s) return ''
  if (/(^|\.)facebook\.com$|^fb$|^facebook$|^fb\.me$/.test(s)) return 'Facebook'
  if (/(^|\.)instagram\.com$|^ig$|^instagram$/.test(s)) return 'Instagram'
  if (/(^|\.)google\.[a-z.]+$|^google$/.test(s)) return 'Google'
  if (/(^|\.)bing\.com$|^bing$/.test(s)) return 'Bing'
  if (/(^|\.)yahoo\.[a-z.]+$|^yahoo$/.test(s)) return 'Yahoo'
  if (/(^|\.)duckduckgo\.com$|^duckduckgo$/.test(s)) return 'DuckDuckGo'
  if (/(^|\.)tiktok\.com$|^tiktok$/.test(s)) return 'TikTok'
  if (/(^|\.)youtube\.com$|^youtu\.be$|^youtube$/.test(s)) return 'YouTube'
  if (/^chatgpt\.com$|^chat\.openai\.com$|^chatgpt$/.test(s)) return 'ChatGPT'
  if (/(^|\.)viber\.com$|^viber$/.test(s)) return 'Viber'
  return s
}

const SOCIAL = new Set(['Facebook', 'Instagram', 'TikTok', 'YouTube', 'Viber'])

/**
 * Where an order came from, out of WooCommerce's order attribution.
 * Groups: Платена реклама, Имейл, Социални мрежи, Кампания (UTM), Търсачка,
 * Препратка от сайт, Директно, Въведена ръчно, Мобилно приложение, Неизвестно.
 */
export function sourceOf(meta: Map<string, string>, createdVia: string): ShopOrder['source'] {
  const type = clean(meta.get('_wc_order_attribution_source_type')).toLowerCase()
  const rawSource = clean(meta.get('_wc_order_attribution_utm_source')) || clean(meta.get('_wc_order_attribution_referrer'))
  const medium = clean(meta.get('_wc_order_attribution_utm_medium')).toLowerCase()
  const name = sourceName(rawSource)
  const make = (group: string, n = '') => ({ key: n ? `${group} · ${n}` : group, group, name: n })

  if (type === 'utm') {
    if (/(^|[^a-z])(cpc|ppc|paid|ads?|cpm|display|paidsocial|paid_social|paid-social)([^a-z]|$)/.test(medium)) return make('Платена реклама', name)
    if (/e-?mail|newsletter/.test(medium) || /e-?mail|newsletter/.test(rawSource.toLowerCase())) return make('Имейл', name)
    if (/social/.test(medium) || SOCIAL.has(name)) return make('Социални мрежи', name)
    return make('Кампания (UTM)', name)
  }
  if (type === 'organic') return make('Търсачка', name)
  if (type === 'referral') return SOCIAL.has(name) ? make('Социални мрежи', name) : make('Препратка от сайт', name)
  if (type === 'typein') return make('Директно')
  if (type === 'admin' || (!type && createdVia === 'admin')) return make('Въведена ръчно')
  if (type === 'mobile_app') return make('Мобилно приложение')
  return make('Неизвестно')
}

const DEVICE: Record<string, string> = { mobile: 'Телефон', desktop: 'Компютър', tablet: 'Таблет' }

/** The shop's order, cut down to what the report needs. */
export function normalizeOrder(o: RawOrder): ShopOrder {
  const meta = new Map<string, string>()
  for (const m of o.meta_data || []) {
    if (m?.key && m.key.startsWith('_wc_order_attribution_') && typeof m.value === 'string') meta.set(m.key, m.value)
  }
  const { day, time } = sofiaDayTime(o.date_created_gmt || o.date_created || '')
  const status = o.status || ''
  const refunded = Math.abs((o.refunds || []).reduce((s, r) => s + num(r.total), 0))
  const total = num(o.total)
  const campaign = clean(meta.get('_wc_order_attribution_utm_campaign')) || null
  const device = clean(meta.get('_wc_order_attribution_device_type')).toLowerCase()
  const city = (o.shipping?.city || o.billing?.city || '').trim()
  return {
    id: o.id,
    number: String(o.number || o.id),
    day,
    time,
    status,
    counted: (COUNTED_STATUSES as readonly string[]).includes(status),
    value: round2(Math.max(0, total - refunded)),
    refunded: round2(refunded),
    shipping: round2(num(o.shipping_total)),
    discount: round2(num(o.discount_total)),
    currency: o.currency || 'EUR',
    source: sourceOf(meta, o.created_via || ''),
    campaign,
    coupons: (o.coupon_lines || []).map(c => (c.code || '').trim()).filter(Boolean),
    city: city ? city.charAt(0).toLocaleUpperCase('bg-BG') + city.slice(1) : '',
    device: DEVICE[device] || (device ? device : ''),
    payment: (o.payment_method_title || '').trim(),
    items: (o.line_items || []).map(li => ({ name: (li.name || '').trim() || '—', qty: num(li.quantity), value: round2(num(li.total)) })),
  }
}

export type Row = { key: string; label: string; orders: number; value: number }
export type DayRow = { day: string; orders: number; value: number }

export type Summary = {
  range: Range
  currency: string
  totals: {
    orders: number
    value: number
    avg: number
    shipping: number
    discount: number
    refunded: number
    /** Orders with a UTM campaign or a coupon. */
    campaignOrders: number
    campaignValue: number
  }
  /** Orders not counted (unpaid, cancelled, failed, refunded), by status. */
  notCounted: { status: string; label: string; orders: number; value: number }[]
  byDay: DayRow[]
  bySource: (Row & { group: string })[]
  byGroup: Row[]
  byCampaign: Row[]
  byCoupon: Row[]
  byCity: Row[]
  byDevice: Row[]
  byPayment: Row[]
  topProducts: (Row & { qty: number })[]
}

function addDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

function rows(map: Map<string, Row>): Row[] {
  return [...map.values()]
    .map(r => ({ ...r, value: round2(r.value) }))
    .sort((a, b) => b.value - a.value || b.orders - a.orders || a.label.localeCompare(b.label, 'bg'))
}

function add(map: Map<string, Row>, key: string, label: string, value: number) {
  const r = map.get(key) || { key, label, orders: 0, value: 0 }
  r.orders += 1
  r.value += value
  map.set(key, r)
}

/** Sums of the orders whose Sofia day is in the range. */
export function summarize(all: ShopOrder[], range: Range): Summary {
  const inRange = all.filter(o => o.day >= range.from && o.day <= range.to)
  const counted = inRange.filter(o => o.counted)

  const days = new Map<string, DayRow>()
  for (let d = range.from; d <= range.to; d = addDay(d)) days.set(d, { day: d, orders: 0, value: 0 })

  const bySource = new Map<string, Row & { group: string }>()
  const byGroup = new Map<string, Row>()
  const byCampaign = new Map<string, Row>()
  const byCoupon = new Map<string, Row>()
  const byCity = new Map<string, Row>()
  const byDevice = new Map<string, Row>()
  const byPayment = new Map<string, Row>()
  const products = new Map<string, Row & { qty: number }>()
  const totals = { orders: 0, value: 0, avg: 0, shipping: 0, discount: 0, refunded: 0, campaignOrders: 0, campaignValue: 0 }

  for (const o of counted) {
    totals.orders += 1
    totals.value += o.value
    totals.shipping += o.shipping
    totals.discount += o.discount
    totals.refunded += o.refunded
    if (o.campaign || o.coupons.length) { totals.campaignOrders += 1; totals.campaignValue += o.value }

    const d = days.get(o.day)
    if (d) { d.orders += 1; d.value += o.value }

    const s = bySource.get(o.source.key) || { key: o.source.key, label: o.source.key, group: o.source.group, orders: 0, value: 0 }
    s.orders += 1; s.value += o.value
    bySource.set(o.source.key, s)
    add(byGroup, o.source.group, o.source.group, o.value)
    if (o.campaign) add(byCampaign, o.campaign, o.campaign, o.value)
    for (const c of new Set(o.coupons.map(c => c.toLowerCase()))) add(byCoupon, c, c.toUpperCase(), o.value)
    add(byCity, o.city.toLocaleLowerCase('bg-BG') || '—', o.city || 'Без град', o.value)
    add(byDevice, o.device || '—', o.device || 'Неизвестно', o.value)
    add(byPayment, o.payment || '—', o.payment || 'Неизвестно', o.value)
    for (const it of o.items) {
      const p = products.get(it.name) || { key: it.name, label: it.name, orders: 0, value: 0, qty: 0 }
      p.orders += 1; p.value += it.value; p.qty += it.qty
      products.set(it.name, p)
    }
  }

  const notCounted = new Map<string, { status: string; label: string; orders: number; value: number }>()
  for (const o of inRange) {
    if (o.counted) continue
    const r = notCounted.get(o.status) || { status: o.status, label: STATUS_LABEL[o.status] || o.status || '—', orders: 0, value: 0 }
    r.orders += 1
    // A refunded order's value is 0 after the refund: show what it was.
    r.value = round2(r.value + o.value + o.refunded)
    notCounted.set(o.status, r)
  }

  totals.value = round2(totals.value)
  totals.avg = totals.orders ? round2(totals.value / totals.orders) : 0
  totals.shipping = round2(totals.shipping)
  totals.discount = round2(totals.discount)
  totals.refunded = round2(totals.refunded)
  totals.campaignValue = round2(totals.campaignValue)

  return {
    range,
    currency: counted[0]?.currency || inRange[0]?.currency || 'EUR',
    totals,
    notCounted: [...notCounted.values()].sort((a, b) => b.orders - a.orders),
    byDay: [...days.values()].map(d => ({ ...d, value: round2(d.value) })),
    bySource: rows(bySource) as (Row & { group: string })[],
    byGroup: rows(byGroup),
    byCampaign: rows(byCampaign),
    byCoupon: rows(byCoupon),
    byCity: rows(byCity),
    byDevice: rows(byDevice),
    byPayment: rows(byPayment),
    topProducts: (rows(products) as (Row & { qty: number })[]).slice(0, 20),
  }
}

/** Order filter for the drill-down list: what a clicked row stands for. */
export type OrderFilter =
  | { kind: 'day'; value: string }
  | { kind: 'source' | 'group' | 'campaign' | 'coupon' | 'city' | 'device' | 'payment' | 'product'; value: string }
  | { kind: 'status'; value: string }

export function matches(o: ShopOrder, f: OrderFilter | null): boolean {
  if (!f) return o.counted
  switch (f.kind) {
    case 'day': return o.counted && o.day === f.value
    case 'source': return o.counted && o.source.key === f.value
    case 'group': return o.counted && o.source.group === f.value
    case 'campaign': return o.counted && o.campaign === f.value
    case 'coupon': return o.counted && o.coupons.some(c => c.toLowerCase() === f.value)
    case 'city': return o.counted && (o.city.toLocaleLowerCase('bg-BG') || '—') === f.value
    case 'device': return o.counted && (o.device || '—') === f.value
    case 'payment': return o.counted && (o.payment || '—') === f.value
    case 'product': return o.counted && o.items.some(i => i.name === f.value)
    case 'status': return !o.counted && o.status === f.value
  }
}

/** Change against the period before, in percent; null when there is nothing to compare with. */
export function change(now: number, before: number): number | null {
  if (!before) return null
  return ((now - before) / before) * 100
}
