import { beforeEach, describe, expect, it, vi } from 'vitest'

// „Напомни“ and „Възложи“ in the morning brief: the CEO's alone, inputs checked.

const mocks = vi.hoisted(() => ({
  profile: null as null | Record<string, unknown>,
  remind: vi.fn(),
  assign: vi.fn(),
  release: vi.fn(),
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
vi.mock('@/lib/ceo/reminders-db', () => ({
  runTaskReminders: (_a: unknown, opts: unknown) => mocks.remind(opts),
  assignTask: (_a: unknown, args: unknown) => mocks.assign(args),
  releaseTask: (_a: unknown, args: unknown) => mocks.release(args),
}))

import { POST as remind } from './remind/route'
import { POST as assign } from './assign/route'

const CEO = { role: 'admin', roles: ['ceo', 'admin'] }
const REF = '00000000-0000-4000-8000-000000000001'
const USER = '00000000-0000-4000-8000-000000000002'
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) })

describe('brief actions', () => {
  beforeEach(() => { mocks.remind.mockReset(); mocks.assign.mockReset(); mocks.release.mockReset(); mocks.profile = CEO })

  it('an admin who is not the CEO gets nothing and nothing is sent', async () => {
    mocks.profile = { role: 'admin', roles: ['admin'] }
    expect((await remind(req({ kind: 'label', ref: REF }))).status).toBe(403)
    expect((await assign(req({ kind: 'label', ref: REF, userId: USER }))).status).toBe(403)
    expect(mocks.remind).not.toHaveBeenCalled()
    expect(mocks.assign).not.toHaveBeenCalled()
  })

  it('bad input: 400; sending cannot be given (that is the driver)', async () => {
    expect((await remind(req({ kind: 'x', ref: REF }))).status).toBe(400)
    expect((await assign(req({ kind: 'send', ref: REF, userId: USER }))).status).toBe(400)
    expect((await assign(req({ kind: 'label', ref: REF }))).status).toBe(400)
  })

  it('„Напомни“: that one task, by the CEO; says to whom', async () => {
    mocks.remind.mockResolvedValue({ tasks: 1, notified: 2, names: ['Наси', 'Ивайло'] })
    const res = await remind(req({ kind: 'pack', ref: REF }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, names: ['Наси', 'Ивайло'] })
    expect(mocks.remind).toHaveBeenCalledWith({ only: { kind: 'pack', ref: REF }, by: 'me' })
  })

  it('„Напомни“ on a task already done, or with nobody to tell: 409', async () => {
    mocks.remind.mockResolvedValue({ tasks: 0, notified: 0, names: [] })
    expect((await remind(req({ kind: 'label', ref: REF }))).status).toBe(409)
    mocks.remind.mockResolvedValue({ tasks: 1, notified: 0, names: [] })
    expect((await remind(req({ kind: 'label', ref: REF }))).status).toBe(409)
  })

  it('„Възложи“: on their name; someone who may not do it gets the reason (403)', async () => {
    mocks.assign.mockResolvedValue({ result: 'ok', name: 'Наси' })
    const ok = await assign(req({ kind: 'label', ref: REF, userId: USER }))
    expect(await ok.json()).toEqual({ success: true, name: 'Наси' })
    expect(mocks.assign).toHaveBeenCalledWith({ kind: 'label', ref: REF, userId: USER, by: 'me' })

    mocks.assign.mockRejectedValue(Object.assign(new Error('Само Офис или администратор поема тази задача'), { code: '42501' }))
    const no = await assign(req({ kind: 'label', ref: REF, userId: USER }))
    expect(no.status).toBe(403)
    expect((await no.json()).error).toBe('Само Офис или администратор поема тази задача')

    mocks.assign.mockResolvedValue({ result: 'closed', name: null })
    expect((await assign(req({ kind: 'label', ref: REF, userId: USER }))).status).toBe(409)
  })

  it('moved to „Никой“ on the board (userId null): freed, not given to anyone', async () => {
    mocks.release.mockResolvedValue('ok')
    const res = await assign(req({ kind: 'pack', ref: REF, userId: null }))
    expect(res.status).toBe(200)
    expect(mocks.release).toHaveBeenCalledWith({ kind: 'pack', ref: REF })
    expect(mocks.assign).not.toHaveBeenCalled()
    mocks.release.mockResolvedValue('closed')
    expect((await assign(req({ kind: 'pack', ref: REF, userId: null }))).status).toBe(409)
  })
})
