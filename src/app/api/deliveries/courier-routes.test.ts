import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Courier API routes (stage 2): "Предаване", "Вземи от куриера", "Взех го", and the
// waybill, pickup, offices and tracking calls. The courier work itself is in
// src/lib/couriers/service.ts (service.test.ts); here: who gets in, what is accepted,
// and that a courier's message reaches the screen as 400.

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@test.bg', role: 'admin', display_name: 'Админ', is_active: true, store_id: null }
const SELLER = { id: '66666666-6666-4666-8666-666666666666', email: 'seller@test.bg', role: 'seller', display_name: 'Продавач', is_active: true, store_id: '55555555-5555-4555-8555-555555555555' }
const TRIP = '33333333-3333-4333-8333-333333333333'
const SHIP = '44444444-4444-4444-8444-444444444444'
const STORE = '55555555-5555-4555-8555-555555555555'
const PERSON = '77777777-7777-4777-8777-777777777777'

function query(result: unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) q[m] = () => q
  q.single = () => Promise.resolve(result)
  q.maybeSingle = () => Promise.resolve(result)
  return q
}

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string },
  profile: null as null | Record<string, unknown>,
  adminRpc: vi.fn(),
  logAction: vi.fn(),
  createWaybill: vi.fn(),
  cancelWaybill: vi.fn(),
  waybillLabel: vi.fn(),
  requestPickup: vi.fn(),
  officesFor: vi.fn(),
  sync: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: (table: string) => {
      if (table === 'users') return query({ data: mocks.profile })
      throw new Error(`unexpected table ${table}`)
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.adminRpc }) }))
vi.mock('@/lib/audit', () => ({ logAction: mocks.logAction }))
vi.mock('@/lib/couriers/service', async () => {
  const types = await import('@/lib/couriers/types')
  return {
    CourierError: types.CourierError,
    createWaybill: mocks.createWaybill,
    cancelWaybill: mocks.cancelWaybill,
    waybillLabel: mocks.waybillLabel,
    requestPickup: mocks.requestPickup,
    officesFor: mocks.officesFor,
    syncCourierStatuses: mocks.sync,
  }
})

import { CourierError } from '@/lib/couriers/types'
import { POST as handoverPOST } from './trips/[id]/handover/route'
import { POST as pickupPOST } from './trips/[id]/pickup/route'
import { POST as collectPOST } from './shipments/[id]/collect/route'
import { POST as createPOST } from './shipments/[id]/waybill/create/route'
import { POST as cancelPOST } from './shipments/[id]/waybill/cancel/route'
import { GET as labelGET } from './shipments/[id]/waybill/label/route'
import { GET as officesGET } from './couriers/offices/route'
import { POST as syncPOST } from './couriers/sync/route'
import { POST as collectedPOST } from '../shipments/[id]/collected/route'

const req = (body: unknown) => ({ json: async () => body }) as unknown as Request
const params = <T,>(p: T) => ({ params: Promise.resolve(p) })

