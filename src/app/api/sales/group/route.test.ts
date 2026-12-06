import { beforeEach, describe, expect, it, vi } from 'vitest'

// A query builder that accepts any chain (.select().eq().single() …) and
// resolves to the given result, which is all the route needs from Supabase.
function query(result: unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'gt', 'order']) q[m] = () => q
  q.single = () => Promise.resolve(result)
  q.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result).then(ok, fail)
  return q
}

const mocks = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  directWrites: [] as string[],
  adminRpc: vi.fn(),
  logAction: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'seller-1', email: 'seller@example.test' } } }) },
    from: (table: string) => {
      if (table === 'users') return query({ data: mocks.profile })
      if (table === 'stores') return query({ data: { id: 'store-1' } })
      // The sale is written by the database function only, never row by row here.
      mocks.directWrites.push(table)
      throw new Error(`unexpected table ${table}`)
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => { mocks.directWrites.push(table); throw new Error(`unexpected admin table ${table}`) },
    rpc: mocks.adminRpc,
  }),
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { POST } from './route'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const GROUP = '33333333-3333-4333-8333-333333333333'

const items = [
  { product_id: A, quantity: 2, unit_price: 10 },
  { product_id: B, quantity: 1, unit_price: 4.5 },
]

function sell(body: unknown) {
  return POST({ json: async () => body } as never)
}

describe('POST /api/sales/group', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.profile = { role: 'seller', store_id: 'store-1', display_name: 'Продавач', is_active: true }
    mocks.directWrites = []
    mocks.adminRpc.mockResolvedValue({ data: { duplicate: false, payment_method: 'card', sale_ids: ['s1', 's2'] }, error: null })
  })

  // С-1: the rows, the stock and the counter change in ONE database call, so a
  // failure half way can no longer leave a sale whose stock never moved.
  it('writes the whole sale in one database call, with the till’s sale id', async () => {
    const res = await sell({ store_id: 'store-1', items, payment_method: 'card', sale_group_id: GROUP })

    expect(res.status).toBe(200)
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1)
    expect(mocks.adminRpc).toHaveBeenCalledWith('record_sale', {
      p_group: GROUP,
      p_store: 'store-1',
      p_user: 'seller-1',
      p_payment: 'card',
      p_items: [{ product_id: A, quantity: 2 }, { product_id: B, quantity: 1 }],
    })
    expect(mocks.directWrites).toEqual([])
    const body = await res.json()
    expect(body).toMatchObject({ success: true, sale_group_id: GROUP, duplicate: false })
  })

  // The price is the catalogue's, read inside the database function; the price
  // the browser shows is not even sent on.
  it('does not pass the browser’s price on', async () => {
    await sell({ store_id: 'store-1', items: [{ product_id: A, quantity: 1, unit_price: 0.01 }], sale_group_id: GROUP })

    const sent = mocks.adminRpc.mock.calls[0][1].p_items
    expect(sent).toEqual([{ product_id: A, quantity: 1 }])
  })

  it('logs the sale once', async () => {
    await sell({ store_id: 'store-1', items, sale_group_id: GROUP })

    expect(mocks.logAction.mock.calls.map(([entry]) => entry.action)).toEqual(['sale_group'])
  })

  // С-2: the answer was lost and the seller tapped again with the same sale id.
  it('a repeat of the same sale is OK, logs nothing and says how it was paid', async () => {
    mocks.adminRpc.mockResolvedValue({ data: { duplicate: true, payment_method: 'cash', sale_ids: ['s1'] }, error: null })
    const res = await sell({ store_id: 'store-1', items, payment_method: 'card', sale_group_id: GROUP })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ duplicate: true, payment_method: 'cash' })
    expect(mocks.logAction).not.toHaveBeenCalled()
  })

  it('a till page opened before the change (no sale id) still sells, with a fresh id', async () => {
    const res = await sell({ store_id: 'store-1', items })

    expect(res.status).toBe(200)
    expect(mocks.adminRpc.mock.calls[0][1].p_group).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('refuses a sale id that is not a uuid', async () => {
    const res = await sell({ store_id: 'store-1', items, sale_group_id: 'abc' })

    expect(res.status).toBe(400)
    expect(mocks.adminRpc).not.toHaveBeenCalled()
  })

  it('shows the database’s reason when the sale is refused (short, no price)', async () => {
    mocks.adminRpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'Недостатъчна наличност за "Крем": 1 бр. в този обект' } })
    const res = await sell({ store_id: 'store-1', items, sale_group_id: GROUP })

    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Крем')
    expect(mocks.logAction).not.toHaveBeenCalled()
  })

  it('a sale id used by another sale is a conflict', async () => {
    mocks.adminRpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'Този номер на продажба вече е използван за друга продажба' } })
    const res = await sell({ store_id: 'store-1', items, sale_group_id: GROUP })

    expect(res.status).toBe(409)
  })

  it('any other database error is a 500 and logs no sale', async () => {
    mocks.adminRpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'timeout' } })
    const res = await sell({ store_id: 'store-1', items, sale_group_id: GROUP })

    expect(res.status).toBe(500)
    expect(mocks.logAction).not.toHaveBeenCalled()
  })

  it('refuses a deactivated seller', async () => {
    mocks.profile = { ...mocks.profile, is_active: false }
    const res = await sell({ store_id: 'store-1', items })

    expect(res.status).toBe(403)
    expect(mocks.adminRpc).not.toHaveBeenCalled()
  })

  it('refuses an unknown payment method', async () => {
    const res = await sell({ store_id: 'store-1', items, payment_method: 'transfer' })

    expect(res.status).toBe(400)
    expect(mocks.adminRpc).not.toHaveBeenCalled()
  })

  it('refuses a fractional or non-positive quantity', async () => {
    for (const quantity of [0, -1, 1.5]) {
      const res = await sell({ store_id: 'store-1', items: [{ product_id: A, quantity, unit_price: 10 }] })
      expect(res.status).toBe(400)
    }
    expect(mocks.adminRpc).not.toHaveBeenCalled()
  })
})
