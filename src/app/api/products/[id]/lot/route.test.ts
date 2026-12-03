import { beforeEach, describe, expect, it, vi } from 'vitest'

// „Наличност без доставка“: партида и срок on the product, admins only.

const PRODUCT = '44444444-4444-4444-8444-444444444444'
const ADMIN = { id: '11111111-1111-4111-8111-111111111111', role: 'admin', roles: ['admin'], display_name: 'Админ', is_active: true }
const SELLER = { id: '66666666-6666-4666-8666-666666666666', role: 'seller', roles: ['seller'], display_name: 'Продавач', is_active: true }

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string },
  profile: null as null | Record<string, unknown>,
  updates: [] as unknown[],
  found: true,
  logAction: vi.fn(),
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
  createAdminClient: () => ({
    from: () => ({
      update: (row: unknown) => { mocks.updates.push(row); return chain({ data: mocks.found ? { id: PRODUCT, name: 'Крем' } : null, error: null }) },
    }),
  }),
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { PATCH } from './route'

const req = (body: unknown) => ({ json: async () => body }) as unknown as Request
const params = (id: string) => ({ params: Promise.resolve({ id }) })

describe('PATCH /api/products/[id]/lot', () => {
  beforeEach(() => {
    mocks.user = { id: ADMIN.id }
    mocks.profile = ADMIN
    mocks.updates = []
    mocks.found = true
    mocks.logAction.mockClear()
  })

  it('writes the trimmed lot and the date, and logs it', async () => {
    const res = await PATCH(req({ lot_number: ' L-1 ', expiry_date: '2027-05-31' }), params(PRODUCT))
    expect(res.status).toBe(200)
    expect(mocks.updates).toEqual([{ legacy_lot_number: 'L-1', legacy_expiry_date: '2027-05-31' }])
    expect(mocks.logAction).toHaveBeenCalledTimes(1)
  })

  it('empty clears', async () => {
    expect((await PATCH(req({ lot_number: '', expiry_date: null }), params(PRODUCT))).status).toBe(200)
    expect(mocks.updates).toEqual([{ legacy_lot_number: null, legacy_expiry_date: null }])
  })

  it('refuses a seller, no login, a bad date, a long lot, a bad id, an unknown product', async () => {
    mocks.profile = SELLER
    expect((await PATCH(req({ lot_number: 'A' }), params(PRODUCT))).status).toBe(403)
    mocks.profile = ADMIN
    mocks.user = null
    expect((await PATCH(req({ lot_number: 'A' }), params(PRODUCT))).status).toBe(401)
    mocks.user = { id: ADMIN.id }
    expect((await PATCH(req({ expiry_date: '31.05.2027' }), params(PRODUCT))).status).toBe(400)
    expect((await PATCH(req({ lot_number: 'x'.repeat(61) }), params(PRODUCT))).status).toBe(400)
    expect((await PATCH(req({ lot_number: 'A' }), params('abc'))).status).toBe(404)
    expect(mocks.updates).toEqual([])
    mocks.found = false
    expect((await PATCH(req({ lot_number: 'A' }), params(PRODUCT))).status).toBe(404)
  })
})
