import { describe, expect, it } from 'vitest'
import {
  actionCount,
  claimRefs,
  withClaims,
  withStoreOwner,
  adminTasks,
  collectTasks,
  driverPoolTasks,
  handoverTasks,
  driverTasks,
  incomingByProduct,
  incomingText,
  sortTasks,
  storeTasks,
  type AdminState,
  type CollectRow,
  type DriverTrip,
  type HandoverTrip,
  type StoreShipment,
} from './tasks'

const TODAY = '2026-11-12'

const trip = (over: Partial<DriverTrip> = {}): DriverTrip => ({
  id: 't1', number: 27, status: 'open', planned_date: '2026-11-13', planned_time: '09:00', departed_at: null, notes: null,
  shipments: [
    { store: 'Ботев', status: 'packed', boxes: 2, units: 10 },
    { store: 'Център', status: 'packing', boxes: null, units: 4 },
  ],
  ...over,
})

describe('driver', () => {
  it('an open trip: where, when, how far the packing is', () => {
    const [t] = driverTasks([trip()], TODAY, { admin: false })
    expect(t.title).toBe('Курс К-000027 до Ботев и Център')
    expect(t.when).toBe('утре, 9:00')
    expect(t.tone).toBe('do')
    expect(t.detail).toContain('готови 1 от 2')
    expect(t.items).toEqual(['Ботев · 2 кашона · 10 бр.', 'Център · 4 бр.'])
    expect(t.href).toBeUndefined() // a seller has no trip page
  })

  it('all packed: come and sign; an admin driver gets the trip page', () => {
    const [t] = driverTasks([trip({ shipments: [{ store: 'Ботев', status: 'packed', boxes: 1, units: 3 }] })], TODAY, { admin: true })
    expect(t.detail).toMatch(/^Кашоните са готови/)
    expect(t.href).toBe('/deliveries/trips/t1')
  })

  it('a past day is late; a removed store is not on the card; an empty trip has no card', () => {
    const [t] = driverTasks([trip({ planned_date: '2026-11-11', shipments: [
      { store: 'Ботев', status: 'packing', boxes: null, units: 1 },
      { store: 'Център', status: 'cancelled', boxes: null, units: 0 },
    ] })], TODAY, { admin: false })
    expect(t.tone).toBe('late')
    expect(t.when).toBe('вчера, 9:00: закъснява')
    expect(t.title).toBe('Курс К-000027 до Ботев')
    expect(driverTasks([trip({ shipments: [] })], TODAY, { admin: false })).toEqual([])
  })

  it('a departed trip lists the stores still to reach, and goes when all accepted', () => {
    const departed = trip({ status: 'departed', shipments: [
      { store: 'Ботев', status: 'received', boxes: 2, units: 10 },
      { store: 'Център', status: 'sent', boxes: 1, units: 4 },
    ] })
    const [t] = driverTasks([departed], TODAY, { admin: false })
    expect(t.title).toBe('Разнеси курс К-000027')
    expect(t.detail).toContain('Остават Център')
    expect(driverTasks([{ ...departed, shipments: departed.shipments.map(s => ({ ...s, status: 'received' })) }], TODAY, { admin: false })).toEqual([])
  })
})

