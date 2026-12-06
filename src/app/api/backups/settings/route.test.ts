import { beforeEach, describe, expect, it, vi } from 'vitest'

// Настройки → Бекъпи „Прати имейл и при успех“: only an active admin may change
// it, and only to true or false.

const mocks = vi.hoisted(() => ({
  user: { id: 'u1' } as null | Record<string, unknown>,
  profile: null as null | Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  updateError: null as null | Record<string, unknown>,
  logAction: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      if (table === 'users') {
        for (const m of ['select', 'eq']) q[m] = () => q
        q.single = async () => ({ data: mocks.profile })
        return q
      }
      if (table === 'email_settings') {
        q.update = (row: Record<string, unknown>) => {
          mocks.updates.push(row)
          return { eq: async () => ({ error: mocks.updateError }) }
        }
        return q
      }
      throw new Error(`unexpected table ${table}`)
    },
  }),
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { POST } from './route'

const req = (body: unknown) => ({ json: async () => body }) as any

describe('POST /api/backups/settings', () => {
  beforeEach(() => {
    mocks.user = { id: 'u1' }
    mocks.profile = { role: 'admin', is_active: true, display_name: 'Админ' }
    mocks.updates = []
    mocks.updateError = null
    mocks.logAction.mockReset()
  })

  it('turns the success mail on for an active admin and logs it', async () => {
    const res = await POST(req({ successMail: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ successMail: true })
    expect(mocks.updates[0]).toMatchObject({ backup_success_mail: true })
    expect(mocks.logAction).toHaveBeenCalledOnce()
  })

  it('turns it off', async () => {
    await POST(req({ successMail: false }))
    expect(mocks.updates[0]).toMatchObject({ backup_success_mail: false })
  })

  it('refuses anyone not logged in', async () => {
    mocks.user = null
    expect((await POST(req({ successMail: true }))).status).toBe(401)
    expect(mocks.updates).toHaveLength(0)
  })

  it('refuses a seller and an inactive admin', async () => {
    mocks.profile = { role: 'seller', is_active: true }
    expect((await POST(req({ successMail: true }))).status).toBe(403)
    mocks.profile = { role: 'admin', is_active: false }
    expect((await POST(req({ successMail: true }))).status).toBe(403)
    expect(mocks.updates).toHaveLength(0)
  })

  it('refuses anything but true or false', async () => {
    expect((await POST(req({ successMail: 'yes' }))).status).toBe(400)
    expect((await POST(req({}))).status).toBe(400)
    expect(mocks.updates).toHaveLength(0)
  })

  it('says so when the save fails', async () => {
    mocks.updateError = { message: 'boom' }
    expect((await POST(req({ successMail: true }))).status).toBe(500)
  })
})
