/**
 * Visits to the web shop from Umami (Владимир's own server, 2026-12-11), shown
 * next to the shop's orders on „Развитие“: visits by day, where visitors come
 * from, and so how many of them order. Read only: a log-in, then GET requests.
 *
 * Several sites (Владимир, 2026-12-11: the own products' sites too). The
 * shop's site (UMAMI_WEBSITE_ID, or found by the WooCommerce domain) is set
 * against the orders; of the other sites the Umami account sees, only those
 * the CEO ticked count (table umami_sites, sites-db.ts) — a new one waits.
 *
 * Settings: saved by the CEO in Prody (umami_settings, settings-db.ts), else
 * Vercel env UMAMI_URL, optional UMAMI_WEBSITE_ID, and either UMAMI_API_KEY
 * (an Umami API key, „umami_…“, in newer Umami: Settings → API keys) or
 * UMAMI_USERNAME + UMAMI_PASSWORD (best a view-only Umami user). Never logged.
 *
 * Umami changed its answers between versions: v2 gives stats as
 * `{ visits: { value, prev } }`, newer ones `{ visits: 7, comparison: {…} }`;
 * both are read.
 */
import { sofiaDayTime, type Range } from '@/lib/shop-orders/summary'

export type TrafficRow = { key: string; label: string; visits: number }
export type Traffic = {
  range: Range
  totals: { visitors: number; visits: number; pageviews: number; bounces: number; totaltime: number }
  prevTotals: { visitors: number; visits: number } | null
  byDay: { day: string; visits: number; pageviews: number }[]
  channels: TrafficRow[]
  referrers: TrafficRow[]
  entries: TrafficRow[]
  devices: TrafficRow[]
}

export type Creds = { base: string; websiteId: string; apiKey: string; username: string; password: string }

/** Settings from Vercel env: the fallback when none are saved in Prody (settings-db.ts). */
export function credsFromEnv(): Creds | null {
  return makeCreds({
    url: process.env.UMAMI_URL,
    // The shop's own site in Umami; without it, found by the shop's domain.
    websiteId: process.env.UMAMI_WEBSITE_ID,
    apiKey: process.env.UMAMI_API_KEY,
    username: process.env.UMAMI_USERNAME,
    password: process.env.UMAMI_PASSWORD,
  })
}

/** Settings from any source, complete enough to read. */
export function makeCreds(v: { url?: string | null; websiteId?: string | null; apiKey?: string | null; username?: string | null; password?: string | null }): Creds | null {
  const base = (v.url || '').trim()
  const apiKey = (v.apiKey || '').trim()
  const username = (v.username || '').trim()
  const password = v.password || ''
  if (!base || !(apiKey || (username && password))) return null
  return { base: base.replace(/\/$/, ''), websiteId: (v.websiteId || '').trim(), apiKey, username, password }
}

// ── pure helpers ────────────────────────────────────────────────────────────

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The UTC instant (ms) when a Sofia calendar day starts. */
export function sofiaStartMs(iso: string): number {
  const guess = Date.parse(`${iso}T00:00:00Z`)
  const local = new Date(guess).toLocaleString('sv-SE', { timeZone: 'Europe/Sofia' }).replace(' ', 'T')
  const offset = Date.parse(`${local}Z`) - guess
  return guess - offset
}

/** startAt/endAt for Umami: from the first ms of `from` to the last ms of `to`, Sofia time. */
export function rangeMs(r: Range): { startAt: number; endAt: number } {
  return { startAt: sofiaStartMs(r.from), endAt: sofiaStartMs(addDays(r.to, 1)) - 1 }
}

const num = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (v && typeof v === 'object' && 'value' in v) return num((v as { value: unknown }).value)
  const n = parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}

/** Stats in either Umami shape. */
export function readStats(raw: unknown): Traffic['totals'] {
  const s = (raw || {}) as Record<string, unknown>
  return { visitors: num(s.visitors), visits: num(s.visits), pageviews: num(s.pageviews), bounces: num(s.bounces), totaltime: num(s.totaltime) }
}

/** A bucket's Sofia day: local „2026-12-01 00:00:00“ as is, a UTC ISO time converted. */
export function bucketDay(x: string): string {
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(x)) return sofiaDayTime(x).day
  return x.slice(0, 10)
}

/** Visits (sessions) and pageviews for every day of the range, empty days as 0. */
export function readDays(raw: unknown, r: Range): Traffic['byDay'] {
  const p = (raw || {}) as { pageviews?: { x: string; y: number }[]; sessions?: { x: string; y: number }[] }
  const days = new Map<string, { day: string; visits: number; pageviews: number }>()
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.set(d, { day: d, visits: 0, pageviews: 0 })
  for (const pt of p.sessions || []) { const d = days.get(bucketDay(String(pt.x))); if (d) d.visits += num(pt.y) }
  for (const pt of p.pageviews || []) { const d = days.get(bucketDay(String(pt.x))); if (d) d.pageviews += num(pt.y) }
  return [...days.values()]
}