describe('store', () => {
  const ship = (over: Partial<StoreShipment> = {}): StoreShipment => ({
    id: 's1', number: 35, status: 'packed', boxes: 2, trip_number: 27, planned_date: '2026-11-13', planned_time: null, driver: 'Ивайло',
    lines: [
      { product_id: 'p1', product_name: 'Крем', qty: 6, plan_id: 'pl1' },
      { product_id: 'p1', product_name: 'Крем', qty: 4, plan_id: 'pl2' },
      { product_id: 'p2', product_name: 'Чай', qty: 2, plan_id: 'pl3' },
    ],
    ...over,
  })

  it('a shipment on a trip is coming, with the day and the products merged', () => {
    const [t] = storeTasks([ship()], [], TODAY)
    expect(t.tone).toBe('coming')
    expect(t.title).toBe('П-000035: 12 бр. от 2 продукта')
    expect(t.detail).toContain('чака транспорт')
    expect(t.when).toBe('тръгва утре')
    expect(t.items).toEqual(['Крем · 10 бр.', 'Чай · 2 бр.'])
  })

  it('a sent shipment is a task to accept, with its page', () => {
    const [t] = storeTasks([ship({ status: 'sent' })], [], TODAY)
    expect(t.tone).toBe('do')
    expect(t.href).toBe('/my-shipments/s1')
    expect(t.detail).toMatch(/^Носи я Ивайло, 2 кашона\. /)
  })

  it('a courier shipment: "при куриера" until it arrives, then to accept', () => {
    const [away] = storeTasks([ship({ status: 'sent', driver: null, carrier: 'econt', waybill: '1050012345', arrived_at: null })], [], TODAY)
    expect(away.label).toBe('Пратка с куриер')
    expect(away.title).toBe('Идва с Еконт: П-000035: 12 бр.')
    expect(away.detail).toBe('Еконт, товарителница 1050012345, 2 кашона. Стоката е при куриера. Когато я получите, отметнете ред по ред: тогава влиза във Вашата наличност.')
    expect(away.href).toBe('/my-shipments/s1')
    const [there] = storeTasks([ship({ status: 'sent', driver: null, carrier: 'econt', waybill: '1050012345', arrived_at: '2026-12-03T10:00:00Z' })], [], TODAY)
    expect(there.title).toBe('Приеми П-000035: 12 бр.')
    expect(there.detail).toContain('Пристигнала е и вече се продава')
    const [coming] = storeTasks([ship({ carrier: 'speedy' })], [], TODAY)
    expect(coming.detail).toMatch(/^С курс К-000027 и Спиди\. /)
  })

  it('goods being prepared are one card; nothing prepared, no card', () => {
    const tasks = storeTasks([], [{ product_id: 'p3', product_name: 'Витамин', qty: 5 }, { product_id: 'p3', product_name: 'Витамин', qty: 2 }], TODAY)
    expect(tasks).toHaveLength(1)
    expect(tasks[0].title).toBe('7 бр. от 1 продукт')
    expect(storeTasks([], [], TODAY)).toEqual([])
  })

  it('per product for "Заявки": on the way, on a trip, prepared', () => {
    const map = incomingByProduct(
      [ship({ status: 'sent', number: 34 }), ship()],
      [{ product_id: 'p1', product_name: 'Крем', qty: 3 }],
    )
    expect(map.p1).toEqual({ onWay: 10, onTrip: 10, prepared: 3, shipments: [34, 35] })
    expect(incomingText(map.p1)).toBe('Вече идва към вас: 10 бр. на път, 10 бр. в курс, 3 бр. се подготвят (П-000034, П-000035)')
    expect(incomingText(undefined)).toBeNull()
    expect(incomingText({ onWay: 0, onTrip: 0, prepared: 0, shipments: [] })).toBeNull()
  })
})

