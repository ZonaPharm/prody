import { beforeEach, describe, expect, it, vi } from 'vitest'

// „Поемам“: who calls, what is sent to claim_task, and how its answers come back.

const mocks = vi.hoisted(() => ({
  user: { id: 'me' } as null | { id: string },
  profile: { id: 'me', is_active: true } as null | Record<string, unknown>,
  rpc: vi.fn(),
  result: { data: 'ok', error: null } as { data: unknown; error: null | { code?: string; message?: string } },
}))

vi.mock('@/lib/deliveries/feature', () => ({ deliveriesActive: () => true }))
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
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
    rpc: (fn: string, args: unknown) => { mocks.rpc(fn, args); return Promise.resolve(mocks.result) },
  }),
}))

import { POST } from './route'

const REF = '00000000-0000-4000-8000-000000000001'
const call = (body: unknown) => POST(new Request('http://x/api/tasks/claim', { method: 'POST', body: JSON.stringify(body) }))

describe('POST /api/tasks/claim', () => {
  beforeEach(() => {
    mocks.rpc.mockClear()
    mocks.user = { id: 'me' }
    mocks.profile = { id: 'me', is_active: true }
    mocks.result = { data: 'ok', error: null }
  })

  it('takes a task on the caller’s own name', async () => {
    const res = await call({ kind: 'label', ref: REF, take: true })
    expect(res.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('claim_task', { p_kind: 'label', p_ref: REF, p_user: 'me', p_take: true })
  })

  it('no session, a deactivated account or a bad body: nothing is called', async () => {
    mocks.user = null
    expect((await call({ kind: 'label', ref: REF, take: true })).status).toBe(401)
    mocks.user = { id: 'me' }
    mocks.profile = { id: 'me', is_active: false }
    expect((await call({ kind: 'label', ref: REF, take: true })).status).toBe(403)
    mocks.profile = { id: 'me', is_active: true }
    expect((await call({ kind: 'send', ref: REF, take: true })).status).toBe(400)
    expect((await call({ kind: 'label', ref: 'x', take: true })).status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('done already, someone else’s, not allowed, not switched on', async () => {
    mocks.result = { data: 'closed', error: null }
    expect((await call({ kind: 'store', ref: REF, take: true })).status).toBe(409)
    mocks.result = { data: 'not_yours', error: null }
    expect((await call({ kind: 'store', ref: REF, take: false })).status).toBe(409)
    mocks.result = { data: null, error: { code: '42501', message: 'Само Офис или администратор поема тази задача' } }
    const denied = await call({ kind: 'pack', ref: REF, take: true })
    expect(denied.status).toBe(403)
    expect((await denied.json()).error).toContain('Само Офис')
    mocks.result = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
    expect((await call({ kind: 'pack', ref: REF, take: true })).status).toBe(503)
  })
})