const CHANNEL: Record<string, string> = {
  direct: 'Директно',
  referral: 'Препратка от сайт',
  organicSearch: 'Търсачка',
  organicSocial: 'Социални мрежи',
  organicVideo: 'Видео',
  organicShopping: 'Пазаруване',
  paidAds: 'Платена реклама',
  paidSearch: 'Платена реклама · търсачка',
  paidSocial: 'Платена реклама · соц. мрежи',
  paidVideo: 'Платена реклама · видео',
  paidShopping: 'Платена реклама · пазаруване',
  email: 'Имейл',
  sms: 'SMS',
}

const DEVICE: Record<string, string> = { mobile: 'Телефон', desktop: 'Компютър', laptop: 'Лаптоп', tablet: 'Таблет' }

export function readRows(raw: unknown, kind: 'channel' | 'referrer' | 'entry' | 'device'): TrafficRow[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((r: { x?: unknown; y?: unknown }) => {
      const x = r?.x == null ? '' : String(r.x)
      const label = kind === 'channel' ? (CHANNEL[x] || x || 'Неизвестно')
        : kind === 'device' ? (DEVICE[x] || x || 'Неизвестно')
          : kind === 'referrer' ? (x || 'Директно / без препратка')
            : (x || '/')
      return { key: x || '—', label, visits: num(r?.y) }
    })
    .filter(r => r.visits > 0)
    .sort((a, b) => b.visits - a.visits)
}

// ── reading ─────────────────────────────────────────────────────────────────

let cached: { token: string; until: number; who: string } | null = null

async function token(c: Creds, f: typeof fetch, fresh = false): Promise<string> {
  const who = `${c.base}|${c.username}`
  if (!fresh && cached && cached.who === who && cached.until > Date.now()) return cached.token
  const res = await f(`${c.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: c.username, password: c.password }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(res.status === 401 ? 'Umami не прие потребителя или паролата' : `Umami отказа входа (${res.status})`)
  const body = (await res.json()) as { token?: string }
  if (!body.token) throw new Error('Umami не върна достъп')
  cached = { token: body.token, until: Date.now() + 50 * 60 * 1000, who }
  return body.token
}

/** For tests. */
export function forgetUmamiToken() { cached = null }

export type Site = { id: string; name: string; domain: string }
export type SiteSum = Site & { visits: number; visitors: number; pageviews: number; prevVisits: number | null }

type Get = (path: string, params?: Record<string, string | number>) => Promise<unknown>

/** A signed-in reader of the Umami API (GET only). */
async function client(c: Creds, f: typeof fetch): Promise<Get> {
  // An API key goes as is (as a bearer token, and in Umami Cloud's own header); no log-in.
  let t = c.apiKey || await token(c, f)
  const get = async (path: string, params: Record<string, string | number> = {}, retried = false): Promise<unknown> => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    const res = await f(`${c.base}/api${path}${q.size ? `?${q}` : ''}`, {
      headers: c.apiKey ? { Authorization: `Bearer ${t}`, 'x-umami-api-key': c.apiKey } : { Authorization: `Bearer ${t}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    })
    if (res.status === 401 && c.apiKey) throw new Error('Umami не прие ключа (UMAMI_API_KEY)')
    if (res.status === 401 && !retried) { t = await token(c, f, true); return get(path, params, true) }
    if (!res.ok) throw new Error(res.status === 404 ? 'Umami не намери сайта' : `Umami отказа (${res.status})`)
    return res.json()
  }
  return get
}

/** The list of websites in either Umami shape: an array, or { data: [...] }. */
export function readSites(raw: unknown): Site[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: unknown[] }).data : []
  return list
    .map(w => w as { id?: unknown; websiteId?: unknown; name?: unknown; domain?: unknown })
    .map(w => ({ id: String(w.id ?? w.websiteId ?? ''), name: String(w.name ?? w.domain ?? ''), domain: String(w.domain ?? '') }))
    .filter(w => w.id)
}