describe('Офис', () => {
  const state = (over: Partial<AdminState> = {}): AdminState => ({
    toReceive: [], labelDeliveries: [], readyStores: [], trips: [], problems: 0, atStores: 0, ...over,
  })

  it('nothing waits: no cards', () => {
    expect(adminTasks(state(), TODAY)).toEqual([])
  })

  it('one card per waiting step, problems first after sorting', () => {
    const tasks = sortTasks(adminTasks(state({
      toReceive: [{ id: 'd1', number: 29, units: 20 }],
      labelDeliveries: [{ id: 'd2', number: 30, rows: 2, units: 15 }],
      readyStores: [{ name: 'Ботев', units: 10 }],
      problems: 1,
      atStores: 2,
    }), TODAY))
    expect(tasks.map(t => t.key)).toEqual(['problems', 'receive', 'label-d2', 'trip', 'stores'])
    expect(tasks[1].title).toBe('Получи доставка Д-000029')
    expect(tasks[1].href).toBe('/deliveries/d1/receive')
    expect(actionCount(tasks)).toBe(4) // "stores" only informs
  })

  it('Офис without Администратор: no receiving, problems or stores cards', () => {
    const tasks = sortTasks(adminTasks(state({
      toReceive: [{ id: 'd1', number: 29, units: 20 }],
      labelDeliveries: [{ id: 'd2', number: 30, rows: 2, units: 15 }],
      readyStores: [{ name: 'Ботев', units: 10 }],
      problems: 1,
      atStores: 2,
    }), TODAY, { office: true }))
    expect(tasks.map(t => t.key)).toEqual(['label-d2', 'trip'])
  })

  it('an open trip without driver asks for one; packing vs ready to leave', () => {
    const tasks = adminTasks(state({ trips: [
      { id: 't1', number: 27, status: 'open', planned_driver: null, planned_date: null, planned_time: null, shipments: [{ status: 'packing' }] },
      { id: 't2', number: 28, status: 'open', planned_driver: 'Ивайло', planned_date: '2026-11-10', planned_time: null, shipments: [{ status: 'packed', store: 'Ботев' }, { status: 'cancelled', store: 'Център' }] },
    ] }), TODAY)
    expect(tasks.map(t => t.key)).toEqual(['plan-t1', 'pack-t1', 'send-t2'])
    expect(tasks[0].title).toBe('Избери шофьор и ден за курс К-000027')
    expect(tasks[2].tone).toBe('late')
    expect(tasks[2].detail).toContain('Ивайло подписва')
    expect(tasks[2].label).toBe('Стъпка 6: Чака шофьора')
    expect(tasks[2].title).toBe('Курс К-000028 до Ботев чака шофьора')
  })

  it('a courier trip needs a day, not a driver; waybills before handing over', () => {
    const tasks = adminTasks(state({ trips: [
      { id: 't1', number: 27, status: 'open', carrier: 'econt', planned_driver: null, planned_date: null, planned_time: null,
        shipments: [{ status: 'packed', store: 'Варна', waybill_number: null }, { status: 'packed', store: 'Пловдив', waybill_number: '1' }] },
      { id: 't2', number: 28, status: 'open', carrier: 'speedy', planned_driver: null, planned_date: '2026-11-12', planned_time: null,
        shipments: [{ status: 'packed', store: 'Ботев', waybill_number: '600' }] },
    ] }), TODAY)
    expect(tasks.map(t => t.key)).toEqual(['plan-t1', 'send-t1', 'send-t2'])
    expect(tasks[0].title).toBe('Избери ден за курс К-000027 с Еконт')
    expect(tasks[1].label).toBe('Стъпка 6: Чака куриера')
    expect(tasks[1].title).toBe('Предай курс К-000027 до Варна и Пловдив на Еконт')
    expect(tasks[1].detail).toContain('товарителницата на 1 пратка')
    expect(tasks[2].detail).toContain('с товарителници')
    expect(driverPoolTasks([{ id: 't2', number: 28, status: 'open', carrier: 'speedy', planned_driver: null, planned_date: null, planned_time: null, shipments: [{ status: 'packed' }] }], 'pesho', TODAY)).toEqual([])
  })

  it('every driver sees packed trips waiting for transport; their own, or one still packing, not', () => {
    const trips = [
      { id: 'a', number: 27, status: 'open' as const, planned_driver_id: 'ivo', planned_driver: 'Ивайло', planned_date: '2026-11-12', planned_time: '09:00', shipments: [{ status: 'packed', store: 'Ботев' }] },
      { id: 'b', number: 28, status: 'open' as const, planned_driver_id: null, planned_driver: null, planned_date: null, planned_time: null, shipments: [{ status: 'packed', store: 'Център' }, { status: 'cancelled', store: 'Младост' }] },
      { id: 'c', number: 29, status: 'open' as const, planned_driver_id: null, planned_driver: null, planned_date: null, planned_time: null, shipments: [{ status: 'packing', store: 'Ботев' }] },
      { id: 'd', number: 30, status: 'open' as const, planned_driver_id: 'ivo', planned_driver: 'Ивайло', planned_date: '2026-11-11', planned_time: null, shipments: [{ status: 'packed', store: 'Ботев' }] },
    ]
    const other = driverPoolTasks(trips, 'pesho', TODAY)
    expect(other.map(t => [t.key, t.tone])).toEqual([['pool-a', 'coming'], ['pool-b', 'do'], ['pool-d', 'late']])
    expect(other[0].title).toBe('Курс К-000027 до Ботев чака транспорт')
    expect(other[0].detail).toContain('Кара Ивайло. Ако го няма')
    expect(other[1].title).toBe('Курс К-000028 до Център чака транспорт')
    expect(driverPoolTasks(trips, 'ivo', TODAY).map(t => t.key)).toEqual(['pool-b'])
  })
})

