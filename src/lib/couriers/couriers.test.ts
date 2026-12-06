import { describe, expect, it, vi } from 'vitest'
import { couriersWithKeys, missingKeyText, econtKeys, pigeonKeys, speedyKeys } from './keys'
import { courierClient, missingAddressText, partyOf } from './index'
import { econtErrorText, splitStreet } from './econt'
import { SPEEDY_DELIVERED, sofiaIso } from './speedy'

const office = partyOf({ name: 'Офис', city: 'София', post_code: '1000', street: 'бул. Витоша 1', phone: '0888123456', contact_name: 'Иван' }, {})
const varna = partyOf({ name: 'Варна', city: 'Варна', post_code: '9000', street: 'ул. Преслав 12А', phone: '0888123457', contact_name: 'Мария' }, {})

/** A fetch that answers with `body` and remembers what it was asked. */
function fakeFetch(body: unknown, init: { status?: number; type?: string } = {}) {
  const calls: { url: string; body: any; headers: any }[] = []
  const fn = vi.fn(async (url: string, req: any) => {
    calls.push({ url, body: JSON.parse(req.body), headers: req.headers })
    const isPdf = init.type === 'application/pdf'
    return {
      ok: (init.status ?? 200) < 400,
      status: init.status ?? 200,
      headers: { get: () => init.type ?? 'application/json' },
      json: async () => body,
      arrayBuffer: async () => (isPdf ? new TextEncoder().encode('%PDF').buffer : new ArrayBuffer(0)),
    }
  })
  return { fn: fn as unknown as typeof fetch, calls }
}

