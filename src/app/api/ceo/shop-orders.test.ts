import { beforeEach, describe, expect, it, vi } from 'vitest'

// The web shop's orders are the CEO's alone; an admin gets nothing and the shop is not asked.

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  fetchShopOrders: vi.fn(),
  configured: true,
  settings: null as null | Record<string, unknown>,
  writes: [] as unknown[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
    from: () => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq']) q[m] = () => q
      q.single = () => Promise.resolve({ data: mocks.profile })
      return q
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'order']) q[m] = () => q
      q.maybeSingle = () => Promise.resolve({ data: t === 'umami_settings' ? mocks.settings : null, error: null })
      q.upsert = (row: unknown) => { mocks.writes.push([t, row]); return Promise.resolve({ error: null }) }
      q.update = (row: unknown) => { mocks.writes.push([t, row]); return { eq: () => ({ select: () => Promise.resolve({ data: [{ website_id: 'x' }], error: null }) }) } }
      return q
    },
  }),
}))
vi.mock('@/lib/audit', () => ({ logAction: async () => {} }))
vi.mock('@/lib/date-utils', () => ({ sofiaToday: () => '2026-12-11' }))
vi.mock('@/lib/shop-orders/fetch', () => ({
  fetchShopOrders: mocks.fetchShopOrders,
  shopOrdersConfigured: () => mocks.configured,
  shopAdminOrderUrl: (id: number) => `https://shop.test/wp-admin/post.php?post=${id}&action=edit`,
}))

import { GET } from './shop-orders/route'
import { normalizeOrder } from '@/lib/shop-orders/summary'

const ADMIN = { role: 'admin', roles: ['admin'] }
const CEO = { role: 'admin', roles: ['ceo', 'admin'] }
const get = (q: string) => GET(new Request(`http://x/api/ceo/shop-orders?${q}`))

describe('GET /api/ceo/shop-orders', () => {
  beforeEach(() => { mocks.fetchShopOrders.mockReset(); mocks.configured = true })

  it('an admin gets 403 and the shop is not asked', async () => {
    mocks.profile = ADMIN
    expect((await get('from=2026-12-01&to=2026-12-11')).status).toBe(403)
    expect(mocks.fetchShopOrders).not.toHaveBeenCalled()
  })

  it('checks the period', async () => {
    mocks.profile = CEO
    expect((await get('from=2026-12-10&to=2026-12-01')).status).toBe(400)
    expect((await get('from=2026-12-20&to=2026-12-21')).status).toBe(400)
  })

  it('says when the shop is not connected', async () => {
    mocks.profile = CEO
    mocks.configured = false
    const r = await get('from=2026-12-01&to=2026-12-11')
    expect(await r.json()).toEqual({ configured: false })
  })

  it('sums the period and compares with the one before', async () => {
    mocks.profile = CEO
    const o = (id: number, gmt: string, total: string) => normalizeOrder({ id, status: 'completed', date_created_gmt: gmt, total })
    mocks.fetchShopOrders.mockImplementation(async (r: { from: string }) => r.from === '2026-12-01'
      ? { orders: [o(1, '2026-12-02T10:00:00', '30'), o(2, '2026-12-05T10:00:00', '20')], truncated: false }
      : { orders: [o(3, '2026-11-02T10:00:00', '25')], truncated: false })
    const r = await get('from=2026-12-01&to=2026-12-11')
    expect(r.status).toBe(200)
    const d = await r.json()
    expect(d.summary.totals).toMatchObject({ orders: 2, value: 50 })
    expect(d.prev).toEqual({ from: '2026-11-01', to: '2026-11-11' })
    expect(d.prevTotals).toEqual({ orders: 1, value: 25 })
    expect(d.orders).toHaveLength(2)
    expect(d.adminUrl).toBe('https://shop.test/wp-admin/post.php?post={id}&action=edit')
  })

  it('a shop that refuses gives a clear error; a failed comparison only hides it', async () => {
    mocks.profile = CEO
    mocks.fetchShopOrders.mockRejectedValueOnce(new Error('Магазинът отказа (500)')).mockResolvedValueOnce({ orders: [], truncated: false })
    const bad = await get('from=2026-12-01&to=2026-12-11')
    expect(bad.status).toBe(502)
    expect((await bad.json()).error).toBe('Магазинът отказа (500)')

    mocks.fetchShopOrders.mockReset()
    mocks.fetchShopOrders.mockResolvedValueOnce({ orders: [], truncated: false }).mockRejectedValueOnce(new Error('x'))
    const ok = await get('from=2026-12-01&to=2026-12-11')
    expect(ok.status).toBe(200)
    expect((await ok.json()).prevTotals).toBeNull()
  })
})

describe('GET /api/ceo/site-traffic', () => {
  it('an admin gets 403', async () => {
    mocks.profile = ADMIN
    const { GET: traffic } = await import('./site-traffic/route')
    expect((await traffic(new Request('http://x/api/ceo/site-traffic?from=2026-12-01&to=2026-12-11'))).status).toBe(403)
  })
  it('says when Umami is not connected', async () => {
    mocks.profile = CEO
    mocks.settings = null
    delete process.env.UMAMI_URL
    const { GET: traffic } = await import('./site-traffic/route')
    expect(await (await traffic(new Request('http://x/api/ceo/site-traffic?from=2026-12-01&to=2026-12-11'))).json()).toEqual({ configured: false })
  })
})

describe('Umami settings and site ticks', () => {
  beforeEach(() => { mocks.writes = [] })

  it('an admin can neither read nor change them', async () => {
    mocks.profile = ADMIN
    const settings = await import('./umami-settings/route')
    const traffic = await import('./site-traffic/route')
    expect((await settings.GET()).status).toBe(403)
    expect((await settings.PUT(new Request('http://x', { method: 'PUT', body: '{"url":"https://a.bg"}' }))).status).toBe(403)
    expect((await traffic.PUT(new Request('http://x', { method: 'PUT', body: '{"id":"x","included":true}' }))).status).toBe(403)
    expect(mocks.writes).toEqual([])
  })

  it('the CEO reads them without the password and saves a new one', async () => {
    mocks.profile = CEO
    mocks.settings = { url: 'https://analytics.test', username: 'u', password: 'secret', api_key: null, website_id: null }
    const settings = await import('./umami-settings/route')
    const got = await (await settings.GET()).json()
    expect(JSON.stringify(got)).not.toContain('secret')
    expect(got).toMatchObject({ url: 'https://analytics.test', password_set: true })
    const put = await settings.PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ username: 'v', password: 'new' }) }))
    expect(put.status).toBe(200)
    expect(JSON.stringify(await put.json())).not.toContain('secret')
    expect(mocks.writes[0]).toMatchObject(['umami_settings', { id: true, username: 'v', password: 'new' }])
  })

  it('the CEO ticks a site', async () => {
    mocks.profile = CEO
    const traffic = await import('./site-traffic/route')
    expect((await traffic.PUT(new Request('http://x', { method: 'PUT', body: '{"id":"x","included":true}' }))).status).toBe(200)
    expect(mocks.writes[0]).toMatchObject(['umami_sites', { included: true, decided_by: 'me' }])
    expect((await traffic.PUT(new Request('http://x', { method: 'PUT', body: '{"id":""}' }))).status).toBe(400)
  })
})
