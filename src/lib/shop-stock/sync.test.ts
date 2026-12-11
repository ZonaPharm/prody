import { beforeEach, describe, expect, it, vi } from 'vitest'

// runShopStockPush: what goes to the shop, what is recorded, and when it does
// nothing at all.

const mocks = vi.hoisted(() => ({
  configured: true,
  shop: [] as any[],
  batch: vi.fn(),
  logAction: vi.fn(),
}))

vi.mock('@/lib/woocommerce', () => ({
  isWooConfigured: () => mocks.configured,
  listShopStock: async () => mocks.shop,
  batchSetStockStatus: mocks.batch,
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { runShopStockPush } from './sync'

function fakeAdmin(opts: { settings: any; products: any[]; free: any[] }) {
  const updates: any[] = []
  const admin = {
    updates,
    rpcCalls: [] as any[],
    from(table: string) {
      const q: any = {}
      for (const m of ['select', 'eq', 'not', 'order']) q[m] = () => q
      if (table === 'shop_stock_settings') {
        q.maybeSingle = async () => ({ data: opts.settings, error: opts.settings ? null : { code: '42P01' } })
        q.update = (row: any) => { updates.push(row); return { eq: async () => ({ error: null }) } }
        return q
      }
      if (table === 'products') {
        q.range = async (from: number) => ({ data: from === 0 ? opts.products : [], error: null })
        return q
      }
      throw new Error(`unexpected table ${table}`)
    },
    async rpc(name: string, args: any) {
      admin.rpcCalls.push({ name, args })
      return { data: opts.free, error: null }
    },
  }
  return admin
}

const settings = (over: any = {}) => ({ auto_enabled: false, reserve: 1, last_run_at: null, last_run_kind: null, last_result: null, ...over })
const shopItem = (id: number, stock_status: string) => ({ id, name: `S${id}`, status: 'publish', type: 'simple', manage_stock: false, stock_status })

describe('runShopStockPush', () => {
  beforeEach(() => {
    mocks.configured = true
    mocks.shop = [shopItem(10, 'instock'), shopItem(11, 'outofstock'), shopItem(12, 'instock')]
    mocks.batch.mockReset()
    mocks.batch.mockImplementation(async (u: any[]) => ({ ok: u.map(x => x.id), failed: [] }))
    mocks.logAction.mockReset()
  })

  const products = [
    { id: 'a', name: 'Витамин C', wp_product_id: 10 },
    { id: 'b', name: 'Магнезий', wp_product_id: 11 },
    { id: 'c', name: 'Цинк', wp_product_id: 12 },
  ]

  it('sends only the changes, from the Office free stock minus the reserve', async () => {
    const admin = fakeAdmin({ settings: settings(), products, free: [
      { product_id: 'a', free: 1 }, // 1 − reserve 1 = 0 → Изчерпан
      { product_id: 'b', free: 5 }, // → Наличен
      { product_id: 'c', free: 3 }, // already Наличен
    ] })
    const out = await runShopStockPush(admin, { kind: 'manual', userId: 'u1', userName: 'Админ' })
    expect(admin.rpcCalls[0]).toEqual({ name: 'office_free_stock', args: { p_product_ids: ['a', 'b', 'c'] } })
    expect(mocks.batch).toHaveBeenCalledWith([
      { id: 10, stock_status: 'outofstock' },
      { id: 11, stock_status: 'instock' },
    ])
    expect(out).toMatchObject({ ok: true, result: { to_instock: 1, to_outofstock: 1, failed: 0 } })
    expect(admin.updates[0]).toMatchObject({ last_run_kind: 'manual', last_result: { to_instock: 1, to_outofstock: 1, failed: 0 } })
    expect(mocks.logAction).toHaveBeenCalledOnce()
    expect(mocks.logAction.mock.calls[0][0]).toMatchObject({ action: 'shop_stock_push', userId: 'u1', status: 'success' })
    expect(mocks.logAction.mock.calls[0][0].details).toContain('Витамин C → Изчерпан')
  })

  it('treats a product the Office does not hold as 0 free', async () => {
    const admin = fakeAdmin({ settings: settings({ reserve: 0 }), products: [products[0]], free: [] })
    await runShopStockPush(admin, { kind: 'manual' })
    expect(mocks.batch).toHaveBeenCalledWith([{ id: 10, stock_status: 'outofstock' }])
  })

  it('does nothing automatic while „Автоматично“ is off', async () => {
    const admin = fakeAdmin({ settings: settings({ auto_enabled: false }), products, free: [] })
    const out = await runShopStockPush(admin, { kind: 'auto' })
    expect(out).toEqual({ ok: false, reason: 'auto_off' })
    expect(mocks.batch).not.toHaveBeenCalled()
    expect(admin.updates).toEqual([])
  })

  it('does nothing before the migration or without the shop keys', async () => {
    expect(await runShopStockPush(fakeAdmin({ settings: null, products, free: [] }), { kind: 'manual' }))
      .toEqual({ ok: false, reason: 'not_ready' })
    mocks.configured = false
    expect(await runShopStockPush(fakeAdmin({ settings: settings(), products, free: [] }), { kind: 'manual' }))
      .toEqual({ ok: false, reason: 'not_configured' })
    expect(mocks.batch).not.toHaveBeenCalled()
  })

  it('writes no log line for an automatic run with nothing to send', async () => {
    const admin = fakeAdmin({ settings: settings({ auto_enabled: true }), products: [products[2]], free: [{ product_id: 'c', free: 3 }] })
    const out = await runShopStockPush(admin, { kind: 'auto' })
    expect(out).toMatchObject({ ok: true, summary: 'Без промени' })
    expect(mocks.batch).not.toHaveBeenCalled()
    expect(mocks.logAction).not.toHaveBeenCalled()
    expect(admin.updates[0]).toMatchObject({ last_run_kind: 'auto' })
  })

  it('records what the shop refused, by name', async () => {
    mocks.batch.mockImplementation(async () => ({ ok: [11], failed: [{ id: 10, error: 'Невалиден ID.' }] }))
    const admin = fakeAdmin({ settings: settings(), products, free: [{ product_id: 'b', free: 5 }, { product_id: 'c', free: 3 }] })
    const out = await runShopStockPush(admin, { kind: 'manual' })
    expect(out).toMatchObject({ ok: true, result: { to_instock: 1, to_outofstock: 0, failed: 1, errors: [{ id: 10, name: 'Витамин C', error: 'Невалиден ID.' }] } })
    expect(mocks.logAction.mock.calls[0][0].status).toBe('failed')
  })
})
