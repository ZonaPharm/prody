import { beforeEach, describe, expect, it, vi } from 'vitest'

// Настройки → Онлайн магазин: who may look and send, and that „Автоматично“
// cannot be the first write to the live shop.

const mocks = vi.hoisted(() => ({
  gateOk: true,
  settings: null as any,
  updates: [] as any[],
  push: vi.fn(),
  build: vi.fn(),
  logAction: vi.fn(),
}))

vi.mock('@/lib/errors/admin-gate', () => ({
  activeAdminGate: async () => mocks.gateOk
    ? { ok: true, profile: { id: 'u1', display_name: 'Админ' } }
    : { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) },
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({ update: (row: any) => { mocks.updates.push(row); return { eq: async () => ({ error: null }) } } }),
  }),
}))
vi.mock('@/lib/woocommerce', () => ({ isWooConfigured: () => true }))
vi.mock('@/lib/shop-stock/sync', () => ({
  loadShopStockSettings: async () => mocks.settings,
  buildShopStockPlan: mocks.build,
  runShopStockPush: mocks.push,
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { GET, POST, PUT } from './route'

const req = (body: unknown, url = 'http://x/api/shop-stock') =>
  ({ json: async () => body, nextUrl: new URL(url) }) as any

const base = { auto_enabled: false, reserve: 1, last_run_at: null, last_run_kind: null, last_result: null }

describe('/api/shop-stock', () => {
  beforeEach(() => {
    mocks.gateOk = true
    mocks.settings = { ...base }
    mocks.updates = []
    mocks.push.mockReset()
    mocks.build.mockReset()
    mocks.build.mockResolvedValue({ rows: [], changes: [] })
    mocks.logAction.mockReset()
  })

  it('refuses everyone but an active admin', async () => {
    mocks.gateOk = false
    expect((await GET(req(undefined))).status).toBe(403)
    expect((await POST(req({ confirm: true }))).status).toBe(403)
    expect((await PUT(req({ auto_enabled: true, reserve: 1 }))).status).toBe(403)
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('previews with the saved reserve, or the one typed in', async () => {
    await GET(req(undefined))
    expect(mocks.build.mock.calls[0][1]).toBe(1)
    await GET(req(undefined, 'http://x/api/shop-stock?reserve=3'))
    expect(mocks.build.mock.calls[1][1]).toBe(3)
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('sends only with confirm: true', async () => {
    expect((await POST(req({}))).status).toBe(400)
    expect(mocks.push).not.toHaveBeenCalled()
    mocks.push.mockResolvedValue({ ok: true, summary: '1 → Изчерпан', result: {}, plan: {} })
    const res = await POST(req({ confirm: true }))
    expect(res.status).toBe(200)
    expect(mocks.push).toHaveBeenCalledWith(expect.anything(), { kind: 'manual', userId: 'u1', userName: 'Админ' })
  })

  it('will not turn „Автоматично“ on before one push by hand', async () => {
    const res = await PUT(req({ auto_enabled: true, reserve: 1 }))
    expect(res.status).toBe(400)
    expect(mocks.updates).toEqual([])
  })

  it('turns it on after a push by hand, and logs it', async () => {
    mocks.settings = { ...base, last_run_at: '2026-12-11T20:00:00Z', last_run_kind: 'manual' }
    const res = await PUT(req({ auto_enabled: true, reserve: 2 }))
    expect(res.status).toBe(200)
    expect(mocks.updates[0]).toMatchObject({ auto_enabled: true, reserve: 2 })
    expect(mocks.logAction).toHaveBeenCalledOnce()
  })

  it('keeps the reserve a whole number from 0 to 50', async () => {
    expect((await PUT(req({ auto_enabled: false, reserve: 51 }))).status).toBe(400)
    expect((await PUT(req({ auto_enabled: false, reserve: 1.5 }))).status).toBe(400)
    expect((await PUT(req({ auto_enabled: false, reserve: 0 }))).status).toBe(200)
  })
})
