import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWaybill, officesFor, requestPickup, syncCourierStatuses } from './service'

/**
 * The courier steps with our data, on a fake database and a fake Еконт: each check
 * says what is missing in one line, and nothing is left half done.
 */

const OFFICE = { id: 'o', name: 'Офис', city: 'София', post_code: '1000', street: 'бул. Витоша 1', phone: '0888123456', contact_name: 'Иван', is_warehouse: true, is_active: true }
const VARNA = { id: 'v', name: 'Варна', city: 'Варна', post_code: '9000', street: 'ул. Преслав 12', phone: '0888123457', contact_name: 'Мария' }

type Tables = Record<string, { data: any; error?: any }>

/** A Supabase client stand-in: every chain resolves to its table's answer. */
function fakeAdmin(tables: Tables, rpc: ReturnType<typeof vi.fn> = vi.fn(async (): Promise<{ data: any; error: any }> => ({ data: null, error: null }))) {
  const updates: { table: string; row: any }[] = []
  const from = (table: string) => {
    const answer = () => Promise.resolve(tables[table] ?? { data: null })
    const q: any = {}
    for (const m of ['select', 'eq', 'not', 'is', 'in', 'order', 'limit']) q[m] = () => q
    q.maybeSingle = answer
    q.single = answer
    q.then = (ok: any, bad: any) => answer().then(ok, bad)
    q.update = (row: any) => { updates.push({ table, row }); return q }
    return q
  }
  return { admin: { from, rpc }, rpc, updates }
}

const econtEnv = () => {
  vi.stubEnv('ECONT_USERNAME', 'u')
  vi.stubEnv('ECONT_PASSWORD', 'p')
  vi.stubEnv('ECONT_DEMO', '1')
}

function econtFetch(answers: Record<string, unknown>) {
  const calls: { url: string; body: any }[] = []
  const fn = vi.fn(async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body) })
    const key = Object.keys(answers).find(k => url.includes(k))
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (key ? answers[key] : {}) }
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

const packed = (over: any = {}) => ({
  id: 's', number: 45, status: 'packed', box_count: 2, waybill_number: null, arrived_at: null, trip_id: 't', store: VARNA,
  trip: { id: 't', number: 12, status: 'open', carrier: 'econt', handover_mode: 'pickup', handover_office_code: null },
  ...over,
})

