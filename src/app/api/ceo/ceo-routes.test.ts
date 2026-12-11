import { beforeEach, describe, expect, it, vi } from 'vitest'

// The period report and the deadlines are the CEO's alone; the inputs are checked.

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  rpc: vi.fn(),
  upsert: vi.fn(),
  del: vi.fn(),
  rows: {} as Record<string, unknown[]>,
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
      for (const m of ['select', 'eq', 'order']) q[m] = () => q
      q.range = () => Promise.resolve({ data, error: null })
      q.in = (_c: string, v: unknown) => { mocks.del(v); return Promise.resolve({ error: null }) }
      q.delete = () => q
      q.upsert = (rows: unknown) => { mocks.upsert(rows); return Promise.resolve({ error: null }) }
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(res)
      return q
    }
    return {
      rpc: (fn: string, args: unknown) => { mocks.rpc(fn, args); return chain(mocks.rows[fn] || []) },
      from: (t: string) => chain(mocks.rows[t] || []),
    }
  },
}))

import { GET as period } from './period/route'
import { GET as getDeadlines, PUT as putDeadlines } from './deadlines/route'
import { GET as getTargets, PUT as putTargets } from './targets/route'

const ADMIN = { role: 'admin', roles: ['admin'] }
const CEO = { role: 'admin', roles: ['ceo', 'admin'] }
const put = (body: unknown) => new Request('http://x/api/ceo/deadlines', { method: 'PUT', body: JSON.stringify(body) })

describe('CEO period and deadlines', () => {
  beforeEach(() => {
    mocks.rpc.mockClear(); mocks.upsert.mockClear(); mocks.del.mockClear()
    mocks.rows = {}
  })

  it('an admin gets nothing and nothing is read', async () => {
    mocks.profile = ADMIN
    expect((await period(new Request('http://x/api/ceo/period?from=2026-11-01&to=2026-11-30'))).status).toBe(403)
    expect((await getDeadlines()).status).toBe(403)
    expect((await putDeadlines(put({ deadlines: { pack: 24 } }))).status).toBe(403)
    expect((await getTargets(new Request('http://x/api/ceo/targets'))).status).toBe(403)
    expect((await putTargets(put({ month: '2026-12-01', targets: {} }))).status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('a CEO gets the period, compared with the one before', async () => {
    mocks.profile = CEO
    mocks.rows = {
      sales_turnover_by_day: [{ sale_date: '2026-11-03', store_id: 's1', sold_by: 'u1', revenue: 100, units: 2 }],
      sales_profit_by_day: [{ sale_date: '2026-11-03', store_id: 's1', sold_by: 'u1', revenue: 100, revenue_with_cost: 100, cost: 70 }],
      task_deadlines: [{ kind: 'pack', hours: 24 }],
      task_timeline: [{ kind: 'pack', ref_id: 'x', ref_number: 5, link_id: 't', store_id: 's1', started_at: '2026-11-02T08:00:00Z', done_at: '2026-11-03T08:00:00Z', done_by: 'u1', owner_id: null }],
      users: [{ id: 'u1', display_name: 'Ана', roles: ['seller'], store_id: 's1', is_active: true }],
      stores: [{ id: 's1', name: 'Варна', is_warehouse: false }],
    }
    const res = await period(new Request('http://x/api/ceo/period?from=2026-11-01&to=2026-11-30'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.prev).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(body.bySeller.rows.u1).toMatchObject({ revenue: 100, units: 2, profit: 30 })
    expect(body.tasks.people.u1).toMatchObject({ done: 1, onTime: 1 })
    // Ефективност: in time by the CEO deadline; the tasks read from 90 days before the period's end.
    expect(body.efficiency.people.u1).toMatchObject({ done: 1, onTime: 1, efficiency: 100 })
    expect(body.efficiency.stages.pack).toMatchObject({ done: 1, median: 24 })
    expect(mocks.rpc).toHaveBeenCalledWith('task_timeline', { p_since: '2026-08-31T00:00:00Z' })
    expect(mocks.rpc).toHaveBeenCalledWith('sales_turnover_by_day', { p_from: '2026-10-01', p_to: '2026-10-31' })
  })

  it('refuses a bad period', async () => {
    mocks.profile = CEO
    expect((await period(new Request('http://x/api/ceo/period?from=2026-11-30&to=2026-11-01'))).status).toBe(400)
    expect((await period(new Request('http://x/api/ceo/period?from=0002-01-01&to=2026-11-01'))).status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('a CEO sets and clears deadlines; bad values are refused', async () => {
    mocks.profile = CEO
    expect((await putDeadlines(put({ deadlines: { pack: 0 } }))).status).toBe(400)
    expect((await putDeadlines(put({ deadlines: { cook: 5 } }))).status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
    const res = await putDeadlines(put({ deadlines: { pack: '24', label: '1,5', send: null } }))
    expect(res.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith([
      expect.objectContaining({ kind: 'pack', hours: 24, updated_by: 'me' }),
      expect.objectContaining({ kind: 'label', hours: 1.5 }),
    ])
    expect(mocks.del).toHaveBeenCalledWith(['send'])
  })

  it('a CEO sets and clears the plan per store; bad values are refused', async () => {
    mocks.profile = CEO
    const S1 = '10000000-0000-0000-0000-000000000002'
    const S2 = '10000000-0000-0000-0000-000000000003'
    expect((await putTargets(put({ month: '2026-12-02', targets: { [S1]: 100 } }))).status).toBe(400)
    expect((await putTargets(put({ month: '2026-12-01', targets: { [S1]: -5 } }))).status).toBe(400)
    expect((await putTargets(put({ month: '2026-12-01', targets: { nope: 5 } }))).status).toBe(400)
    expect(mocks.upsert).not.toHaveBeenCalled()
    const res = await putTargets(put({ month: '2026-12-01', targets: { [S1]: '12 000', [S2]: null } }))
    expect(res.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith([expect.objectContaining({ store_id: S1, month: '2026-12-01', revenue: 12000, updated_by: 'me' })])
    expect(mocks.del).toHaveBeenCalledWith([S2])
  })
})
