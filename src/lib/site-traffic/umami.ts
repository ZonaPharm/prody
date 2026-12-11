/**
 * Visits to the web shop from Umami (Владимир's own server, 2026-12-11), shown
 * next to the shop's orders on „Развитие“: visits by day, where visitors come
 * from, and so how many of them order. Read only: a log-in, then GET requests.
 *
 * Env: UMAMI_URL, UMAMI_WEBSITE_ID and either UMAMI_API_KEY (an Umami API key,
 * „umami_…“, in newer Umami: Settings → API keys) or UMAMI_USERNAME +
 * UMAMI_PASSWORD (best a view-only Umami user). Never logged.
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

type Creds = { base: string; websiteId: string; apiKey: string; username: string; password: string }

function creds(): Creds | null {
  const base = process.env.UMAMI_URL
  const websiteId = process.env.UMAMI_WEBSITE_ID
  const apiKey = process.env.UMAMI_API_KEY || ''
  const username = process.env.UMAMI_USERNAME || ''
  const password = process.env.UMAMI_PASSWORD || ''
  if (!base || !websiteId || !(apiKey || (username && password))) return null
  return { base: base.replace(/\/$/, ''), websiteId, apiKey, username, password }
}

export function umamiConfigured(): boolean {
  return creds() !== null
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

export async function fetchTraffic(r: Range, prev: Range | null, f: typeof fetch = fetch): Promise<Traffic> {
  const c = creds()
  if (!c) throw new Error('Umami не е настроен')
  // An API key goes as is (as a bearer token, and in Umami Cloud's own header); no log-in.
  let t = c.apiKey || await token(c, f)

  const get = async (path: string, params: Record<string, string | number>, retried = false): Promise<unknown> => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    const res = await f(`${c.base}/api/websites/${encodeURIComponent(c.websiteId)}${path}?${q}`, {
      headers: c.apiKey ? { Authorization: `Bearer ${t}`, 'x-umami-api-key': c.apiKey } : { Authorization: `Bearer ${t}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    })
    if (res.status === 401 && c.apiKey) throw new Error('Umami не прие ключа (UMAMI_API_KEY)')
    if (res.status === 401 && !retried) { t = await token(c, f, true); return get(path, params, true) }
    if (!res.ok) throw new Error(res.status === 404 ? 'Umami не намери сайта (провери UMAMI_WEBSITE_ID)' : `Umami отказа (${res.status})`)
    return res.json()
  }

  const ms = rangeMs(r)
  const base = { ...ms, timezone: 'Europe/Sofia' }
  // Stats and days must come; the lists are extras (older Umami lacks some types).
  const [stats, days] = await Promise.all([get('/stats', ms), get('/pageviews', { ...base, unit: 'day' })])
  const extra = await Promise.allSettled([
    get('/metrics', { ...base, type: 'channel', limit: 20 }),
    get('/metrics', { ...base, type: 'referrer', limit: 20 }),
    get('/metrics', { ...base, type: 'entry', limit: 20 }),
    get('/metrics', { ...base, type: 'device', limit: 10 }),
    prev ? get('/stats', rangeMs(prev)) : Promise.resolve(null),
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