describe('courier service', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    for (const k of ['ECONT_USERNAME', 'ECONT_PASSWORD', 'SPEEDY_USERNAME', 'SPEEDY_PASSWORD', 'PIGEON_API_KEY', 'PIGEON_API_SECRET']) vi.stubEnv(k, '')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  describe('Създай товарителница', () => {
    it('without keys: the one line to type it by hand', async () => {
      const { admin } = fakeAdmin({ shipments: { data: packed() } })
      await expect(createWaybill(admin, 's', 'u1')).rejects.toThrow('Няма ключ за Еконт: въведете товарителницата на ръка.')
    })

    it('checks packing, the drop-off office and both addresses first', async () => {
      econtEnv()
      const calls = econtFetch({})
      await expect(createWaybill(fakeAdmin({ shipments: { data: packed({ status: 'packing' }) } }).admin, 's', 'u1'))
        .rejects.toThrow('Първо опаковайте П-000045: броят кашони влиза в товарителницата')
      await expect(createWaybill(fakeAdmin({ shipments: { data: packed({ trip: { ...packed().trip, handover_mode: 'dropoff' } }) } }).admin, 's', 'u1'))
        .rejects.toThrow('Изберете офиса на Еконт, където ще занесете кашоните („Предаване“)')
      await expect(createWaybill(fakeAdmin({ shipments: { data: packed({ store: { ...VARNA, post_code: null } }) }, stores: { data: OFFICE } }).admin, 's', 'u1'))
        .rejects.toThrow('Липсва адрес за куриера. Варна: няма пощенски код (Настройки → Магазини).')
      await expect(createWaybill(fakeAdmin({ shipments: { data: packed({ waybill_number: '1' }) } }).admin, 's', 'u1'))
        .rejects.toThrow('Пратка П-000045 вече има товарителница 1')
      expect(calls).toHaveLength(0)
    })

    it('saves the number and price; if saving fails, it is cancelled at the courier', async () => {
      econtEnv()
      const calls = econtFetch({ createLabel: { label: { shipmentNumber: 1051604532816, totalPrice: 8.23, currency: 'EUR' } } })
      const ok = fakeAdmin({ shipments: { data: packed() }, stores: { data: OFFICE } })
      expect(await createWaybill(ok.admin, 's', 'u1')).toEqual({ number: '1051604532816', price: 8.23, currency: 'EUR' })
      expect(ok.rpc).toHaveBeenCalledWith('set_shipment_waybill', { p_shipment_id: 's', p_user: 'u1', p_number: '1051604532816', p_price: 8.23 })
      expect(calls[0].body.label).toMatchObject({ packCount: 2, weight: 4, orderNumber: 'П-000045' })

      const bad = fakeAdmin({ shipments: { data: packed() }, stores: { data: OFFICE } }, vi.fn(async () => ({ data: null, error: { message: 'Курсът е тръгнал' } })))
      await expect(createWaybill(bad.admin, 's', 'u1')).rejects.toThrow('Товарителница 1051604532816 не беше записана и е отказана при Еконт: Курсът е тръгнал')
      expect(calls.at(-1)!.url).toContain('deleteLabels')
      expect(calls.at(-1)!.body).toEqual({ shipmentNumbers: ['1051604532816'] })
    })
  })

  it('Поръчай куриер: needs "идва в Офис", day and hours, and every waybill', async () => {
    econtEnv()
    const calls = econtFetch({ requestCourier: { courierRequestID: 777 } })
    const trip = (over: any = {}) => ({
      id: 't', number: 12, status: 'open', carrier: 'econt', handover_mode: 'pickup', handover_date: '2026-12-04', handover_from: '13:00:00', handover_to: '17:00:00',
      shipments: [{ status: 'packed', box_count: 2, waybill_number: '1' }, { status: 'packed', box_count: 1, waybill_number: '2' }, { status: 'cancelled', box_count: null, waybill_number: null }],
      ...over,
    })
    await expect(requestPickup(fakeAdmin({ trips: { data: trip({ handover_mode: 'dropoff' }) } }).admin, 't', 'u1')).rejects.toThrow('В „Предаване“ изберете „Еконт идва в Офис“')
    await expect(requestPickup(fakeAdmin({ trips: { data: trip({ handover_to: null }) } }).admin, 't', 'u1')).rejects.toThrow('В „Предаване“ изберете ден и часове')
    await expect(requestPickup(fakeAdmin({ trips: { data: trip({ shipments: [{ status: 'packed', box_count: 1, waybill_number: null }] }) } }).admin, 't', 'u1'))
      .rejects.toThrow('1 пратка няма товарителница')
    const ok = fakeAdmin({ trips: { data: trip() }, stores: { data: OFFICE } })
    expect(await requestPickup(ok.admin, 't', 'u1')).toMatchObject({ id: '777' })
    expect(calls[0].body).toMatchObject({ requestTimeFrom: '2026-12-04 13:00:00', requestTimeTo: '2026-12-04 17:00:00', shipmentPackCount: 3, attachShipments: ['1', '2'] })
    expect(ok.rpc).toHaveBeenCalledWith('set_trip_pickup_request', { p_trip_id: 't', p_user: 'u1', p_request_id: '777' })
  })

  it('offices: the most used first, also without keys (then only the used ones)', async () => {
    const used = { data: [
      { handover_office_code: null, handover_office_name: 'Еконт Младост' },
      { handover_office_code: '2', handover_office_name: 'Еконт Витоша' },
      { handover_office_code: '2', handover_office_name: 'Еконт Витоша' },
    ] }
    const none = await officesFor(fakeAdmin({ trips: used }).admin, 'econt')
    expect(none.reason).toBe('Няма ключ за Еконт: въведете товарителницата на ръка.')
    expect(none.offices.map(o => [o.name, o.uses])).toEqual([['Еконт Витоша', 2], ['Еконт Младост', 1]])

    econtEnv()
    econtFetch({ getOffices: { offices: [
      { code: '1', name: 'Еконт Бояна', address: { fullAddress: 'ул. 1', city: { name: 'София' } } },
      { code: '2', name: 'Еконт Витоша', address: { fullAddress: 'бул. Витоша 2', city: { name: 'София' } } },
      { code: '3', name: 'Еконт Варна', address: { fullAddress: 'x', city: { name: 'Варна' } } },
    ] } })
    const keyed = await officesFor(fakeAdmin({ trips: used, stores: { data: OFFICE } }).admin, 'econt')
    expect(keyed.reason).toBeNull()
    expect(keyed.offices.map(o => o.name)).toEqual(['Еконт Витоша', 'Еконт Младост', 'Еконт Бояна'])
  })

  it('tracking: saves the courier step; delivered ones become "Получена"', async () => {
    econtEnv()
    econtFetch({ getShipmentStatuses: { shipmentStatuses: [
      { status: { shipmentNumber: '1', shortDeliveryStatus: 'Доставена', deliveryTime: 1796248800000, trackingEvents: [] } },
      { status: { shipmentNumber: '2', shortDeliveryStatus: 'Пътува', deliveryTime: null, trackingEvents: [] } },
    ] } })
    const rpc = vi.fn(async () => ({ data: { arrived: true }, error: null }))
    const db = fakeAdmin({ shipments: { data: [
      { id: 'a', number: 1, carrier: 'econt', waybill_number: '1', sent_by: 'driver' },
      { id: 'b', number: 2, carrier: 'econt', waybill_number: '2', sent_by: 'driver' },
      { id: 'c', number: 3, carrier: 'speedy', waybill_number: '9', sent_by: 'driver' },
    ] } }, rpc)
    expect(await syncCourierStatuses(db.admin)).toEqual({ checked: 2, arrived: 1, errors: [] })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('mark_shipment_arrived', { p_shipment_id: 'a', p_user: 'driver', p_source: 'courier' })
    expect(db.updates.map(u => u.row.carrier_status)).toEqual(['Доставена', 'Пътува'])
  })
})
