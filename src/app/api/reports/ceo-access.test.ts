import { beforeEach, describe, expect, it, vi } from 'vitest'

// The CEO figures (profit, margin, people, what stagnates) are refused on the
// server to everybody but a CEO, whatever the page shows.

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  rpc: vi.fn(),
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
  createAdminClient: () => {
    const chain = (data: unknown) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'order', 'in']) q[m] = () => q
      q.range = () => Promise.resolve({ data, error: null })
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(res)
      return q
    }
    return {
      rpc: (...args: unknown[]) => { mocks.rpc(...args); return chain([]) },
      from: () => chain([]),
    }
  },
}))

import { GET as turnover } from './turnover/route'
import { GET as insights } from './ceo-insights/route'

const ADMIN = { role: 'admin', roles: ['admin'] }
const CEO = { role: 'admin', roles: ['ceo', 'admin'] }
const req = (url: string) => new Request(`http://x${url}`)

describe('CEO figures on the server', () => {
  beforeEach(() => { mocks.rpc.mockClear() })

  it('an admin gets the turnover, never profit or people', async () => {
    mocks.profile = ADMIN
    const ok = await turnover(req('/api/reports/turnover?grain=week'))
    expect(ok.status).toBe(200)
    const body = await ok.json()
    expect(body.total.profit).toBeUndefined()
    expect(body.bySeller).toBeUndefined()
    expect(body.sellers).toBeUndefined()
    expect(mocks.rpc).toHaveBeenCalledWith('sales_turnover_by_day', expect.anything())
    expect(mocks.rpc).not.toHaveBeenCalledWith('sales_profit_by_day', expect.anything())

    const profit = await turnover(req('/api/reports/turnover?grain=week&profit=1'))
    expect(profit.status).toBe(403)
    const more = await insights(req('/api/reports/ceo-insights'))
    expect(more.status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalledWith('sales_profit_by_day', expect.anything())
    expect(mocks.rpc).not.toHaveBeenCalledWith('sales_by_product', expect.anything())
    expect(mocks.rpc).not.toHaveBeenCalledWith('stale_stock', expect.anything())
  })

  it('a seller gets nothing', async () => {
    mocks.profile = { role: 'seller', roles: ['seller'] }
    expect((await turnover(req('/api/reports/turnover?grain=week'))).status).toBe(403)
    expect((await insights(req('/api/reports/ceo-insights'))).status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('a CEO gets profit and people', async () => {
    mocks.profile = CEO
    const res = await turnover(req('/api/reports/turnover?grain=month&profit=1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.total.profit).toHaveLength(12)
    expect(body.bySeller).toEqual({})
    expect(mocks.rpc).toHaveBeenCalledWith('sales_profit_by_day', expect.anything())
    expect((await insights(req('/api/reports/ceo-insights?days=90'))).status).toBe(200)
  })
})