describe('keys', () => {
  it('no keys, no client: one line to type it by hand', () => {
    expect(couriersWithKeys({})).toEqual({ econt: false, speedy: false, pigeon: false })
    expect(courierClient('econt', {}).client).toBeNull()
    expect(courierClient('econt', {}).reason).toBe('Няма ключ за Еконт: въведете товарителницата на ръка.')
    expect(missingKeyText('speedy')).toBe('Няма ключ за Спиди: въведете товарителницата на ръка.')
  })

  it('Еконт: production unless ECONT_DEMO; Спиди: service 505 unless set', () => {
    expect(econtKeys({ ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p' })?.baseUrl).toBe('https://ee.econt.com/services')
    expect(econtKeys({ ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p', ECONT_DEMO: '1' })?.baseUrl).toBe('https://demo.econt.com/ee/services')
    expect(econtKeys({ ECONT_USERNAME: 'u', ECONT_PASSWORD: ' ' })).toBeNull()
    expect(speedyKeys({ SPEEDY_USERNAME: 'u', SPEEDY_PASSWORD: 'p' })).toMatchObject({ serviceId: 505, clientId: null })
    expect(speedyKeys({ SPEEDY_USERNAME: 'u', SPEEDY_PASSWORD: 'p', SPEEDY_SERVICE_ID: '2', SPEEDY_CLIENT_ID: '77' })).toMatchObject({ serviceId: 2, clientId: 77 })
  })

  it('Пиджън: a client with keys; production unless PIGEON_DEMO', () => {
    expect(courierClient('pigeon', { PIGEON_API_KEY: 'k', PIGEON_API_SECRET: 's' }).client?.carrier).toBe('pigeon')
    expect(pigeonKeys({ PIGEON_API_KEY: 'k', PIGEON_API_SECRET: 's' })?.baseUrl).toBe('https://api.pigeonexpress.com/v1')
    expect(pigeonKeys({ PIGEON_API_KEY: 'k', PIGEON_API_SECRET: 's', PIGEON_DEMO: '1' })?.baseUrl).toBe('https://api-demo.pigeonexpress.com/v1')
    expect(pigeonKeys({ PIGEON_API_KEY: ' "k1" ', PIGEON_API_SECRET: "'s1'" })).toMatchObject({ apiKey: 'k1', apiSecret: 's1' })
    expect(courierClient('pigeon', {}).reason).toBe('Няма ключ за Пиджън: въведете товарителницата на ръка.')
  })
})

describe('store addresses', () => {
  it('says what is missing, in one line', () => {
    expect(missingAddressText({ name: 'Варна', city: 'Варна', post_code: '9000', street: 'ул. Преслав 12', phone: '1', contact_name: 'М' })).toBeNull()
    expect(missingAddressText({ name: 'Варна', city: 'Варна', street: 'x', contact_name: 'М' }))
      .toBe('Варна: няма пощенски код и телефон (Настройки → Магазини)')
  })

  it('the name on the parcel carries the company', () => {
    expect(varna.name).toBe('Зона Фарма Варна')
    expect(partyOf({ name: 'Варна' }, { COURIER_SENDER_NAME: 'ЗФ' }).name).toBe('ЗФ Варна')
  })
})

describe('Еконт', () => {
  const keys = { username: 'u', password: 'p', baseUrl: 'https://demo.econt.com/ee/services' }

  it('splits the street from its number', () => {
    expect(splitStreet('ул. Преслав 12А')).toEqual({ street: 'ул. Преслав', num: '12А' })
    expect(splitStreet('бул. Витоша 1')).toEqual({ street: 'бул. Витоша', num: '1' })
    expect(splitStreet('кв. Чайка')).toEqual({ street: 'кв. Чайка', num: '' })
  })

  it('makes a waybill: boxes, weight, our number; from an office when dropping off', async () => {
    const f = fakeFetch({ label: { shipmentNumber: 1051604532816, totalPrice: 8.23, currency: 'EUR' } })
    const c = courierClient('econt', { ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p', ECONT_DEMO: '1' }, f.fn).client!
    expect(await c.createWaybill({ sender: office, receiver: varna, parcels: 2, weightKg: 4, description: 'Аптечни', reference: 'П-000045' }))
      .toEqual({ number: '1051604532816', price: 8.23, currency: 'EUR' })
    const sent = f.calls[0]
    expect(sent.url).toBe(`${keys.baseUrl}/Shipments/LabelService.createLabel.json`)
    expect(sent.headers.Authorization).toBe('Basic ' + Buffer.from('u:p').toString('base64'))
    expect(sent.body.mode).toBe('create')
    expect(sent.body.label).toMatchObject({
      packCount: 2, weight: 4, orderNumber: 'П-000045', shipmentType: 'PACK',
      receiverAddress: { city: { name: 'Варна', postCode: '9000' }, street: 'ул. Преслав', num: '12А' },
      receiverAgent: { name: 'Мария', phones: ['0888123457'] },
    })
    expect(sent.body.label.senderAddress.street).toBe('бул. Витоша')

    await c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 2, description: 'x', reference: 'x', dropoffOffice: '1127' })
    expect(f.calls[1].body.label.senderOfficeCode).toBe('1127')
    expect(f.calls[1].body.label.senderAddress).toBeUndefined()
  })

  it('its nested errors become one line; a wrong key says which variables', async () => {
    expect(econtErrorText({ message: ' ', innerErrors: [{ message: 'получател: ', innerErrors: [{ message: 'Невалиден град' }] }] }))
      .toBe('получател: Невалиден град')
    const bad = courierClient('econt', { ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p' },
      fakeFetch({ type: 'ExInvalidParam', message: 'Невалидно потребителско име и/или парола.' }, { status: 517 }).fn).client!
    await expect(bad.track!(['1'])).rejects.toThrow('Еконт не прие ключа (потребител или парола). Проверете ECONT_USERNAME и ECONT_PASSWORD.')
    const down = courierClient('econt', { ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p' },
      (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch).client!
    await expect(down.track!(['1'])).rejects.toThrow(/^Еконт не отговаря/)
  })

  it('tracking: delivered when Еконт gives a delivery time', async () => {
    const f = fakeFetch({ shipmentStatuses: [
      { status: { shipmentNumber: '1', shortDeliveryStatus: 'Доставена', deliveryTime: 1796248800000, trackingEvents: [] } },
      { status: { shipmentNumber: '2', shortDeliveryStatus: 'Пътува', deliveryTime: null, trackingEvents: [{ time: 1796248000000 }] } },
    ] })
    const c = courierClient('econt', { ECONT_USERNAME: 'u', ECONT_PASSWORD: 'p' }, f.fn).client!
    const t = await c.track!(['1', '2'])
    expect(t).toEqual([
      { number: '1', status: 'Доставена', delivered: true, at: new Date(1796248800000).toISOString() },
      { number: '2', status: 'Пътува', delivered: false, at: new Date(1796248000000).toISOString() },
    ])
  })
})

describe('Спиди', () => {
  const env = { SPEEDY_USERNAME: 'u', SPEEDY_PASSWORD: 'p', SPEEDY_CLIENT_ID: '77' }

  it('makes a shipment with user and password in the body, town + post code + street note', async () => {
    const f = fakeFetch({ id: '300000000123', parcels: [{ id: '300000000123' }], price: { total: 7.2, currency: 'EUR' } })
    const c = courierClient('speedy', env, f.fn).client!
    expect(await c.createWaybill({ sender: office, receiver: varna, parcels: 3, weightKg: 6, description: 'Аптечни', reference: 'П-000045', dropoffOffice: '42' }))
      .toEqual({ number: '300000000123', price: 7.2, currency: 'EUR' })
    expect(f.calls[0].url).toBe('https://api.speedy.bg/v1/shipment')
    expect(f.calls[0].body).toMatchObject({
      userName: 'u', password: 'p', language: 'BG', ref1: 'П-000045',
      sender: { clientId: 77, dropoffOfficeId: 42, phone1: { number: '0888123456' } },
      recipient: { clientName: 'Зона Фарма Варна', address: { countryId: 100, siteName: 'Варна', postCode: '9000', addressNote: 'ул. Преслав 12А' } },
      service: { serviceId: 505 },
      content: { parcelsCount: 3, totalWeight: 6, package: 'BOX' },
      payment: { courierServicePayer: 'SENDER' },
    })
  })

  it('an error in the answer is shown as Speedy says it', async () => {
    const c = courierClient('speedy', env, fakeFetch({ error: { message: 'Невалиден адрес', code: 120 } }).fn).client!
    await expect(c.createWaybill({ sender: office, receiver: varna, parcels: 1, weightKg: 1, description: 'x', reference: 'x' }))
      .rejects.toThrow('Спиди: Невалиден адрес')
  })

  it('tracking: delivered is operation -14; the label is PDF bytes', async () => {
    const f = fakeFetch({ parcels: [
      { parcelId: '1', operations: [{ dateTime: '2026-12-03T09:00:00+02:00', operationCode: 2, description: 'Тръгнала' },
        { dateTime: '2026-12-03T15:00:00+02:00', operationCode: SPEEDY_DELIVERED, description: 'Доставена' }] },
      { parcelId: '2', operations: [{ dateTime: '2026-12-03T09:00:00+02:00', operationCode: 1, description: 'Пристигнала' }] },
    ] })
    const c = courierClient('speedy', env, f.fn).client!
    const t = await c.track!(['1', '2'])
    expect(t.map(x => [x.number, x.delivered, x.status])).toEqual([['1', true, 'Доставена'], ['2', false, 'Пристигнала']])
    expect(t[0].at).toBe('2026-12-03T13:00:00.000Z')
    const pdf = courierClient('speedy', env, fakeFetch(null, { type: 'application/pdf' }).fn).client!
    const label = await pdf.label('1')
    expect('pdf' in label && label.pdf.byteLength).toBe(4)
  })

  it('pickup time is Sofia time, winter and summer', () => {
    expect(sofiaIso('2026-12-04', '10:00')).toBe('2026-12-04T10:00:00+02:00')
    expect(sofiaIso('2026-07-04', '10:00')).toBe('2026-07-04T10:00:00+03:00')
  })
})
