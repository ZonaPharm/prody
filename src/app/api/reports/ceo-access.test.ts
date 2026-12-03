import { beforeEach, describe, expect, it, vi } from 'vitest'

// The CEO figures (profit, margin, people, what stagnates) are refused on the
// server to everybody but a CEO, whatever the page shows. The computed sales
// figures (turnover, Отчети, exports by store or product) reach admins only
// while the CEO's switch lets them (Владимир, 2026-12-02).

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  rpc: vi.fn(),
  upsert: vi.fn(),
  adminsSee: false as boolean | null,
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
      for (const m of ['select', 'eq', 'order', 'in', 'gte', 'lte']) q[m] = () => q
      q.range = () => Promise.resolve({ data, error: null })
      q.maybeSingle = () => Promise.resolve({
        data: mocks.adminsSee === null ? null : { admins_see_figures: mocks.adminsSee }, error: null,
      })
      q.upsert = (row: unknown) => { mocks.upsert(row); return Promise.resolve({ error: null }) }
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
import { GET as reports } from './route'
import { POST as exportReport } from './export/route'
import { POST as sendEmail } from './send-email/route'
import { GET as getSettings, PUT as putSettings } from '../ceo/settings/route'
import { NextRequest } from 'next/server'

const ADMIN = { role: 'admin', roles: ['admin'] }
const CEO = { role: 'admin', roles: ['ceo', 'admin'] }
const req = (url: string) => new Request(`http://x${url}`)
const post = (url: string, body: unknown, method = 'POST') =>
  new NextRequest(`http://x${url}`, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const exportOf = (type: string) => exportReport(post('/api/reports/export', { type, from: '2026-11-01', to: '2026-11-30' }))

describe('CEO figures on the server', () => {
  beforeEach(() => { mocks.rpc.mockClear(); mocks.upsert.mockClear(); mocks.adminsSee = false })

  it('with the switch off an admin gets no computed figures, only sales row by row', async () => {
    mocks.profile = ADMIN
    expect((await turnover(req('/api/reports/turnover?grain=week'))).status).toBe(403)
    expect((await reports(req('/api/reports'))).status).toBe(403)
    expect((await exportOf('store')).status).toBe(403)
    expect((await exportOf('product')).status).toBe(403)
    expect((await sendEmail(post('/api/reports/send-email', {}))).status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect((await exportOf('detail')).status).toBe(200)
  })

  it('no switch row (migration not run) counts as off', async () => {
    mocks.profile = ADMIN
    mocks.adminsSee = null
    expect((await turnover(req('/api/reports/turnover?grain=week'))).status).toBe(403)
  })

  it('with the switch on an admin gets the turnover, never profit or people', async () => {
    mocks.profile = ADMIN
    mocks.adminsSee = true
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

  it('only a CEO reads or flips the switch', async () => {
    mocks.profile = ADMIN
    expect((await getSettings()).status).toBe(403)
    expect((await putSettings(post('/api/ceo/settings', { adminsSeeFigures: true }, 'PUT'))).status).toBe(403)
    expect(mocks.upsert).not.toHaveBeenCalled()

    mocks.profile = CEO
    expect(await (await getSettings()).json()).toEqual({ adminsSeeFigures: false })
    expect((await putSettings(post('/api/ceo/settings', { adminsSeeFigures: 'yes' }, 'PUT'))).status).toBe(400)
    const res = await putSettings(post('/api/ceo/settings', { adminsSeeFigures: true }, 'PUT'))
    expect(res.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: 1, admins_see_figures: true, updated_by: 'me' }))
  })

  it('a CEO gets profit and people, with the switch off too', async () => {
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
