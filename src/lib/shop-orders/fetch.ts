/**
 * Reads orders from the WooCommerce shop — read only, nothing is written back
 * and nothing is stored in Prody. Each call asks the shop again.
 *
 * Credentials: a separate read-only key pair (WOOCOMMERCE_ORDERS_KEY /
 * WOOCOMMERCE_ORDERS_SECRET) when set, otherwise the key pair the product push
 * already uses. Never logged.
 */
import { normalizeOrder, type RawOrder, type Range, type ShopOrder } from './summary'

/** Only the fields the report reads: no names, e-mails, phones or street addresses. */
export const ORDER_FIELDS = [
  'id', 'number', 'status', 'date_created', 'date_created_gmt', 'total', 'shipping_total', 'discount_total',
  'currency', 'created_via', 'payment_method_title', 'billing.city', 'shipping.city',
  'coupon_lines', 'line_items', 'refunds', 'meta_data',
].join(',')

const PER_PAGE = 100
/** At most this many pages (100 orders each) for one period. */
export const MAX_PAGES = 40
const PARALLEL = 4

function creds() {
  const base = process.env.WOOCOMMERCE_URL
  const key = process.env.WOOCOMMERCE_ORDERS_KEY || process.env.WOOCOMMERCE_CONSUMER_KEY
  const secret = process.env.WOOCOMMERCE_ORDERS_KEY ? process.env.WOOCOMMERCE_ORDERS_SECRET : process.env.WOOCOMMERCE_CONSUMER_SECRET
  return base && key && secret ? { base: base.replace(/\/$/, ''), key, secret } : null
}

export function shopOrdersConfigured(): boolean {
  return creds() !== null
}

/** The shop's admin page of an order, for „Отвори в магазина“. */
export function shopAdminOrderUrl(id: number): string | null {
  const base = process.env.WOOCOMMERCE_URL
  return base ? `${base.replace(/\/$/, '')}/wp-admin/post.php?post=${id}&action=edit` : null
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export type FetchResult = { orders: ShopOrder[]; truncated: boolean }

/**
 * All orders created in the Sofia days of the range. The shop is asked for a
 * day more on each side in UTC (Sofia is UTC+2/+3) and the days are cut exactly
 * afterwards, from each order's own UTC time.
 */
export async function fetchShopOrders(range: Range, fetchImpl: typeof fetch = fetch): Promise<FetchResult> {
  const c = creds()
  if (!c) throw new Error('Магазинът не е настроен (липсват WOOCOMMERCE_URL и ключ)')
  const auth = 'Basic ' + Buffer.from(`${c.key}:${c.secret}`).toString('base64')

  const params = new URLSearchParams({
    after: `${addDays(range.from, -1)}T00:00:00`,
    before: `${addDays(range.to, 1)}T23:59:59`,
    dates_are_gmt: 'true',
    per_page: String(PER_PAGE),
    orderby: 'date',
    order: 'asc',
    _fields: ORDER_FIELDS,
  })

  const page = async (n: number) => {
    const q = new URLSearchParams(params)
    q.set('page', String(n))
    const res = await fetchImpl(`${c.base}/wp-json/wc/v3/orders?${q}`, {
      headers: { Authorization: auth },
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) {
      let detail = ''
      try { detail = ((await res.json()) as { message?: string })?.message || '' } catch { /* not json */ }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Магазинът не пусна ключа (${res.status}). Ключът трябва да има право „Read“.${detail ? ` ${detail}` : ''}`)
      }
      throw new Error(`Магазинът отказа (${res.status})${detail ? `: ${detail}` : ''}`)
    }
    const total = Number(res.headers.get('x-wp-totalpages') || '1')
    const body = (await res.json()) as RawOrder[]
    return { total: Number.isFinite(total) && total > 0 ? total : 1, body: Array.isArray(body) ? body : [] }
  }

  const first = await page(1)
  const raw: RawOrder[] = [...first.body]
  const last = Math.min(first.total, MAX_PAGES)
  for (let n = 2; n <= last; n += PARALLEL) {
    const batch = []
    for (let k = n; k < n + PARALLEL && k <= last; k++) batch.push(page(k))
    for (const r of await Promise.all(batch)) raw.push(...r.body)
  }

  // A page may shift while reading if a new order arrives: keep each id once.
  const seen = new Set<number>()
  const orders: ShopOrder[] = []
  for (const o of raw) {
    if (!o || typeof o.id !== 'number' || seen.has(o.id)) continue
    seen.add(o.id)
    const n = normalizeOrder(o)
    if (n.day >= range.from && n.day <= range.to) orders.push(n)
  }
  return { orders, truncated: first.total > MAX_PAGES }
}
