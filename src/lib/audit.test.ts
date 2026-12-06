import { describe, it, expect, vi, beforeEach } from 'vitest'

const insert = vi.fn(async (_row: unknown) => ({ error: null }))
const maybeSingle = vi.fn(async () => ({ data: { display_name: 'Мира' }, error: null }))
const select = vi.fn((_c: string) => ({ eq: (_k: string, _v: unknown) => ({ maybeSingle }) }))
const from = vi.fn((_t: string) => ({ insert, select }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from }) }))
// The user's own session must not be used: audit_logs takes rows only from admins that way.
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: () => { throw new Error('session client used for the activity log') },
}))

import { logAction, logAuth } from './audit'

describe('activity log', () => {
  beforeEach(() => { insert.mockClear(); from.mockClear(); maybeSingle.mockClear() })

  it('writes through the server key, whoever did the action', async () => {
    await logAction({ action: 'request_create', userId: 'u1', userName: 'Ботев', entityType: 'stock_request', details: '3 продукта' })
    expect(from).toHaveBeenCalledWith('audit_logs')
    expect(insert.mock.calls[0][0]).toMatchObject({ type: 'action', action: 'request_create', user_id: 'u1', user_name: 'Ботев', details: '3 продукта' })
    expect(maybeSingle).not.toHaveBeenCalled()
  })

  it('looks the name up when the caller knows only the id', async () => {
    await logAction({ action: 'ceo_targets_set', userId: 'u3' })
    expect(from).toHaveBeenCalledWith('users')
    expect(insert.mock.calls[0][0]).toMatchObject({ user_id: 'u3', user_name: 'Мира' })
  })

  it('still writes the line when the name cannot be found', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null } as any)
    await logAction({ action: 'x', userId: 'gone' })
    expect(insert.mock.calls[0][0]).toMatchObject({ user_id: 'gone', user_name: null })
  })

  it('writes login lines the same way', async () => {
    await logAuth({ action: 'login', userId: 'u2', userName: 'Ивайло', status: 'success' })
    expect(insert.mock.calls[0][0]).toMatchObject({ type: 'auth', action: 'login', status: 'success' })
  })

  it('never throws when the write fails', async () => {
    insert.mockRejectedValueOnce(new Error('down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(logAction({ action: 'x' })).resolves.toBeUndefined()
    spy.mockRestore()
  })
})
