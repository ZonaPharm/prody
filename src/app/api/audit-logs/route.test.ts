import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /api/audit-logs: the log lines that start in the browser (login, a
// product saved from the catalogue form). Who did it comes from the session.

const PRODUCT = '44444444-4444-4444-8444-444444444444'
const SELLER = { id: '66666666-6666-4666-8666-666666666666', display_name: 'Продавач Ботев', is_active: true, role: 'seller', roles: ['seller'] }
const ADMIN = { id: '11111111-1111-4111-8111-111111111111', display_name: 'Мира', is_active: true, role: 'admin', roles: ['admin', 'ceo'] }
const STORE = '55555555-5555-4555-8555-555555555555'

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string },
  profile: null as null | Record<string, unknown>,
  product: null as null | Record<string, unknown>,
  logAction: vi.fn(),
  logAuth: vi.fn(),
  tables: [] as string[],
}))

function chain(result: unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq']) q[m] = () => q
  q.single = () => Promise.resolve(result)
  q.maybeSingle = () => Promise.resolve(result)
  return q
}

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: () => chain({ data: mocks.profile }),
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: (t: string) => { mocks.tables.push(t); return chain({ data: mocks.product, error: null }) } }),
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction, logAuth: mocks.logAuth }))

import { POST } from './route'

const req = (body: unknown, ua = 'Mozilla/5.0 Test') =>
  ({ json: async () => body, headers: new Headers({ 'user-agent': ua }) }) as unknown as import('next/server').NextRequest

describe('POST /api/audit-logs', () => {
  beforeEach(() => {
    mocks.user = { id: SELLER.id }
    mocks.profile = SELLER
    mocks.product = { id: PRODUCT, name: 'Крем за ръце' }
    mocks.logAction.mockClear()
    mocks.logAuth.mockClear()
    mocks.tables = []
  })

  it('logs a login with the name from the session and the browser', async () => {
    const res = await POST(req({ action: 'login', userId: 'someone-else' }))
    expect(res.status).toBe(200)
    expect(mocks.logAuth).toHaveBeenCalledWith({
      action: 'login', userId: SELLER.id, userName: 'Продавач Ботев', status: 'success', details: 'Mozilla/5.0 Test',
    })
  })

  it('logs a saved product with its name from the database, not from the body', async () => {
    const res = await POST(req({ action: 'update_product', entityId: PRODUCT, details: 'подправено' }))
    expect(res.status).toBe(200)
    expect(mocks.logAction).toHaveBeenCalledWith({
      action: 'update_product', userId: SELLER.id, userName: 'Продавач Ботев',
      entityType: 'product', entityId: PRODUCT, details: 'Крем за ръце',
    })
  })

  it('takes no other action, so nobody can write any line they like', async () => {
    const res = await POST(req({ action: 'sale_void', entityId: PRODUCT }))
    expect(res.status).toBe(400)
    expect(mocks.logAction).not.toHaveBeenCalled()
    expect(mocks.logAuth).not.toHaveBeenCalled()
  })

  it('a product that is not there is not logged', async () => {
    mocks.product = null
    expect((await POST(req({ action: 'create_product', entityId: PRODUCT }))).status).toBe(404)
    expect((await POST(req({ action: 'create_product', entityId: 'nope' }))).status).toBe(400)
    expect(mocks.logAction).not.toHaveBeenCalled()
  })

  it('needs a signed-in, active user', async () => {
    mocks.user = null
    expect((await POST(req({ action: 'login' }))).status).toBe(401)
    mocks.user = { id: SELLER.id }
    mocks.profile = { ...SELLER, is_active: false }
    expect((await POST(req({ action: 'login' }))).status).toBe(403)
    expect(mocks.logAuth).not.toHaveBeenCalled()
  })

  it('a store or category from Настройки: admins only, checked in its own table', async () => {
    mocks.product = { id: STORE, name: 'Ботев' }
    expect((await POST(req({ action: 'store_deactivated', entityId: STORE }))).status).toBe(403)
    expect(mocks.logAction).not.toHaveBeenCalled()

    mocks.user = { id: ADMIN.id }
    mocks.profile = ADMIN
    expect((await POST(req({ action: 'store_deactivated', entityId: STORE, name: 'друго' }))).status).toBe(200)
    expect(mocks.tables).toEqual(['stores'])
    expect(mocks.logAction).toHaveBeenCalledWith({
      action: 'store_deactivated', userId: ADMIN.id, userName: 'Мира', entityType: 'store', entityId: STORE, details: 'Ботев',
    })
  })

  it('a deleted category is logged only when it is really gone, with the name from the screen', async () => {
    mocks.user = { id: ADMIN.id }
    mocks.profile = ADMIN
    mocks.product = { id: STORE, name: 'Козметика' }
    expect((await POST(req({ action: 'category_deleted', entityId: STORE, name: 'Козметика' }))).status).toBe(404)
    mocks.product = null
    expect((await POST(req({ action: 'category_deleted', entityId: STORE, name: '  Козметика ' }))).status).toBe(200)
    expect(mocks.logAction).toHaveBeenCalledTimes(1)
    expect(mocks.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'category_deleted', entityType: 'category', details: 'Козметика' }))
  })
})