describe('courier handover and collect', () => {
  const TODAY = '2026-12-03'
  const trip = (over: Partial<HandoverTrip> = {}): HandoverTrip => ({
    id: 't1', number: 12, carrier: 'econt', mode: 'dropoff', date: '2026-12-04', from: '10:00', to: '12:00',
    office: 'Еконт София – Витоша', pickup_request_id: null,
    shipments: [
      { status: 'packed', store: 'Варна', boxes: 2, waybill: '1051' },
      { status: 'packed', store: 'Бургас', boxes: 1, waybill: '1052' },
      { status: 'cancelled', store: 'Русе', boxes: null, waybill: null },
    ],
    ...over,
  })

  it('the person who takes the boxes sees where, when and if all is ready', () => {
    const [t] = handoverTasks([trip()], TODAY, { admin: false })
    expect(t).toMatchObject({
      tone: 'do', label: 'Към Еконт',
      title: 'Занеси курс К-000012 в офис Еконт София – Витоша',
      when: 'утре, 10:00–12:00',
      items: ['Варна · 2 кашона · товарителница 1051', 'Бургас · 1 кашон · товарителница 1052'],
    })
    expect(t.detail).toMatch(/^Готово: 3 кашона с товарителници\./)
    expect(t.href).toBeUndefined()
    expect(handoverTasks([trip()], TODAY, { admin: true })[0].href).toBe('/deliveries/trips/t1')
  })

  it('pickup: the courier comes; not ready yet is "coming"; a day late is late', () => {
    const [p] = handoverTasks([trip({ mode: 'pickup', office: null, pickup_request_id: '777',
      shipments: [{ status: 'packing', store: 'Варна', boxes: null, waybill: null }] })], TODAY, { admin: false })
    expect(p.title).toBe('Еконт идва в Офис за курс К-000012: дай кашоните')
    expect(p.tone).toBe('coming')
    expect(p.detail).toContain('опаковат (0 от 1)')
    expect(p.detail).toContain('заявка 777')
    expect(handoverTasks([trip({ date: '2026-12-02' })], TODAY, { admin: false })[0]).toMatchObject({ tone: 'late', when: 'вчера, 10:00–12:00: закъснява' })
    expect(handoverTasks([trip({ carrier: 'dhl' })], TODAY, { admin: false })).toEqual([])
  })

  const row = (over: Partial<CollectRow> = {}): CollectRow => ({
    shipment_id: 's1', number: 45, status: 'sent', carrier: 'speedy', store_id: 'varna', store: 'Варна',
    note: 'кашон от Арома', to_store_id: 'office', to_store: 'Офис', done_at: null, ...over,
  })

  it('the store takes it from the courier; the store it is for sees it coming', () => {
    expect(collectTasks([row()], 'varna')).toEqual([expect.objectContaining({
      tone: 'do', label: 'Вземи от куриера',
      title: 'При доставка на П-000045 вземете от Спиди: кашон от Арома',
      detail: 'Отива за Офис. Отметнете „Взех го“ в пратката.',
      href: '/my-shipments/s1',
    })])
    expect(collectTasks([row({ to_store_id: 'varna', to_store: 'Варна' })], 'varna')[0].detail).toBe('Остава при вас.')
    expect(collectTasks([row({ done_at: '2026-12-03T10:00:00Z' })], 'varna')).toEqual([])
    expect(collectTasks([row()], 'office', { admin: true })).toEqual([expect.objectContaining({
      tone: 'coming', title: 'Варна ще вземе от Спиди за вас: кашон от Арома',
    })])
    expect(collectTasks([row({ done_at: '2026-12-03T10:00:00Z' })], 'office')[0].title).toBe('Варна взе от Спиди за вас: кашон от Арома')
    expect(collectTasks([row()], null)).toEqual([])
  })
})