const hostOf = (u: string) => {
  try { return new URL(u.includes('://') ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase() } catch { return '' }
}

/** The shop's site: the set id, else the one whose domain is the shop's. */
export function pickShopSite(sites: Site[], websiteId: string, shopUrl: string | undefined): string {
  if (websiteId) return websiteId
  const host = shopUrl ? hostOf(shopUrl) : ''
  return (host && sites.find(s => hostOf(s.domain) === host)?.id) || ''
}

async function sitesOf(c: Creds, get: Get): Promise<Site[]> {
  let all: Site[] = []
  try {
    all = readSites(await get('/websites', { pageSize: 200 }))
  } catch (e) {
    // Without the list, the shop's site set by id still works.
    if (!c.websiteId) throw e
  }
  if (c.websiteId && !all.some(s => s.id === c.websiteId)) all.push({ id: c.websiteId, name: c.websiteId, domain: '' })
  return all
}

/** Which of the other sites count: decided by the caller (the CEO's ticks). */
export type Chooser = (sites: Site[], shopId: string) => Promise<Set<string>>

async function traffic(get: Get, websiteId: string, r: Range, prev: Range | null): Promise<Traffic> {
  const site = `/websites/${encodeURIComponent(websiteId)}`
  const ms = rangeMs(r)
  const base = { ...ms, timezone: 'Europe/Sofia' }
  // Stats and days must come; the lists are extras (older Umami lacks some types).
  const [stats, days] = await Promise.all([get(`${site}/stats`, ms), get(`${site}/pageviews`, { ...base, unit: 'day' })])
  const extra = await Promise.allSettled([
    get(`${site}/metrics`, { ...base, type: 'channel', limit: 20 }),
    get(`${site}/metrics`, { ...base, type: 'referrer', limit: 20 }),
    get(`${site}/metrics`, { ...base, type: 'entry', limit: 20 }),
    get(`${site}/metrics`, { ...base, type: 'device', limit: 10 }),
    prev ? get(`${site}/stats`, rangeMs(prev)) : Promise.resolve(null),
  ])
  const ok = (i: number) => (extra[i].status === 'fulfilled' ? (extra[i] as PromiseFulfilledResult<unknown>).value : null)
  const prevStats = ok(4)

  return {
    range: r,
    totals: readStats(stats),
    prevTotals: prevStats ? (({ visitors, visits }) => ({ visitors, visits }))(readStats(prevStats)) : null,
    byDay: readDays(days, r),
    channels: readRows(ok(0), 'channel'),
    referrers: readRows(ok(1), 'referrer'),
    entries: readRows(ok(2), 'entry'),
    devices: readRows(ok(3), 'device'),
  }
}

export type TrafficOverview = {
  /** The shop's own site, set against the orders; null when it is not found. */
  shop: (Traffic & { site: Site }) | null
  /** The other sites that count, most visited first, with the period before. */
  others: SiteSum[]
  othersError: string | null
  /** Every site the Umami account sees, and which one is the shop's. */
  sites: Site[]
  shopId: string
}

/** The shop's site in full and the visits of the other sites that count. */
export async function fetchTrafficOverview(c: Creds, r: Range, prev: Range | null, choose: Chooser, f: typeof fetch = fetch): Promise<TrafficOverview> {
  const get = await client(c, f)
  const sites = await sitesOf(c, get)
  const shopId = pickShopSite(sites, c.websiteId, process.env.WOOCOMMERCE_URL)
  const shopSite = sites.find(s => s.id === shopId) || null
  const counted = await choose(sites, shopId)

  const others = sites.filter(s => s.id !== shopId && counted.has(s.id))
  const [shop, sums] = await Promise.all([
    shopSite ? traffic(get, shopSite.id, r, prev).then(t => ({ ...t, site: shopSite })) : Promise.resolve(null),
    Promise.allSettled(others.map(async (s): Promise<SiteSum> => {
      const path = `/websites/${encodeURIComponent(s.id)}/stats`
      const [cur, before] = await Promise.all([get(path, rangeMs(r)), prev ? get(path, rangeMs(prev)).catch(() => null) : Promise.resolve(null)])
      const t = readStats(cur)
      return { ...s, visits: t.visits, visitors: t.visitors, pageviews: t.pageviews, prevVisits: before ? readStats(before).visits : null }
    })),
  ])
  const failed = sums.filter(x => x.status === 'rejected').length
  return {
    shop,
    others: sums.flatMap(x => (x.status === 'fulfilled' ? [x.value] : [])).sort((a, b) => b.visits - a.visits),
    othersError: failed ? `${failed} от сайтовете не се прочетоха` : null,
    sites,
    shopId,
  }
}

/** One site in full (a drill-down from the list), only the shop's or one that counts. */
export async function fetchSiteTraffic(c: Creds, siteId: string, r: Range, prev: Range | null, choose: Chooser, f: typeof fetch = fetch): Promise<Traffic & { site: Site }> {
  const get = await client(c, f)
  const sites = await sitesOf(c, get)
  const shopId = pickShopSite(sites, c.websiteId, process.env.WOOCOMMERCE_URL)
  const site = sites.find(s => s.id === siteId)
  if (!site || (site.id !== shopId && !(await choose(sites, shopId)).has(site.id))) throw new Error('Този сайт не се брои')
  return { ...(await traffic(get, site.id, r, prev)), site }
}
