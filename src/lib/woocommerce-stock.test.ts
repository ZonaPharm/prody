import { beforeEach, describe, expect, it, vi } from 'vitest'

// The two WooCommerce calls behind „Наличности към сайта“. The URL and keys are
// read when the module loads, so each test imports it fresh.

async function load() {
  vi.resetModules()
  vi.stubEnv('WOOCOMMERCE_URL', 'https://shop.example/')
  vi.stubEnv('WOOCOMMERCE_CONSUMER_KEY', 'ck')
  vi.stubEnv('WOOCOMMERCE_CONSUMER_SECRET', 'cs')
  return import('./woocommerce')
}

const json = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': 'application/json', ...init.headers } })

describe('listShopStock', () => {
  beforeEach(() => vi.unstubAllEnvs())

  it('reads every page and only the stock fields', async () => {
    const { listShopStock } = await load()
    const page1 = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: `P${i + 1}`, status: 'publish', type: 'simple', manage_stock: false, stock_status: 'instock' }))
    const page2 = [{ id: 101, name: 'Last', status: 'draft', type: 'variable', manage_stock: null, stock_status: 'outofstock' }]
    const calls: string[] = []
    const fetchImpl = vi.fn(async (url: any) => {
      calls.push(String(url))
      return String(url).includes('page=1&') ? json(page1, { headers: { 'x-wp-totalpages': '2' } }) : json(page2, { headers: { 'x-wp-totalpages': '2' } })
    })
    const items = await listShopStock(fetchImpl as any)
    expect(items).toHaveLength(101)
    expect(items[100]).toEqual({ id: 101, name: 'Last', status: 'draft', type: 'variable', manage_stock: null, stock_status: 'outofstock' })
    expect(calls[0]).toContain('https://shop.example/wp-json/wc/v3/products?status=any&per_page=100&page=1')
    expect(calls[0]).toContain('_fields=id,name,status,type,manage_stock,stock_status')
    expect(calls).toHaveLength(2)
  })

  it('fails loudly when the shop refuses', async () => {
    const { listShopStock } = await load()
    const fetchImpl = vi.fn(async () => json({ code: 'woocommerce_rest_cannot_view', message: 'Няма права' }, { status: 401 }))
    await expect(listShopStock(fetchImpl as any)).rejects.toThrow('WooCommerce отказа (401): Няма права')
  })
})

describe('batchSetStockStatus', () => {
  beforeEach(() => vi.unstubAllEnvs())

  it('sends only id and stock_status, 100 at a time', async () => {
    const { batchSetStockStatus } = await load()
    const updates = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, stock_status: 'outofstock' as const }))
    const bodies: any[] = []
    const fetchImpl = vi.fn(async (_url: any, init: any) => {
      const body = JSON.parse(init.body)
      bodies.push(body)
      return json({ update: body.update.map((u: any) => ({ id: u.id, stock_status: u.stock_status, name: 'x' })) })
    })
    const r = await batchSetStockStatus(updates, fetchImpl as any)
    expect(bodies.map(b => b.update.length)).toEqual([100, 50])
    expect(Object.keys(bodies[0].update[0]).sort()).toEqual(['id', 'stock_status'])
    expect(Object.keys(bodies[0])).toEqual(['update'])
    expect(r.ok).toHaveLength(150)
    expect(r.failed).toEqual([])
  })

  it('reports an item the shop refused and one it did not answer for', async () => {
    const { batchSetStockStatus } = await load()
    const fetchImpl = vi.fn(async () => json({ update: [
      { id: 1, stock_status: 'instock' },
      { id: 2, error: { code: 'woocommerce_rest_product_invalid_id', message: 'Невалиден ID.' } },
    ] }))
    const r = await batchSetStockStatus([
      { id: 1, stock_status: 'instock' }, { id: 2, stock_status: 'instock' }, { id: 3, stock_status: 'instock' },
    ], fetchImpl as any)
    expect(r.ok).toEqual([1])
    expect(r.failed.map(f => f.id)).toEqual([2, 3])
    expect(r.failed[0].error).toBe('Невалиден ID.')
  })

  it('marks a whole refused batch failed and still sends the next one', async () => {
    const { batchSetStockStatus } = await load()
    let n = 0
    const fetchImpl = vi.fn(async (_url: any, init: any) => {
      n++
      if (n === 1) return json({ message: 'Грешка' }, { status: 500 })
      const body = JSON.parse(init.body)
      return json({ update: body.update })
    })
    const updates = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, stock_status: 'instock' as const }))
    const r = await batchSetStockStatus(updates, fetchImpl as any)
    expect(r.failed).toHaveLength(100)
    expect(r.ok).toEqual([101])
  })

  it('counts it failed when the shop kept another status', async () => {
    const { batchSetStockStatus } = await load()
    const fetchImpl = vi.fn(async () => json({ update: [{ id: 1, stock_status: 'instock' }] }))
    const r = await batchSetStockStatus([{ id: 1, stock_status: 'outofstock' }], fetchImpl as any)
    expect(r.failed).toEqual([{ id: 1, error: 'Сайтът го остави „instock“' }])
  })
})
