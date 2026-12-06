import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The delivery API routes: who gets in, what they accept, and how they call
// the database functions. The functions themselves are tested in SQL
// (supabase/tests/deliveries*.test.sql).

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@test.bg', role: 'admin', display_name: 'Админ', is_active: true }
const DELIVERY = '22222222-2222-4222-8222-222222222222'
const ITEM = '33333333-3333-4333-8333-333333333333'
const PRODUCT = '44444444-4444-4444-8444-444444444444'
const STORE = '55555555-5555-4555-8555-555555555555'

function query(result: unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order', 'limit', 'or', 'in', 'neq', 'not']) q[m] = () => q
  q.single = () => Promise.resolve(result)
  q.maybeSingle = () => Promise.resolve(result)
  return q
}

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string },
  profile: null as null | Record<string, unknown>,
  itemInDelivery: true,
  deliveryStatus: 'expected',
  adminRpc: vi.fn(),
  adminInsert: vi.fn(),
  items: [] as { id: string; quantity: number; received_qty: number }[],
  itemsError: null as unknown,
  adminUpdates: [] as { table: string; row: unknown; ids?: unknown }[],
  updateError: null as unknown,
  insertErrors: [] as unknown[],
  logAction: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: (table: string) => {
      if (table === 'users') return query({ data: mocks.profile })
      if (table === 'delivery_items') return query({ data: mocks.itemInDelivery ? { id: ITEM, delivery: { status: mocks.deliveryStatus } } : null })
      if (table === 'suppliers') return query({ data: { name: 'Temu' } })
      if (table === 'deliveries') return query({ data: { status: mocks.deliveryStatus } })
      throw new Error(`unexpected table ${table}`)
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: mocks.adminRpc,
    from: (table: string) => ({
      select: () => ({ eq: () => Promise.resolve(table === 'delivery_items' ? { data: mocks.itemsError ? null : mocks.items, error: mocks.itemsError } : { data: null, error: null }) }),
      insert: (row: unknown) => {
        mocks.adminInsert(row)
        const error = mocks.insertErrors.shift() ?? null
        return query(error ? { data: null, error } : { data: { id: PRODUCT, ...(row as object), images: [] }, error: null })
      },
      update: (row: unknown) => {
        const call: { table: string; row: unknown; ids?: unknown } = { table, row }
        mocks.adminUpdates.push(call)
        const q = { in: (_c: string, ids: unknown) => { call.ids = ids; return q }, neq: () => Promise.resolve({ error: mocks.updateError }) }
        return q
      },
    }),
  }),
}))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))

import { POST as draftPOST } from './draft/route'
import { POST as savePOST } from './[id]/save/route'
import { POST as receivePOST } from './[id]/receive/route'
import { GET as cancelGET, POST as cancelPOST } from './[id]/cancel/route'
import { PATCH as planPATCH } from './[id]/items/[itemId]/plan/route'
import { PATCH as lotPATCH } from './[id]/items/[itemId]/lot/route'
import { POST as productPOST } from './products/route'

const req = (body: unknown) => ({ json: async () => body }) as unknown as Request
const params = <T,>(p: T) => ({ params: Promise.resolve(p) })

const draftBody = {
  id: null,
  expected_updated_at: null,
  draft: {
    order_ref: 'PO-1',
    items: [{ key: 'k1', product_id: PRODUCT, supplier_id: null, quantity: 10, unit_cost: 2.5, plan: [{ store_id: STORE, planned_qty: 4 }] }],
  },
}

