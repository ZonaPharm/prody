import { describe, expect, it } from 'vitest'
import { authEmailError, lastSignInText, listAuthUsers, userStatus, withLastSignIn } from './status'

describe('userStatus', () => {
  it('active when they have signed in, even if the users row has no sign-in field', () => {
    expect(userStatus({ is_active: true, last_sign_in_at: '2026-12-02T08:00:00Z' })).toBe('active')
    expect(userStatus({ is_active: true, last_sign_in_at: null })).toBe('invited')
    expect(userStatus({ last_sign_in_at: '2026-12-02T08:00:00Z' })).toBe('active')
  })
  it('deactivated wins over a sign-in', () => {
    expect(userStatus({ is_active: false, last_sign_in_at: '2026-12-02T08:00:00Z' })).toBe('inactive')
  })
})

describe('withLastSignIn', () => {
  it('takes the sign-in from Supabase Auth by id', () => {
    const rows = [{ id: 'a', display_name: 'Мира' }, { id: 'b', display_name: 'Нов' }]
    expect(withLastSignIn(rows, [{ id: 'a', last_sign_in_at: '2026-12-02T08:00:00Z' }])).toEqual([
      { id: 'a', display_name: 'Мира', last_sign_in_at: '2026-12-02T08:00:00Z' },
      { id: 'b', display_name: 'Нов', last_sign_in_at: null },
    ])
  })
})

describe('listAuthUsers', () => {
  it('reads every page', async () => {
    const pages = [Array.from({ length: 1000 }, (_, i) => ({ id: `u${i}` })), [{ id: 'last' }]]
    const calls: number[] = []
    const admin = { auth: { admin: { listUsers: async ({ page }: { page: number }) => {
      calls.push(page)
      return { data: { users: pages[page - 1] ?? [] }, error: null }
    } } } }
    const all = await listAuthUsers(admin)
    expect(all).toHaveLength(1001)
    expect(calls).toEqual([1, 2])
  })
  it('an error gives what it has, not a crash', async () => {
    const admin = { auth: { admin: { listUsers: async () => ({ data: null, error: new Error('x') }) } } }
    expect(await listAuthUsers(admin)).toEqual([])
  })
})

describe('lastSignInText', () => {
  const now = new Date('2026-12-02T20:00:00Z') // 22:00 in Sofia
  it('today and yesterday by the Sofia day', () => {
    expect(lastSignInText('2026-12-02T06:00:00Z', now)).toBe('влизал днес')
    expect(lastSignInText('2026-12-01T22:30:00Z', now)).toBe('влизал днес') // 00:30 Sofia, 2 Dec
    expect(lastSignInText('2026-12-01T21:30:00Z', now)).toBe('влизал вчера') // 23:30 Sofia, 1 Dec
  })
  it('an older day as a short date, the year only when it differs', () => {
    expect(lastSignInText('2026-11-20T10:00:00Z', now)).toBe('влизал 20 ное')
    expect(lastSignInText('2025-11-20T10:00:00Z', now)).toBe('влизал 20 ное 2025')
  })
  it('never', () => {
    expect(lastSignInText(null, now)).toBe('още не е влизал')
  })
})

describe('authEmailError', () => {
  it('in Bulgarian', () => {
    expect(authEmailError('A user with this email address has already been registered')).toBe('Този имейл вече се ползва от друг потребител')
    expect(authEmailError('Password should be at least 6 characters.')).toBe('Паролата е твърде кратка')
    expect(authEmailError('something else')).toBe('something else')
  })
})
