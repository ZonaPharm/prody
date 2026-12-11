import { describe, expect, it, vi } from 'vitest'
import { partyOf } from './index'
import { PIGEON_DELIVERED, boxSize, packagesOf, pigeonClient, pigeonErrorText, pigeonPhone } from './pigeon'

/**
 * Пиджън Експрес on a fake API shaped as in their OpenAPI 1.0.34
 * (https://api-docs.pigeonexpress.com/openapi.yaml). Each test has its own base URL,
 * because towns and offices are cached per server instance.
 */

const office = partyOf({ name: 'Офис', city: 'София', post_code: '1000', street: 'бул. Витоша 1', phone: '0888123456', contact_name: 'Иван' }, {})
const varna = partyOf({ name: 'Варна', city: 'Варна', post_code: '9000', street: 'ул. Преслав 12А', phone: '0888 123 457', contact_name: 'Мария' }, {})

type Answer = { status?: number; body?: unknown; type?: string }

/** Answers by the first route whose text is in "METHOD url"; remembers every call. */
function fakeApi(routes: Record<string, Answer | ((body: any) => Answer)>) {
  const calls: { method: string; url: string; body: any; headers: any }[] = []
  const fn = vi.fn(async (url: string, req: any) => {
    const method = req?.method ?? 'GET'
    const body = req?.body ? JSON.parse(req.body) : undefined
    calls.push({ method, url, body, headers: req?.headers })
    const key = Object.keys(routes).find(k => `${method} ${url}`.includes(k))
    const r = key ? routes[key] : { status: 404, body: { success: false, message: 'Не е намерено' } }
    const a = typeof r === 'function' ? r(body) : r
    const status = a.status ?? 200
    return {
      ok: status < 400,
      status,
      headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? a.type ?? 'application/json' : null) },
      json: async () => a.body,
      arrayBuffer: async () => new TextEncoder().encode('%PDF').buffer,
    }
  })
  return { fn: fn as unknown as typeof fetch, calls }
}

const CITIES = {
  'postal_code=1000': { body: { success: true, data: [{ id: 68134, name: 'София', type: 'град', postal_code: '1000' }] } },
  'postal_code=9000': { body: { success: true, data: [{ id: 10135, name: 'Варна', type: 'град', postal_code: '9000' }] } },
}

let n = 0
const client = (routes: Record<string, Answer | ((body: any) => Answer)>, env: Record<string, string> = {}) => {
  const api = fakeApi(routes)
  const baseUrl = `https://pigeon${++n}.test/v1`
  return { c: pigeonClient({ apiKey: 'k', apiSecret: 's', baseUrl }, api.fn, env), calls: api.calls, baseUrl }
}