describe('courier routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('DELIVERIES_ENABLED', 'all')
    mocks.user = { id: ADMIN.id }
    mocks.profile = { ...ADMIN }
    mocks.adminRpc.mockResolvedValue({ data: null, error: null })
  })
  afterEach(() => vi.unstubAllEnvs())

  describe('Предаване', () => {
    const body = { mode: 'dropoff', person_id: PERSON, date: '2026-12-04', from: '10:00', to: '12:00', office_code: '1127', office_name: 'Еконт София – Витоша' }

    it('saves how, who and when', async () => {
      expect((await handoverPOST(req(body), params({ id: TRIP }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('set_trip_handover', {
        p_trip_id: TRIP, p_user: ADMIN.id, p_mode: 'dropoff', p_person: PERSON, p_date: '2026-12-04',
        p_from: '10:00', p_to: '12:00', p_office_code: '1127', p_office_name: 'Еконт София – Витоша',
      })
      expect(mocks.logAction.mock.calls[0][0].details).toBe('Занасяме в офис Еконт София – Витоша, 2026-12-04 10:00–12:00')
    })

    it('"from" must be before "to"; a seller cannot; the database message reaches the screen', async () => {
      expect((await handoverPOST(req({ ...body, from: '12:00', to: '10:00' }), params({ id: TRIP }))).status).toBe(400)
      expect((await handoverPOST(req({ ...body, mode: 'boat' }), params({ id: TRIP }))).status).toBe(400)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Курс К-000012 е с наш шофьор: няма предаване на куриер' } })
      const res = await handoverPOST(req(body), params({ id: TRIP }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Курс К-000012 е с наш шофьор: няма предаване на куриер')
      mocks.profile = { ...SELLER }
      expect((await handoverPOST(req(body), params({ id: TRIP }))).status).toBe(403)
    })
  })

  describe('Вземи от куриера', () => {
    it('needs a destination for a note; an empty note clears', async () => {
      expect((await collectPOST(req({ note: 'кашон от Арома', to_store_id: null }), params({ id: SHIP }))).status).toBe(400)
      expect(mocks.adminRpc).not.toHaveBeenCalled()
      expect((await collectPOST(req({ note: ' кашон от Арома ', to_store_id: STORE }), params({ id: SHIP }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenLastCalledWith('set_shipment_collect', { p_shipment_id: SHIP, p_user: ADMIN.id, p_note: 'кашон от Арома', p_to_store: STORE })
      expect((await collectPOST(req({ note: '', to_store_id: STORE }), params({ id: SHIP }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenLastCalledWith('set_shipment_collect', { p_shipment_id: SHIP, p_user: ADMIN.id, p_note: '', p_to_store: null })
    })

    it('"Взех го": the store ticks it; the database checks it is their store', async () => {
      mocks.user = { id: SELLER.id }
      mocks.profile = { ...SELLER }
      mocks.adminRpc.mockResolvedValue({ data: { collected: true }, error: null })
      expect((await collectedPOST(req({}), params({ id: SHIP }))).status).toBe(200)
      expect(mocks.adminRpc).toHaveBeenCalledWith('mark_shipment_collected', { p_shipment_id: SHIP, p_user: SELLER.id })
      expect(mocks.logAction).toHaveBeenCalledTimes(1)
      // Twice: nothing new, nothing logged.
      mocks.adminRpc.mockResolvedValue({ data: { collected: false }, error: null })
      expect((await collectedPOST(req({}), params({ id: SHIP }))).status).toBe(200)
      expect(mocks.logAction).toHaveBeenCalledTimes(1)
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Пратката не е за вашия обект' } })
      expect((await collectedPOST(req({}), params({ id: SHIP }))).status).toBe(400)
      mocks.profile = { ...SELLER, is_active: false }
      expect((await collectedPOST(req({}), params({ id: SHIP }))).status).toBe(403)
      mocks.user = null
      expect((await collectedPOST(req({}), params({ id: SHIP }))).status).toBe(401)
    })
  })

  describe('Товарителница през куриера', () => {
    it('a courier message (no key, not packed) is a 400 with its text; ours is a 500', async () => {
      mocks.createWaybill.mockResolvedValue({ number: '1051604532816', price: 8.23, currency: 'EUR' })
      const ok = await createPOST(req({ weight_kg: 4 }), params({ id: SHIP }))
      expect(ok.status).toBe(200)
      expect(mocks.createWaybill).toHaveBeenCalledWith(expect.anything(), SHIP, ADMIN.id, 4)
      expect((await ok.json()).number).toBe('1051604532816')

      mocks.createWaybill.mockRejectedValue(new CourierError('Няма ключ за Еконт: въведете товарителницата на ръка.'))
      const nokey = await createPOST(req({}), params({ id: SHIP }))
      expect(nokey.status).toBe(400)
      expect((await nokey.json()).error).toBe('Няма ключ за Еконт: въведете товарителницата на ръка.')

      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      mocks.createWaybill.mockRejectedValue(new Error('boom'))
      const ours = await createPOST(req({}), params({ id: SHIP }))
      expect(ours.status).toBe(500)
      expect((await ours.json()).error).toBe('Товарителницата не беше създадена')
      expect((await createPOST(req({ weight_kg: -1 }), params({ id: SHIP }))).status).toBe(400)
    })

    it('cancel, label and pickup go through the courier; a seller cannot', async () => {
      mocks.cancelWaybill.mockResolvedValue(undefined)
      expect((await cancelPOST(req({}), params({ id: SHIP }))).status).toBe(200)
      mocks.waybillLabel.mockResolvedValue({ number: '1', label: { pdf: new TextEncoder().encode('%PDF').buffer } })
      const pdf = await labelGET(req({}), params({ id: SHIP }))
      expect(pdf.headers.get('content-type')).toBe('application/pdf')
      mocks.waybillLabel.mockResolvedValue({ number: '1', label: { url: 'https://demo.econt.com/label.pdf' } })
      const link = await labelGET(req({}), params({ id: SHIP }))
      expect([302, 307]).toContain(link.status)
      mocks.waybillLabel.mockRejectedValue(new CourierError('Пратката няма товарителница'))
      const none = await labelGET(req({}), params({ id: SHIP }))
      expect(none.status).toBe(400)
      expect(await none.text()).toContain('Пратката няма товарителница')

      mocks.requestPickup.mockResolvedValue({ id: '9001', warning: null })
      expect((await pickupPOST(req({}), params({ id: TRIP }))).status).toBe(200)
      mocks.requestPickup.mockRejectedValue(new CourierError('В „Предаване“ изберете ден и часове'))
      expect((await pickupPOST(req({}), params({ id: TRIP }))).status).toBe(400)

      mocks.profile = { ...SELLER }
      expect((await cancelPOST(req({}), params({ id: SHIP }))).status).toBe(403)
      expect((await pickupPOST(req({}), params({ id: TRIP }))).status).toBe(403)
    })

    it('offices need a known courier; tracking never fails the screen', async () => {
      mocks.officesFor.mockResolvedValue({ offices: [{ code: '1', name: 'Витоша', address: '', uses: 3 }], reason: null })
      expect((await officesGET(new Request('http://x/api/deliveries/couriers/offices?carrier=econt'))).status).toBe(200)
      expect((await officesGET(new Request('http://x/api/deliveries/couriers/offices?carrier=dhl'))).status).toBe(400)

      mocks.sync.mockResolvedValue({ checked: 2, arrived: 1, errors: [] })
      expect(await (await syncPOST()).json()).toEqual({ checked: 2, arrived: 1, errors: [] })
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      mocks.sync.mockRejectedValue(new Error('down'))
      const down = await syncPOST()
      expect(down.status).toBe(200)
      expect((await down.json()).arrived).toBe(0)
    })
  })
})
