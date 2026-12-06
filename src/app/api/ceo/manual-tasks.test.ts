import { beforeEach, describe, expect, it, vi } from 'vitest'

// „Нова задача“, „Отмени“, moving on the board (CEO only) and „Готово“ (whoever has it).

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  create: vi.fn(),
  cancel: vi.fn(),
  reassign: vi.fn(),
  complete: vi.fn(),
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
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/date-utils', () => ({ sofiaToday: () => '2026-12-05' }))
vi.mock('@/lib/ceo/manual-tasks-db', () => ({
  createManual: (_a: unknown, t: unknown, by: unknown) => mocks.create(t, by),
  cancelManual: (_a: unknown, id: unknown, by: unknown) => mocks.cancel(id, by),
  reassignManual: (_a: unknown, id: unknown, to: unknown, by: unknown) => mocks.reassign(id, to, by),
  completeManual: (_a: unknown, id: unknown, user: unknown, forOthers: unknown, note: unknown) => mocks.complete(id, user, forOthers, note),
}))

import { POST as create } from './manual-tasks/route'
import { POST as cancel } from './manual-tasks/[id]/cancel/route'
import { POST as reassign } from './manual-tasks/[id]/assign/route'
import { POST as done } from '../tasks/manual/[id]/done/route'

const CEO = { id: 'me', role: 'admin', roles: ['ceo', 'admin'] }
const ID = '00000000-0000-4000-8000-000000000001'
const USER = '00000000-0000-4000-8000-000000000002'
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) })
const params = (id = ID) => ({ params: Promise.resolve({ id }) })

describe('manual tasks', () => {
  beforeEach(() => {
    for (const m of [mocks.create, mocks.cancel, mocks.reassign, mocks.complete]) m.mockReset()
    mocks.profile = CEO
  })

  it('only the CEO gives, takes back and moves', async () => {
    mocks.profile = { id: 'me', role: 'admin', roles: ['admin'] }
    expect((await create(req({ title: 'Витрина', assigneeId: USER }))).status).toBe(403)
    expect((await cancel(req({}), params())).status).toBe(403)
    expect((await reassign(req({ userId: USER }), params())).status).toBe(403)
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(mocks.reassign).not.toHaveBeenCalled()
  })

  it('„Нова задача“: what and to whom are needed; a date in the past is refused', async () => {
    expect((await create(req({ title: ' ', assigneeId: USER }))).status).toBe(400)
    expect((await create(req({ title: 'Витрина' }))).status).toBe(400)
    expect((await create(req({ title: 'Витрина', assigneeId: USER, estimateHours: 0 }))).status).toBe(400)
    expect((await create(req({ title: 'Витрина', assigneeId: USER, dueDate: '2026-12-04' }))).status).toBe(400)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('„Нова задача“: saved with the deadline at the end of that Sofia day', async () => {
    mocks.create.mockResolvedValue({ id: ID, name: 'Наси' })
    const res = await create(req({ title: ' Витрина ', note: '', assigneeId: USER, estimateHours: 1.25, dueDate: '2026-12-05' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, id: ID, name: 'Наси' })
    expect(mocks.create).toHaveBeenCalledWith(
      { title: 'Витрина', note: null, assigneeId: USER, estimateHours: 1.3, dueAt: '2026-12-05T21:59:00.000Z' }, 'me')
    mocks.create.mockResolvedValue(null)
    expect((await create(req({ title: 'Витрина', assigneeId: USER }))).status).toBe(409)
  })

  it('before the migration: says to run it', async () => {
    mocks.create.mockRejectedValue({ code: 'PGRST205' })
    const res = await create(req({ title: 'Витрина', assigneeId: USER }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/20261212_manual_tasks/)
  })

  it('„Отмени“ and moving: done or taken back already is 409', async () => {
    mocks.cancel.mockResolvedValue('ok')
    expect((await cancel(req({}), params())).status).toBe(200)
    expect(mocks.cancel).toHaveBeenCalledWith(ID, 'me')
    mocks.cancel.mockResolvedValue('closed')
    expect((await cancel(req({}), params())).status).toBe(409)
    expect((await cancel(req({}), params('x'))).status).toBe(404)

    mocks.reassign.mockResolvedValue('ok')
    expect((await reassign(req({ userId: USER }), params())).status).toBe(200)
    expect(mocks.reassign).toHaveBeenCalledWith(ID, USER, 'me')
    mocks.reassign.mockResolvedValue('no_person')
    expect((await reassign(req({ userId: USER }), params())).status).toBe(409)
    expect((await reassign(req({ userId: 'x' }), params())).status).toBe(400)
  })

  it('„Готово“: whoever has it; an admin may for them; someone else gets 403', async () => {
    mocks.profile = { id: 'seller1', role: 'seller', roles: ['seller'] }
    mocks.complete.mockResolvedValue('ok')
    expect((await done(req({ note: ' готово ' }), params())).status).toBe(200)
    expect(mocks.complete).toHaveBeenCalledWith(ID, 'seller1', false, 'готово')
    mocks.complete.mockResolvedValue('not_yours')
    expect((await done(req({}), params())).status).toBe(403)

    mocks.profile = { id: 'adm', role: 'admin', roles: ['admin'] }
    mocks.complete.mockResolvedValue('closed')
    expect((await done(req({}), params())).status).toBe(409)
    expect(mocks.complete).toHaveBeenLastCalledWith(ID, 'adm', true, null)

    mocks.profile = { id: 'gone', role: 'seller', roles: ['seller'], is_active: false }
    expect((await done(req({}), params())).status).toBe(403)
  })
})