describe('delivery API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.adminUpdates.length = 0
    mocks.updateError = null
    mocks.insertErrors = []
    mocks.items = []
    mocks.itemsError = null
    vi.stubEnv('DELIVERIES_ENABLED', 'all')
    mocks.user = { id: ADMIN.id }
    mocks.profile = { ...ADMIN }
    mocks.itemInDelivery = true
    mocks.deliveryStatus = 'expected'
    mocks.adminRpc.mockResolvedValue({ data: { id: DELIVERY, updated_at: 't', items: [] }, error: null })
  })
  afterEach(() => vi.unstubAllEnvs())

  describe('the gate', () => {
    it('401 without a session', async () => {
      mocks.user = null
      expect((await draftPOST(req(draftBody))).status).toBe(401)
    })

    it('403 for a seller and for a deactivated admin', async () => {
      mocks.profile = { ...ADMIN, role: 'seller' }
      expect((await draftPOST(req(draftBody))).status).toBe(403)
      mocks.profile = { ...ADMIN, is_active: false }
      expect((await receivePOST(req({ lines: [{ item_id: ITEM, qty: 1 }] }), params({ id: DELIVERY }))).status).toBe(403)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('Офис (not an admin) cannot enter, receive, distribute or cancel a delivery', async () => {
      mocks.profile = { ...ADMIN, role: 'seller', roles: ['office', 'driver'] }
      for (const res of [
        await draftPOST(req(draftBody)),
        await savePOST(req({}), params({ id: DELIVERY })),
        await receivePOST(req({ lines: [{ item_id: ITEM, qty: 1 }] }), params({ id: DELIVERY })),
        await cancelPOST(req({ reason: 'x' }), params({ id: DELIVERY })),
        await planPATCH(req({ plan: [] }), params({ id: DELIVERY, itemId: ITEM })),
      ]) {
        expect(res.status).toBe(403)
        expect((await res.json()).error).toBe('Само администратор може да прави това')
      }
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('404 while the feature switch is off for this admin', async () => {
      vi.stubEnv('DELIVERIES_ENABLED', 'someone-else@test.bg')
      expect((await draftPOST(req(draftBody))).status).toBe(404)
      vi.stubEnv('DELIVERIES_ENABLED', 'off')
      expect((await savePOST(req({}), params({ id: DELIVERY }))).status).toBe(404)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('404 for an id that is not a uuid, without touching the database', async () => {
      expect((await savePOST(req({}), params({ id: 'abc' }))).status).toBe(404)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })
  })

  describe('draft autosave', () => {
    it('sends the whole draft to save_delivery_draft as the signed-in admin', async () => {
      const res = await draftPOST(req(draftBody))
      expect(res.status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('save_delivery_draft', {
        p_delivery_id: null,
        p_user: ADMIN.id,
        p_expected_updated_at: null,
        p_draft: {
          order_ref: 'PO-1',
          notes: null,
          items: [{
            id: null, key: 'k1', product_id: PRODUCT, supplier_id: null, doc_number: null, pack_size: 1,
            quantity: 10, unit_cost: 2.5, needs_label: null, plan: [{ store_id: STORE, planned_qty: 4 }],
          }],
        },
      })
    })

    it('a new draft is logged once; the autosaves after it are not', async () => {
      await draftPOST(req(draftBody))
      expect(mocks.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'delivery_draft_created', entityId: DELIVERY, details: 'PO-1' }))
      mocks.logAction.mockClear()
      await draftPOST(req({ ...draftBody, id: DELIVERY, expected_updated_at: 't' }))
      expect(mocks.logAction).not.toHaveBeenCalled()
    })

    it('passes партида and срок only when the screen sent them', async () => {
      const body = structuredClone(draftBody) as any
      body.draft.items[0].lot_number = ' A12 '
      body.draft.items[0].expiry_date = '2027-05-31'
      expect((await draftPOST(req(body))).status).toBe(200)
      const sent = mocks.adminRpc.mock.calls.at(-1)![1].p_draft.items[0]
      expect([sent.lot_number, sent.expiry_date]).toEqual(['A12', '2027-05-31'])

      mocks.adminRpc.mockClear()
      body.draft.items[0].lot_number = ''
      body.draft.items[0].expiry_date = null
      await draftPOST(req(body))
      const cleared = mocks.adminRpc.mock.calls.at(-1)![1].p_draft.items[0]
      expect([cleared.lot_number, cleared.expiry_date]).toEqual([null, null])
    })

    it('refuses a срок that is no date', async () => {
      const body = structuredClone(draftBody) as any
      body.draft.items[0].expiry_date = '2027-02-31'
      const res = await draftPOST(req(body))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/Срокът на годност/)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('"Етикет" changed on the entry screen is written to the product before the draft', async () => {
      const body = structuredClone(draftBody) as any
      body.draft.items[0].label_kind = 'price'
      body.draft.items[0].needs_label = false
      const res = await draftPOST(req(body))
      expect(res.status).toBe(200)
      // Signed by the admin, so units already received follow the new kind.
      expect(mocks.adminRpc.mock.calls[0]).toEqual(['set_products_label_kind', { p_user: ADMIN.id, p_product_ids: [PRODUCT], p_kind: 'price' }])
      expect(mocks.adminUpdates).toEqual([])
      // needs_label is left to the database (derived from the kind).
      expect(mocks.adminRpc.mock.calls[1][0]).toBe('save_delivery_draft')
      expect(mocks.adminRpc.mock.calls[1][1].p_draft.items[0].needs_label).toBeNull()
    })

    it('before migration 20261201_label_kind_change the kind is a plain update', async () => {
      mocks.adminRpc.mockImplementation(async (fn: string) => fn === 'set_products_label_kind'
        ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.set_products_label_kind(p_kind, p_product_ids, p_user) in the schema cache' } }
        : { data: { id: DELIVERY, updated_at: 't', items: [] }, error: null })
      const body = structuredClone(draftBody) as any
      body.draft.items[0].label_kind = 'price'
      const res = await draftPOST(req(body))
      expect(res.status).toBe(200)
      expect(mocks.adminUpdates).toEqual([{ table: 'products', row: { label_kind: 'price' }, ids: [PRODUCT] }])
      expect(mocks.adminRpc.mock.calls[1][1].p_draft.items[0].needs_label).toBeNull()
    })

    it('a failed kind change stops the save', async () => {
      mocks.adminRpc.mockImplementation(async (fn: string) => fn === 'set_products_label_kind'
        ? { data: null, error: { code: 'P0001', message: 'Непознат потребител' } }
        : { data: { id: DELIVERY, updated_at: 't', items: [] }, error: null })
      const body = structuredClone(draftBody) as any
      body.draft.items[0].label_kind = 'full'
      const res = await draftPOST(req(body))
      expect(res.status).not.toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledTimes(1)
    })

    it('before the label_kind migration the choice goes through needs_label', async () => {
      mocks.adminRpc.mockImplementation(async (fn: string) => fn === 'set_products_label_kind'
        ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.set_products_label_kind in the schema cache' } }
        : { data: { id: DELIVERY, updated_at: 't', items: [] }, error: null })
      mocks.updateError = { code: '42703', message: 'column products.label_kind does not exist' }
      const body = structuredClone(draftBody) as any
      body.draft.items[0].label_kind = 'price'
      const res = await draftPOST(req(body))
      expect(res.status).toBe(200)
      expect(mocks.adminRpc.mock.calls[1][1].p_draft.items[0].needs_label).toBe(false)
    })

    it('400 for a line without quantity or with a negative cost', async () => {
      const bad = structuredClone(draftBody)
      bad.draft.items[0].quantity = 0
      const res = await draftPOST(req(bad))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/Количеството/)
      const bad2 = structuredClone(draftBody)
      bad2.draft.items[0].unit_cost = -1
      expect((await draftPOST(req(bad2))).status).toBe(400)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('takes the version it read only as a timestamp', async () => {
      const ok = await draftPOST(req({ ...draftBody, id: DELIVERY, expected_updated_at: '2026-11-11T07:20:00.123456+00:00' }))
      expect(ok.status).toBe(200)
      const bad = await draftPOST(req({ ...draftBody, id: DELIVERY, expected_updated_at: 'вчера' }))
      expect(bad.status).toBe(400)
    })

    it('passes a conflict raised by the function to the screen as 400', async () => {
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Черновата е променена от друг човек след като я отворихте. Презаредете страницата.' } })
      const res = await draftPOST(req(draftBody))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/променена от друг/)
    })
  })

  describe('save = receive', () => {
    it('numbers the delivery and puts every line into Офис in full, in the same request', async () => {
      mocks.items = [
        { id: ITEM, quantity: 10, received_qty: 0 },
        { id: PRODUCT, quantity: 3, received_qty: 0 },
      ]
      mocks.adminRpc.mockImplementation(async (fn: string) =>
        fn === 'save_delivery' ? { data: 124, error: null } : { data: { received: 13, auto_ready: 3, signals: 0 }, error: null })
      const res = await savePOST(req({}), params({ id: DELIVERY }))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, number: 124, received: 13, auto_ready: 3 })
      expect(mocks.adminRpc).toHaveBeenNthCalledWith(1, 'save_delivery', { p_delivery_id: DELIVERY, p_user: ADMIN.id })
      expect(mocks.adminRpc).toHaveBeenNthCalledWith(2, 'receive_delivery_checked', {
        p_delivery_id: DELIVERY,
        p_user: ADMIN.id,
        p_lines: [{ item_id: ITEM, qty: 10 }, { item_id: PRODUCT, qty: 3 }],
        p_signals: [],
      })
      expect(mocks.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'delivery_saved', details: 'Д-000124' }))
      expect(mocks.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'delivery_received', details: '13 бр. в Офис, при въвеждането' }))
    })

    it('a draft that cannot be saved is not received', async () => {
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Доставката няма редове' } })
      const res = await savePOST(req({}), params({ id: DELIVERY }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Доставката няма редове')
      expect(mocks.adminRpc).toHaveBeenCalledTimes(1)
    })

    it('when receiving fails the delivery stays saved and the answer says so, so the screen opens „Получаване“', async () => {
      mocks.items = [{ id: ITEM, quantity: 10, received_qty: 0 }]
      mocks.adminRpc.mockImplementation(async (fn: string) =>
        fn === 'save_delivery'
          ? { data: 125, error: null }
          : { data: null, error: { code: 'P0001', message: 'Трябва да има точно един активен склад (обект с is_warehouse), а има 0' } })
      const res = await savePOST(req({}), params({ id: DELIVERY }))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        success: true,
        number: 125,
        received: 0,
        receive_error: 'Трябва да има точно един активен склад (обект с is_warehouse), а има 0',
      })
      expect(mocks.logAction).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'delivery_received' }))
    })

    it('when the lines cannot be read, nothing is received and the answer says so', async () => {
      mocks.itemsError = { code: '08006', message: 'connection lost' }
      mocks.adminRpc.mockResolvedValue({ data: 126, error: null })
      const res = await savePOST(req({}), params({ id: DELIVERY }))
      expect(await res.json()).toEqual({ success: true, number: 126, received: 0, receive_error: 'connection lost' })
      expect(mocks.adminRpc).toHaveBeenCalledTimes(1)
    })
  })

  describe('receive', () => {
    it('sends received lines and signals in one receive_delivery_checked call', async () => {
      mocks.adminRpc.mockResolvedValue({ data: { received: 8, auto_ready: 0, signals: 1 }, error: null })
      const res = await receivePOST(req({
        lines: [{ item_id: ITEM, qty: 8 }],
        signals: [{ item_id: ITEM, reason: 'short', qty_expected: 10, qty_actual: 8 }],
      }), params({ id: DELIVERY }))
      expect(res.status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('receive_delivery_checked', {
        p_delivery_id: DELIVERY,
        p_user: ADMIN.id,
        p_lines: [{ item_id: ITEM, qty: 8 }],
        p_signals: [{ item_id: ITEM, reason: 'short', qty_expected: 10, qty_actual: 8, note: null }],
      })
    })

    it('400 when nothing is ticked, for an unknown reason, and for "Друго" without a note', async () => {
      expect((await receivePOST(req({ lines: [], signals: [] }), params({ id: DELIVERY }))).status).toBe(400)
      expect((await receivePOST(req({ signals: [{ item_id: ITEM, reason: 'stolen' }] }), params({ id: DELIVERY }))).status).toBe(400)
      expect((await receivePOST(req({ signals: [{ item_id: ITEM, reason: 'other' }] }), params({ id: DELIVERY }))).status).toBe(400)
      expect((await receivePOST(req({ lines: [{ item_id: ITEM, qty: 0 }] }), params({ id: DELIVERY }))).status).toBe(400)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('a rule the database raised (over-receiving) is a 400 with its message', async () => {
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Приемане над доставеното за „Крем“: в доставката 10 бр., приети 10 бр., сега 1 бр.' } })
      const res = await receivePOST(req({ lines: [{ item_id: ITEM, qty: 1 }] }), params({ id: DELIVERY }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/Приемане над доставеното/)
      expect(mocks.logAction).not.toHaveBeenCalled()
    })
  })

  describe('plan and cancel', () => {
    it('update_plan only for a line of the delivery in the URL', async () => {
      mocks.adminRpc.mockResolvedValue({ data: null, error: null })
      const ok = await planPATCH(req({ rows: [{ store_id: STORE, planned_qty: 3 }] }), params({ id: DELIVERY, itemId: ITEM }))
      expect(ok.status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('update_plan', { p_item_id: ITEM, p_user: ADMIN.id, p_rows: [{ store_id: STORE, planned_qty: 3 }] })

      mocks.adminRpc.mockClear()
      mocks.itemInDelivery = false
      const other = await planPATCH(req({ rows: [{ store_id: STORE, planned_qty: 3 }] }), params({ id: DELIVERY, itemId: ITEM }))
      expect(other.status).toBe(404)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('партида и срок of a saved line: set_delivery_item_lot, logged', async () => {
      mocks.adminRpc.mockResolvedValue({ data: { id: ITEM, lot_number: 'B7', expiry_date: '2027-05-31' }, error: null })
      const res = await lotPATCH(req({ lot_number: ' B7 ', expiry_date: '2027-05-31' }), params({ id: DELIVERY, itemId: ITEM }))
      expect(res.status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('set_delivery_item_lot', { p_item_id: ITEM, p_user: ADMIN.id, p_lot_number: 'B7', p_expiry_date: '2027-05-31' })
      expect(mocks.logAction).toHaveBeenCalledTimes(1)
      expect(await res.json()).toEqual({ success: true, lot_number: 'B7', expiry_date: '2027-05-31' })
    })

    it('партида и срок: empty clears, a bad date, another delivery or a draft are refused', async () => {
      mocks.adminRpc.mockResolvedValue({ data: { id: ITEM, lot_number: null, expiry_date: null }, error: null })
      expect((await lotPATCH(req({ lot_number: '', expiry_date: null }), params({ id: DELIVERY, itemId: ITEM }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('set_delivery_item_lot', { p_item_id: ITEM, p_user: ADMIN.id, p_lot_number: null, p_expiry_date: null })

      mocks.adminRpc.mockClear()
      expect((await lotPATCH(req({ expiry_date: '05.2027' }), params({ id: DELIVERY, itemId: ITEM }))).status).toBe(400)
      expect((await lotPATCH(req({ lot_number: 'x'.repeat(61) }), params({ id: DELIVERY, itemId: ITEM }))).status).toBe(400)
      mocks.itemInDelivery = false
      expect((await lotPATCH(req({ lot_number: 'A' }), params({ id: DELIVERY, itemId: ITEM }))).status).toBe(404)
      mocks.itemInDelivery = true
      mocks.deliveryStatus = 'draft'
      expect((await lotPATCH(req({ lot_number: 'A' }), params({ id: DELIVERY, itemId: ITEM }))).status).toBe(409)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('leaves the plan of a draft to the draft screen', async () => {
      mocks.deliveryStatus = 'draft'
      const res = await planPATCH(req({ rows: [{ store_id: STORE, planned_qty: 3 }] }), params({ id: DELIVERY, itemId: ITEM }))
      expect(res.status).toBe(409)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
    })

    it('cancel needs a reason', async () => {
      expect((await cancelPOST(req({ reason: ' ' }), params({ id: DELIVERY }))).status).toBe(400)
      mocks.adminRpc.mockResolvedValue({ data: null, error: null })
      expect((await cancelPOST(req({ reason: 'Грешна фактура' }), params({ id: DELIVERY }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('cancel_delivery', { p_delivery_id: DELIVERY, p_user: ADMIN.id, p_reason: 'Грешна фактура' })
    })

    it('cancel passes the accepted shortfall only when given', async () => {
      mocks.adminRpc.mockResolvedValue({ data: { removed: 18, short: 2 }, error: null })
      const res = await cancelPOST(req({ reason: 'Грешна фактура', accept_short: true }), params({ id: DELIVERY }))
      expect(res.status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('cancel_delivery',
        { p_delivery_id: DELIVERY, p_user: ADMIN.id, p_reason: 'Грешна фактура', p_accept_short: true })
      expect((await res.json()).result).toEqual({ removed: 18, short: 2 })
      expect((await cancelPOST(req({ reason: 'Грешна фактура', accept_short: 'да' }), params({ id: DELIVERY }))).status).toBe(400)
    })

    it('cancel preview: rows from the database, null before the migration', async () => {
      const row = { store_id: STORE, store_name: 'Ботев', is_warehouse: false, product_id: PRODUCT, product_name: 'Маска', to_take: 10, on_hand: 8, short: 2 }
      mocks.adminRpc.mockResolvedValue({ data: [row], error: null })
      const res = await cancelGET(req(null), params({ id: DELIVERY }))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ preview: [row] })
      expect(mocks.adminRpc).toHaveBeenCalledWith('cancel_delivery_preview', { p_delivery_id: DELIVERY })
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
      expect(await (await cancelGET(req(null), params({ id: DELIVERY }))).json()).toEqual({ preview: null })
      expect((await cancelGET(req(null), params({ id: 'x' }))).status).toBe(404)
    })
  })

  describe('new product from a delivery', () => {
    it('is active with no stock, and keeps the supplier name in the old "Източник"', async () => {
      const res = await productPOST(req({ name: 'Нов крем', price: 9.9, supplier_id: STORE, needs_label: false }))
      expect(res.status).toBe(200)
      expect(mocks.adminInsert).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Нов крем', price: 9.9, status: 'active', quantity_on_hand: 0, source: 'Temu', needs_label: false,
      }))
      const body = await res.json()
      expect(body.suggested.supplier_id).toBe(STORE)
    })

    it('before the label_kind migration it is made on needs_label alone', async () => {
      mocks.insertErrors = [{ code: 'PGRST204', message: "Could not find the 'label_kind' column of 'products' in the schema cache" }]
      const res = await productPOST(req({ name: 'Нов крем', price: 9.9, label_kind: 'price' }))
      expect(res.status).toBe(200)
      expect(mocks.adminInsert).toHaveBeenNthCalledWith(1, expect.objectContaining({ label_kind: 'price', needs_label: false }))
      expect(mocks.adminInsert.mock.calls[1][0]).not.toHaveProperty('label_kind')
      expect(mocks.adminInsert.mock.calls[1][0]).toMatchObject({ needs_label: false })
    })

    it('400 without a sale price', async () => {
      expect((await productPOST(req({ name: 'Нов крем', price: 0 }))).status).toBe(400)
      expect(mocks.adminInsert).not.toHaveBeenCalled()
    })
  })
})
