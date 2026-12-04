import { beforeEach, describe, expect, it, vi } from 'vitest'

// Отпуски API: who may call, what goes to the database functions, how their answers come back.

const mocks = vi.hoisted(() => ({
  user: { id: 'me' } as null | { id: string },
  profile: { id: 'me', is_active: true, role: 'seller', roles: ['seller'] } as null | Record<string, unknown>,
  rpc: vi.fn(),
  result: { data: 'ok', error: null } as { data: unknown; error: null | Record<string, string> },
}))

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

import { POST as ask } from './route'
import { POST as act } from './[id]/route'
import { PUT as setSubs } from './substitutes/route'
import { PUT as setDays } from './allowance/route'

const ID = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const req = (body: unknown, method = 'POST') => new Request('http://x/api/leave', { method, body: JSON.stringify(body) })
const one = (body: unknown, id = ID) => act(req(body), { params: Promise.resolve({ id }) })
const asCeo = () => { mocks.profile = { id: 'me', is_active: true, role: 'admin', roles: ['admin', 'ceo'] } }

describe('Отпуски API', () => {
  beforeEach(() => {
    mocks.rpc.mockClear()
    mocks.user = { id: 'me' }
    mocks.profile = { id: 'me', is_active: true, role: 'seller', roles: ['seller'] }
    mocks.result = { data: 'ok', error: null }
  })

  it('asks for leave on the caller’s own name', async () => {
    mocks.result = { data: ID, error: null }
    const res = await ask(req({ kind: 'paid', start: '2026-12-12', end: '2026-12-14', note: 'море' }))
    expect(res.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('request_leave', {
      p_user: 'me', p_kind: 'paid', p_start: '2026-12-12', p_end: '2026-12-14', p_note: 'море', p_by: 'me',
    })
  })

  it('no session, a deactivated account, bad dates: nothing is called', async () => {
    mocks.user = null
    expect((await ask(req({ kind: 'paid', start: '2026-12-12', end: '2026-12-14' }))).status).toBe(401)
    mocks.user = { id: 'me' }
    mocks.profile = { id: 'me', is_active: false }
    expect((await ask(req({ kind: 'paid', start: '2026-12-12', end: '2026-12-14' }))).status).toBe(403)
    mocks.profile = { id: 'me', is_active: true, roles: ['seller'] }
    expect((await ask(req({ kind: 'paid', start: '2026-12-14', end: '2026-12-12' }))).status).toBe(400)
    expect((await ask(req({ kind: 'holiday', start: '2026-12-12', end: '2026-12-14' }))).status).toBe(400)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('only the CEO enters leave for someone else', async () => {
    expect((await ask(req({ kind: 'sick', start: '2026-12-12', end: '2026-12-14', user_id: OTHER }))).status).toBe(403)
    asCeo()
    expect((await ask(req({ kind: 'sick', start: '2026-12-12', end: '2026-12-14', user_id: OTHER }))).status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('request_leave', expect.objectContaining({ p_user: OTHER, p_by: 'me' }))
  })

  it('nobody to stand in: 409 with the database’s words', async () => {
    mocks.result = { data: null, error: { code: 'P0001', message: 'Няма кой да ви замести в тези дни', hint: 'no_substitute' } }
    const res = await ask(req({ kind: 'paid', start: '2026-12-12', end: '2026-12-14' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'Няма кой да ви замести в тези дни', noSubstitute: true })
  })

  it('before the migration: 503', async () => {
    mocks.result = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
    expect((await ask(req({ kind: 'paid', start: '2026-12-12', end: '2026-12-14' }))).status).toBe(503)
  })

  it('only the CEO approves or refuses', async () => {
    expect((await one({ action: 'approve', substitute_id: OTHER })).status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
    asCeo()
    expect((await one({ action: 'approve', substitute_id: OTHER })).status).toBe(200)
    expect(mocks.rpc).toHaveBeenLastCalledWith('decide_leave', { p_id: ID, p_ceo: 'me', p_approve: true, p_substitute: OTHER, p_reason: null })
    expect((await one({ action: 'refuse', reason: 'Инвентаризация' })).status).toBe(200)
    expect(mocks.rpc).toHaveBeenLastCalledWith('decide_leave', { p_id: ID, p_ceo: 'me', p_approve: false, p_substitute: null, p_reason: 'Инвентаризация' })
    mocks.result = { data: null, error: { code: '23P01', message: 'Мария е в отпуск или замества друг в тези дни' } }
    expect((await one({ action: 'approve', substitute_id: OTHER })).status).toBe(409)
    mocks.result = { data: 'closed', error: null }
    expect((await one({ action: 'approve', substitute_id: null })).status).toBe(409)
  })

  it('cancel: own leave, or an answer why not', async () => {
    expect((await one({ action: 'cancel' })).status).toBe(200)
    expect(mocks.rpc).toHaveBeenLastCalledWith('cancel_leave', { p_id: ID, p_by: 'me' })
    mocks.result = { data: 'not_yours', error: null }
    expect((await one({ action: 'cancel' })).status).toBe(403)
    expect((await one({ action: 'cancel' }, 'nope')).status).toBe(404)
  })

  it('only the CEO sets who stands in for whom', async () => {
    const body = { user_id: ID, substitute_ids: [OTHER] }
    expect((await setSubs(req(body, 'PUT'))).status).toBe(403)
    asCeo()
    mocks.result = { data: 1, error: null }
    expect((await setSubs(req(body, 'PUT'))).status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('set_leave_substitutes', { p_user: ID, p_subs: [OTHER], p_ceo: 'me' })
  })

  it('only the CEO enters the agreed days', async () => {
    const body = { user_id: ID, year: 2027, days: 20 }
    expect((await setDays(req(body, 'PUT'))).status).toBe(403)
    asCeo()
    expect((await setDays(req({ ...body, days: -1 }, 'PUT'))).status).toBe(400)
    expect((await setDays(req(body, 'PUT'))).status).toBe(200)
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_leave_allowance', { p_user: ID, p_year: 2027, p_days: 20, p_ceo: 'me' })
    expect((await setDays(req({ ...body, days: null }, 'PUT'))).status).toBe(200)
  })
})