describe('„Поемам“', () => {
  const office = (over: Partial<AdminState> = {}): AdminState => ({
    toReceive: [], labelDeliveries: [], readyStores: [], trips: [], problems: 0, atStores: 0, ...over,
  })

  it('labelling: one card per delivery, each can be taken', () => {
    const tasks = adminTasks(office({ labelDeliveries: [
      { id: 'd1', number: 29, rows: 1, units: 5 },
      { id: 'd2', number: 30, rows: 3, units: 12 },
    ] }), TODAY)
    expect(tasks.map(t => t.title)).toEqual(['Етикетирай Д-000029: 5 бр.', 'Етикетирай Д-000030: 12 бр.'])
    expect(tasks[0].detail).toContain('1 ред чака етикет')
    expect(tasks[1].href).toBe('/deliveries/labels?delivery=d2')
    expect(tasks.map(t => t.claim)).toEqual([{ kind: 'label', ref: 'd1' }, { kind: 'label', ref: 'd2' }])
  })

  it('packing is taken per trip; waiting for the driver is not taken', () => {
    const tasks = adminTasks(office({ trips: [
      { id: 't1', number: 27, status: 'open', planned_driver: 'Ивайло', planned_date: '2026-11-20', planned_time: null, shipments: [{ status: 'packing' }] },
      { id: 't2', number: 28, status: 'open', planned_driver: 'Ивайло', planned_date: '2026-11-20', planned_time: null, shipments: [{ status: 'packed' }] },
    ] }), TODAY)
    expect(tasks.find(t => t.key === 'pack-t1')?.claim).toEqual({ kind: 'pack', ref: 't1' })
    expect(tasks.find(t => t.key === 'send-t2')?.claim).toBeUndefined()
  })

  it('the store takes a shipment to accept, not one still coming', () => {
    const ship = (id: string, status: StoreShipment['status']): StoreShipment => ({
      id, number: 1, status, boxes: null, trip_number: 1, planned_date: null, planned_time: null, driver: null,
      lines: [{ product_id: 'p', product_name: 'А', qty: 1, plan_id: null }],
    })
    const tasks = storeTasks([ship('s1', 'sent'), ship('s2', 'packed'), { ...ship('s3', 'sent'), carrier: 'speedy' }], [], TODAY)
    expect(tasks.map(t => t.claim?.ref ?? null)).toEqual(['s1', null, 's3'])
  })

  it('who has it is put on the card', () => {
    const tasks = adminTasks(office({ labelDeliveries: [
      { id: 'd1', number: 29, rows: 1, units: 5 },
      { id: 'd2', number: 30, rows: 1, units: 5 },
    ] }), TODAY)
    expect(claimRefs(tasks)).toEqual(['d1', 'd2'])
    const out = withClaims(tasks, [
      { kind: 'label', ref_id: 'd2', user_id: 'u1', name: 'Наси' },
      { kind: 'pack', ref_id: 'd1', user_id: 'u2', name: 'Ивайло' },
    ])
    expect(out[0].claim).toEqual({ kind: 'label', ref: 'd1', by: null, byName: null })
    expect(out[1].claim).toEqual({ kind: 'label', ref: 'd2', by: 'u1', byName: 'Наси' })
  })

  it('a store acceptance nobody took goes on the name of who works in the store; a taken one stays', () => {
    const ship = (id: string): StoreShipment => ({
      id, number: 1, status: 'sent', boxes: null, trip_number: 1, planned_date: null, planned_time: null, driver: null,
      lines: [{ product_id: 'p', product_name: 'А', qty: 1, plan_id: null }],
    })
    const tasks = withClaims(storeTasks([ship('s1'), ship('s3')], [], TODAY), [
      { kind: 'store', ref_id: 's3', user_id: 'u9', name: 'Мира' },
    ])
    const out = withStoreOwner(tasks, { id: 'u1', name: 'Таня', why: 'today' })
    expect(out[0].claim).toEqual({ kind: 'store', ref: 's1', by: 'u1', byName: 'Таня', auto: 'today' })
    expect(out[1].claim).toEqual({ kind: 'store', ref: 's3', by: 'u9', byName: 'Мира' })
    expect(withStoreOwner(tasks, null)).toBe(tasks)
  })
})