describe('Пиджън', () => {
  it('phones as their plugin sends them; boxes share the weight', () => {
    expect(pigeonPhone('0888 123 457')).toBe('359888123457')
    expect(pigeonPhone('+359 888 123 457')).toBe('359888123457')
    expect(pigeonPhone('00359888123457')).toBe('359888123457')
    expect(pigeonPhone('02 981 2345')).toBe('35929812345')
    expect(packagesOf(3, 5)).toEqual([
      { weight: 1.67, length: 40, width: 30, height: 30 },
      { weight: 1.67, length: 40, width: 30, height: 30 },
      { weight: 1.67, length: 40, width: 30, height: 30 },
    ])
    expect(packagesOf(2, 0)[0].weight).toBe(0.1)
    expect(boxSize('50x40х30')).toEqual({ length: 50, width: 40, height: 30 })
    expect(boxSize('голям')).toEqual({ length: 40, width: 30, height: 30 })
  })

  it('makes a waybill: price checked first, then created; our number as external reference', async () => {
    const { c, calls, baseUrl } = client({
      ...CITIES,
      'POST https://pigeon1.test/v1/shipments/calculate': { body: { success: true, data: { total_price: 6.9, currency: 'EUR' } } },
      'POST https://pigeon1.test/v1/shipments': { status: 201, body: { success: true, data: { reference_number: '457341228749', packages: [{ tracking_number: '457341228749-1' }] } } },
    })
    expect(await c.createWaybill({ sender: office, receiver: varna, parcels: 2, weightKg: 4, description: 'Аптечни стоки', reference: 'П-000045' }))
      .toEqual({ number: '457341228749', price: 6.9, currency: 'EUR' })

    const create = calls.find(x => x.method === 'POST' && x.url === `${baseUrl}/shipments`)!
    expect(create.headers).toMatchObject({ 'X-API-Key': 'k', 'X-API-Secret': 's', 'Content-Type': 'application/json' })
    expect(create.body).toEqual({
      receiver_name: 'Зона Фарма Варна',
      receiver_phone: '359888123457',
      pickup_type: 'address',
      pickup_address: { city_id: 68134, additional_info: 'бул. Витоша 1', postal_code: '1000', contact_name: 'Иван', contact_phone: '359888123456' },
      delivery_type: 'address',
      delivery_address: { city_id: 10135, additional_info: 'ул. Преслав 12А', postal_code: '9000', contact_name: 'Мария', contact_phone: '359888123457' },
      packages: [{ weight: 2, length: 40, width: 30, height: 30 }, { weight: 2, length: 40, width: 30, height: 30 }],
      inventory_items: [{ description: 'Аптечни стоки', quantity: 2 }],
      service_type: 'standard',
      who_pays: 'sender',
      external_reference: 'П-000045',
    })
    // The price is asked with the very same request, before anything is created.
    const quote = calls.find(x => x.url.endsWith('/shipments/calculate'))!
    expect(calls.indexOf(quote)).toBeLessThan(calls.indexOf(create))
    expect(quote.body).toEqual(create.body)
  })

  it('dropping off: from the chosen Пиджън office; a refused price creates nothing', async () => {
    const ok = client({
      ...CITIES,
      '/shipments/calculate': { body: { success: true, data: { total_price: 5, currency: 'EUR' } } },
      'POST https://pigeon2.test/v1/shipments': { status: 201, body: { success: true, data: { reference_number: '1' } } },
    })
    await ok.c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 2, description: 'x', reference: 'x', dropoffOffice: '1001' })
    expect(ok.calls.at(-1)!.body).toMatchObject({ pickup_type: 'office', pickup_office_id: 1001 })
    expect(ok.calls.at(-1)!.body.pickup_address).toBeUndefined()

    const bad = client({
      ...CITIES,
      '/shipments/calculate': { status: 422, body: { success: false, message: 'Грешка при валидация', errors: { 'delivery_address.city_id': ['Невалиден град.'], 'packages.0.weight': ['Теглото е твърде голямо.'] } } },
    })
    await expect(bad.c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 99, description: 'x', reference: 'x' }))
      .rejects.toThrow('Пиджън: Невалиден град.; Теглото е твърде голямо.')
    expect(bad.calls.some(x => x.method === 'POST' && x.url.endsWith('/v1/shipments'))).toBe(false)
  })

  it('a town it does not know, a wrong key, a busy request, no answer: one line each', async () => {
    const town = client({ '/cities': { body: { success: true, data: [] } } })
    await expect(town.c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 1, description: 'x', reference: 'x' }))
      .rejects.toThrow('Пиджън не познава град София (п.к. 1000). Проверете града и пощенския код (Настройки → Магазини).')
    const key = client({ '/offices': { status: 401, body: { success: false, message: 'Невалидни API ключ или секрет', status_code: 401 } } })
    await expect(key.c.offices('')).rejects.toThrow('Пиджън не прие ключа в реалната среда. Ако ключовете са тестови, добавете PIGEON_DEMO=1; иначе проверете PIGEON_API_KEY и PIGEON_API_SECRET (ключ 1 знака, секрет 1 знака). Пиджън: „Невалидни API ключ или секрет“.')
    const demo = pigeonClient({ apiKey: 'k', apiSecret: 's', baseUrl: 'https://api-demo.pigeonexpress.com/v1' }, fakeApi({ '/offices': { status: 401, body: { success: false } } }).fn)
    await expect(demo.offices('')).rejects.toThrow(/^Пиджън не прие ключа в тестовата среда \(PIGEON_DEMO=1\)/)
    const busy = client({ '/cancel': { status: 409, body: { success: false, message: 'x' } } })
    await expect(busy.c.cancelWaybill('1')).rejects.toThrow(/^Пиджън още обработва същата заявка/)
    const api = pigeonClient({ apiKey: 'k', apiSecret: 's', baseUrl: 'https://down.test/v1' }, (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch)
    await expect(api.offices('')).rejects.toThrow(/^Пиджън не отговаря/)
    expect(pigeonErrorText({ success: false, message: 'Пратката не може да бъде отказана в текущия статус', errors: [] }))
      .toBe('Пратката не може да бъде отказана в текущия статус')
  })

  it('a town is found by name when the post code gives several', async () => {
    const { c, calls } = client({
      'postal_code=9000': { body: { success: true, data: [{ id: 1, name: 'Варна', type: 'град' }, { id: 2, name: 'Аксаково', type: 'град' }] } },
      'postal_code=1000': { body: { success: true, data: [] } },
      'name=': { body: { success: true, data: [{ id: 3, name: 'София', type: 'град' }, { id: 4, name: 'София', type: 'село' }] } },
      '/shipments/calculate': { body: { success: true, data: {} } },
      '/v1/shipments': { status: 201, body: { success: true, data: { reference_number: '9' } } },
    })
    expect((await c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 1, description: 'x', reference: 'x' })).price).toBeNull()
    const sent = calls.at(-1)!.body
    expect(sent.pickup_address.city_id).toBe(3)
    expect(sent.delivery_address.city_id).toBe(1)
  })

  it('cancel, the A4 label, and the offices of the town, all pages', async () => {
    const { c, calls, baseUrl } = client({
      ...CITIES,
      '/cancel': { body: { success: true, data: { reference_number: '9', status_code: 'shipment_cancelled' } } },
      '/label': { type: 'application/pdf' },
      'name=%D0%A1%D0%BE%D1%84%D0%B8%D1%8F': { body: { success: true, data: [{ id: 68134, name: 'София', type: 'град' }] } },
      'page=1&city_id=68134': { body: { success: true, data: [{ id: 1001, name: 'Пиджън Витоша', type: 'office', address: 'бул.  Витоша 2' }], meta: { current_page: 1, last_page: 2 } } },
      'page=2&city_id=68134': { body: { success: true, data: [{ id: 1002, name: 'Пиджън Младост', type: 'office', address: 'ж.к. Младост' }], meta: { current_page: 2, last_page: 2 } } },
    })
    await c.cancelWaybill('457341228749')
    expect(calls[0]).toMatchObject({ method: 'POST', url: `${baseUrl}/shipments/457341228749/cancel` })

    const label = await c.label('457341228749')
    expect('pdf' in label && label.pdf.byteLength).toBe(4)
    expect(calls[1].url).toBe(`${baseUrl}/shipments/457341228749/label?format=a4`)

    expect(await c.offices('София')).toEqual([
      { code: '1001', name: 'Пиджън Витоша', address: 'бул. Витоша 2' },
      { code: '1002', name: 'Пиджън Младост', address: 'ж.к. Младост' },
    ])
    expect(calls.filter(x => x.url.includes('/offices')).every(x => x.url.includes('type=office'))).toBe(true)
  })

  it('tracking: only "delivered to the receiver" is delivered; unknown numbers are skipped', async () => {
    const { c, calls } = client({
      '/track/bulk': { body: { success: true, data: {
        '1': { found: true, reference_number: '1', status: 'Доставена', status_code: PIGEON_DELIVERED, delivery_date: '2026-12-05T15:00:00+02:00',
          tracking: [{ status: 'Регистрирана пратка', status_code: 'shipment_registered', created_at: '2026-12-04T10:00:00+02:00' }] },
        '2': { found: true, reference_number: '2', status: 'Приета в офис', status_code: 'shipment_accepted_in_office', delivery_date: null,
          tracking: [{ status: 'Регистрирана пратка', created_at: '2026-12-04T10:00:00+02:00' }, { status: 'Приета в офис', created_at: '2026-12-04T14:29:25+02:00' }] },
        '3': { found: false, error: 'Пратката не е намерена.' },
      } } },
    })
    expect(await c.track!(['1', '2', '3'])).toEqual([
      { number: '1', status: 'Доставена', delivered: true, at: '2026-12-05T13:00:00.000Z' },
      { number: '2', status: 'Приета в офис', delivered: false, at: '2026-12-04T12:29:25.000Z' },
    ])
    expect(calls[0].body).toEqual({ references: ['1', '2', '3'] })
    const many = Array.from({ length: 150 }, (_, i) => String(i))
    await c.track!(many)
    expect(calls.slice(1).map(x => x.body.references.length)).toEqual([100, 50])
  })

  it('asks a courier to come for the registered waybills', async () => {
    const { c, calls } = client({
      ...CITIES,
      '/courier-requests': { status: 201, body: { success: true, data: { request_number: 'CR-77', status: { code: 'courier_request_pending', name: 'Чакаща' } } } },
    })
    expect(await c.requestPickup!({ sender: office, numbers: ['1', '2'], parcels: 3, weightKg: 6, date: '2026-12-07', from: '13:00', to: '17:00' }))
      .toEqual({ id: 'CR-77', warning: null })
    expect(calls.at(-1)!.body).toEqual({
      pickup_city_id: 68134,
      pickup_additional_info: 'бул. Витоша 1',
      requested_pickup_date: '2026-12-07',
      requested_pickup_time_type: 'interval',
      requested_pickup_time_from: '13:00',
      requested_pickup_time_to: '17:00',
      contact_name: 'Иван',
      contact_phone: '359888123456',
      company_name: 'Зона Фарма Офис',
      shipment_references: ['1', '2'],
      package_type: 'standard',
      estimated_weight: 6,
    })
  })
})
