import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchShopOrders, shopAdminOrderUrl, shopOrdersConfigured } from './fetch'

const env = { ...process.env }
const raw = (id: number, gmt: string) => ({ id, number: String(id), status: 'completed', date_created_gmt: gmt, total: '10', meta_data: [] })
const reply = (body: unknown, pages = 1, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'x-wp-totalpages': String(pages) } })

describe('fetchShopOrders', () => {
  beforeEach(() => {
    process.env.WOOCOMMERCE_URL = 'https://shop.test/'
    process.env.WOOCOMMERCE_CONSUMER_KEY = 'ck_push'
    process.env.WOOCOMMERCE_CONSUMER_SECRET = 'cs_push'
    delete process.env.WOOCOMMERCE_ORDERS_KEY
    delete process.env.WOOCOMMERCE_ORDERS_SECRET
  })
  afterEach(() => { process.env = { ...env } })

  it('is not configured without the URL', () => {
    delete process.env.WOOCOMMERCE_URL
    expect(shopOrdersConfigured()).toBe(false)
    expect(shopAdminOrderUrl(5)).toBeNull()
  })

  it('reads only (GET), asks a day more on each side, cuts to the Sofia days and reads every page', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      const page = new URL(url).searchParams.get('page')
      if (page === '1') return reply([raw(1, '2026-11-30T21:59:00'), raw(2, '2026-11-30T22:30:00')], 3)
      if (page === '2') return reply([raw(3, '2026-12-02T10:00:00'), raw(2, '2026-11-30T22:30:00')], 3)
      return reply([raw(4, '2026-12-02T22:30:00')], 3)
    })
    const r = await fetchShopOrders({ from: '2026-12-01', to: '2026-12-02' }, f as unknown as typeof fetch)

    // 21:59 UTC on 30.11 = 23:59 Sofia on 30.11: out. 22:30 UTC on 2.12 = 3.12 Sofia: out. Id 2 once.
    expect(r.orders.map(o => o.id)).toEqual([2, 3])
    expect(r.truncated).toBe(false)
    expect(calls).toHaveLength(3)
    const q = new URL(calls[0].url).searchParams
    expect(calls[0].url.startsWith('https://shop.test/wp-json/wc/v3/orders?')).toBe(true)
    expect(q.get('after')).toBe('2026-11-30T00:00:00')
    expect(q.get('before')).toBe('2026-12-03T23:59:59')
    expect(q.get('dates_are_gmt')).toBe('true')
    expect(q.get('_fields')).not.toMatch(/billing(,|$)|email|first_name|phone|address/)
    for (const c of calls) expect(c.init.method ?? 'GET').toBe('GET')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Basic ' + Buffer.from('ck_push:cs_push').toString('base64'))
  })

  it('prefers the read-only key pair when set', async () => {
    process.env.WOOCOMMERCE_ORDERS_KEY = 'ck_read'
    process.env.WOOCOMMERCE_ORDERS_SECRET = 'cs_read'
    const f = vi.fn(async () => reply([]))
    await fetchShopOrders({ from: '2026-12-01', to: '2026-12-01' }, f as unknown as typeof fetch)
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>).Authorization).toBe('Basic ' + Buffer.from('ck_read:cs_read').toString('base64'))
  })

  it('says plainly when the key is refused', async () => {
    const f = vi.fn(async () => reply({ message: 'Sorry, you cannot list resources.' }, 1, 401))
    await expect(fetchShopOrders({ from: '2026-12-01', to: '2026-12-01' }, f as unknown as typeof fetch)).rejects.toThrow(/право „Read“/)
  })

  it('stops at the page limit and says so', async () => {
    const f = vi.fn(async () => reply([], 99))
    const r = await fetchShopOrders({ from: '2026-12-01', to: '2026-12-01' }, f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(40)
    expect(r.truncated).toBe(true)
  })
})
