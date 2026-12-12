import { beforeEach, describe, expect, it, vi } from 'vitest'

// /api/cron/* is public in proxy.ts: this route must check the secret itself.

const mocks = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/shop-stock/sync', () => ({ runShopStockPush: mocks.push }))

import { GET } from './route'

const req = (auth?: string) => new Request('http://x/api/cron/shop-stock', { headers: auth ? { authorization: auth } : {} })

describe('GET /api/cron/shop-stock', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    mocks.push.mockReset()
    mocks.push.mockResolvedValue({ ok: false, reason: 'auto_off' })
  })

  it('refuses without the secret', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('runs as the automatic kind with the secret', async () => {
    const res = await GET(req('Bearer s3cret'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: true, reason: 'auto_off' })
    expect(mocks.push).toHaveBeenCalledWith({}, { kind: 'auto' })
  })
})
