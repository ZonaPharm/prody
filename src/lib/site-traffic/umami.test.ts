import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bucketDay, fetchTraffic, forgetUmamiToken, rangeMs, readDays, readRows, readStats, sofiaStartMs, umamiConfigured } from './umami'

const env = { ...process.env }

describe('Umami helpers', () => {
  it('Sofia day starts at 22:00 UTC in winter and 21:00 UTC in summer', () => {
    expect(new Date(sofiaStartMs('2026-12-01')).toISOString()).toBe('2026-11-30T22:00:00.000Z')
    expect(new Date(sofiaStartMs('2026-07-01')).toISOString()).toBe('2026-06-30T21:00:00.000Z')
    const r = rangeMs({ from: '2026-12-01', to: '2026-12-02' })
    expect(new Date(r.endAt).toISOString()).toBe('2026-12-02T21:59:59.999Z')
  })

  it('reads stats from old and new Umami', () => {
    expect(readStats({ visits: { value: 7, prev: 3 }, visitors: { value: 5 }, pageviews: { value: 20 }, bounces: { value: 2 }, totaltime: { value: 100 } }))
      .toEqual({ visits: 7, visitors: 5, pageviews: 20, bounces: 2, totaltime: 100 })
    expect(readStats({ visits: 7, visitors: 5, pageviews: 20, bounces: 2, totaltime: 100, comparison: { visits: 1 } }))
      .toEqual({ visits: 7, visitors: 5, pageviews: 20, bounces: 2, totaltime: 100 })
  })

  it('puts buckets on Sofia days and fills empty days', () => {
    expect(bucketDay('2026-12-01 00:00:00')).toBe('2026-12-01')
    expect(bucketDay('2026-11-30T22:00:00Z')).toBe('2026-12-01')
    expect(readDays({ sessions: [{ x: '2026-12-01 00:00:00', y: 4 }], pageviews: [{ x: '2026-12-01 00:00:00', y: 9 }, { x: '2026-12-05 00:00:00', y: 1 }] },
      { from: '2026-12-01', to: '2026-12-02' })).toEqual([
      { day: '2026-12-01', visits: 4, pageviews: 9 },
      { day: '2026-12-02', visits: 0, pageviews: 0 },
    ])
  })

  it('names channels and devices in Bulgarian, largest first', () => {
    expect(readRows([{ x: 'direct', y: 2 }, { x: 'organicSearch', y: 5 }, { x: 'paidSocial', y: 0 }], 'channel'))
      .toEqual([{ key: 'organicSearch', label: 'Търсачка', visits: 5 }, { key: 'direct', label: 'Директно', visits: 2 }])
    expect(readRows([{ x: 'mobile', y: 3 }], 'device')[0].label).toBe('Телефон')
    expect(readRows({ error: 1 }, 'referrer')).toEqual([])
  })
})

describe('fetchTraffic', () => {
  beforeEach(() => {
    forgetUmamiToken()
    process.env.UMAMI_URL = 'https://umami.test/'
    process.env.UMAMI_WEBSITE_ID = 'site-1'
    process.env.UMAMI_USERNAME = 'viewer'
    process.env.UMAMI_PASSWORD = 'pw'
    delete process.env.UMAMI_API_KEY
  })
  afterEach(() => { process.env = { ...env } })

  it('is not configured without a key or the full log-in', () => {
    delete process.env.UMAMI_API_KEY
    delete process.env.UMAMI_PASSWORD
    expect(umamiConfigured()).toBe(false)
  })

  it('logs in once, reads with GET only, and survives a missing list type', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      const u = new URL(url)
      if (u.pathname === '/api/auth/login') return Response.json({ token: 'tok' })
      if (u.pathname.endsWith('/stats')) return Response.json({ visits: 10, visitors: 8, pageviews: 30, bounces: 4, totaltime: 500 })
      if (u.pathname.endsWith('/pageviews')) return Response.json({ sessions: [{ x: '2026-12-01 00:00:00', y: 10 }], pageviews: [] })
      if (u.searchParams.get('type') === 'channel') return new Response('bad type', { status: 400 })
      return Response.json([{ x: 'google.com', y: 6 }])
    })
    const t = await fetchTraffic({ from: '2026-12-01', to: '2026-12-01' }, { from: '2026-11-30', to: '2026-11-30' }, f as unknown as typeof fetch)
    expect(t.totals.visits).toBe(10)
    expect(t.prevTotals).toEqual({ visitors: 8, visits: 10 })
    expect(t.byDay).toEqual([{ day: '2026-12-01', visits: 10, pageviews: 0 }])
    expect(t.channels).toEqual([])
    expect(t.referrers[0]).toEqual({ key: 'google.com', label: 'google.com', visits: 6 })
    expect(calls.filter(c => c.url.endsWith('/api/auth/login'))).toHaveLength(1)
    for (const c of calls.slice(1)) {
      expect(c.init.method ?? 'GET').toBe('GET')
      expect((c.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
      expect(c.url.startsWith('https://umami.test/api/websites/site-1/')).toBe(true)
    }
  })

  it('with an API key: no log-in, the key goes as bearer and in x-umami-api-key', async () => {
    process.env.UMAMI_API_KEY = 'umami_key'
    delete process.env.UMAMI_USERNAME
    delete process.env.UMAMI_PASSWORD
    expect(umamiConfigured()).toBe(true)
    const urls: string[] = []
    const f = vi.fn(async (url: string, init: RequestInit) => {
      urls.push(url)
      const h = init.headers as Record<string, string>
      expect(h.Authorization).toBe('Bearer umami_key')
      expect(h['x-umami-api-key']).toBe('umami_key')
      return new URL(url).pathname.endsWith('/pageviews') ? Response.json({ sessions: [], pageviews: [] }) : Response.json({ visits: 3 })
    })
    const t = await fetchTraffic({ from: '2026-12-01', to: '2026-12-01' }, null, f as unknown as typeof fetch)
    expect(t.totals.visits).toBe(3)
    expect(urls.some(u => u.includes('/api/auth/login'))).toBe(false)
  })

  it('a refused API key says so', async () => {
    process.env.UMAMI_API_KEY = 'bad'
    const f = vi.fn(async () => new Response('no', { status: 401 }))
    await expect(fetchTraffic({ from: '2026-12-01', to: '2026-12-01' }, null, f as unknown as typeof fetch)).rejects.toThrow(/UMAMI_API_KEY/)
  })

  it('a refused log-in says so', async () => {
    const f = vi.fn(async () => new Response('no', { status: 401 }))
    await expect(fetchTraffic({ from: '2026-12-01', to: '2026-12-01' }, null, f as unknown as typeof fetch)).rejects.toThrow(/паролата/)
  })
})
