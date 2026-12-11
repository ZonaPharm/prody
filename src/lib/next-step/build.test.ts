import { describe, expect, it } from 'vitest'
import type { TripDetail } from '@/lib/deliveries/work'
import {
  afterAccepted,
  afterClaim,
  afterCollected,
  afterDelivery,
  afterLabelling,
  afterLeaveAnswered,
  afterLeaveAsked,
  afterOrderSent,
  afterRequest,
  afterTaskDone,
  afterTaskGiven,
  afterTrip,
  tripSnap,
  type TripSnap,
} from './build'
import { isEmpty } from './types'

const OFFICE = { id: 'u-office', admin: false, office: true }
const ADMIN = { id: 'u-admin', admin: true, office: false }

const lines = (info: { next: { who: string; what: string }[] }) => info.next.map(l => `${l.who}: ${l.what}`)

describe('after a delivery is saved / received in Офис', () => {
  const base = { id: 'd1', number: 42, units: 30, received: 30, toLabel: 0, stores: [] as string[] }

  it('all received, labels to put, two stores: the whole path, labels are Офис work', () => {
    const info = afterDelivery({ ...base, toLabel: 24, stores: ['Бургас', 'Ботев'] }, OFFICE)
    expect(info.kind).toBe('delivery-saved')
    expect(info.title).toBe('Доставка Д-000042 е записана')
    expect(info.done).toBe('Всичко (30 бр.) е получено в Офис.')
    expect(lines(info)).toEqual([
      'Офис: слага етикети на 24 бр. („Етикетиране“)',
      'Офис: прави курс до Бургас и Ботев и опакова пратките',
      'Шофьор или куриер: носи кашоните до магазините',
      'Продавачите в Бургас и Ботев: приемат пратката в „Пратки“: отметка ред по ред',
    ])
    expect(info.next[0].you).toBe(true)
    expect(info.action).toEqual({ label: 'Към етикетирането', href: '/deliveries/labels?delivery=d1' })
  })

  it('an admin without Офис: the labels are not theirs, nothing expected', () => {
    const info = afterDelivery({ ...base, toLabel: 24 }, ADMIN)
    expect(info.expected).toBeNull()
    expect(info.action).toBeNull()
  })

  it('part still to come: the admin receives the rest first', () => {
    const info = afterDelivery({ ...base, received: 20 }, ADMIN)
    expect(info.done).toBe('Получени в Офис: 20 от 30 бр.')
    expect(lines(info)[0]).toBe('Администратор: получава останалите 10 бр., когато пристигнат')
    expect(info.action?.href).toBe('/deliveries/d1/receive')
  })

  it('nothing to label and no store: stays in Офис', () => {
    const info = afterDelivery(base, ADMIN)
    expect(lines(info)).toEqual(['Офис: стоката остава в Офис; магазините я виждат и могат да я заявят'])
    expect(info.expected).toBeNull()
  })
})

describe('after labelling', () => {
  it('ready stock for stores: make a trip', () => {
    const info = afterLabelling({
      labelled: 24, ready: 10, signals: 0, leftToLabel: 0, nextDeliveryId: null,
      readyStores: [{ name: 'Бургас', units: 6 }, { name: 'Ботев', units: 4 }],
    }, OFFICE)
    expect(info.done).toBe('С етикет: 24 бр.; 10 бр. са готови за магазините.')
    expect(info.expected).toBe('Направете курс до Бургас и Ботев.')
    expect(info.action).toEqual({ label: 'Нов курс', href: '/deliveries/trips' })
    expect(lines(info)[0]).toBe('Офис: прави курс до Бургас и Ботев: избира шофьор (или куриер) и ден')
  })

  it('more to label first, and a problem to the admins', () => {
    const info = afterLabelling({
      labelled: 5, ready: 0, signals: 1, leftToLabel: 12, nextDeliveryId: 'd7', readyStores: [],
    }, OFFICE)
    expect(info.done).toBe('С етикет: 5 бр.; 1 сигнал отиде към администраторите.')
    expect(lines(info)).toEqual([
      'Администратор: решава 1 сигнал в „Проблеми“',
      'Офис: още 12 бр. чакат етикет',
    ])
    expect(info.action?.href).toBe('/deliveries/labels?delivery=d7')
  })
})

function trip(p: Partial<TripSnap> = {}): TripSnap {
  return {
    id: 't1', number: 7, status: 'open', carrier: null, driver: 'Ивайло', when: 'утре, 9:00',
    stores: ['Бургас', 'Ботев'], toPack: [], withoutWaybill: 2,
    handover: { mode: null, person: null, personId: null, when: null, office: null },
    ...p,
  }
}

describe('trips', () => {
  it('a new trip: pack first, then the driver, then the stores', () => {
    const info = afterTrip('trip-created', trip({ toPack: [{ id: 's1', store: 'Бургас' }, { id: 's2', store: 'Ботев' }] }), OFFICE)
    expect(info.title).toBe('Курс К-000007 е създаден')
    expect(lines(info)).toEqual([
      'Офис: опакова 2 пратки (Бургас и Ботев)',
      'Ивайло (шофьор): подписва с паролата си, взема кашоните и тръгва утре, 9:00',
      'Продавачите в Бургас и Ботев: приемат пратката в „Пратки“: отметка ред по ред',
    ])
    expect(info.action).toEqual({ label: 'Опаковай', href: '/deliveries/shipments/s1/pack' })
  })

  it('the last one packed: waiting for the driver to sign', () => {
    const info = afterTrip('packed', trip(), OFFICE, { packedStore: 'Ботев' })
    expect(info.title).toBe('Пратката за Ботев е опакована')
    expect(info.done).toBe('Всички пратки в курс К-000007 са опаковани.')
    expect(info.expected).toContain('Когато Ивайло дойде за кашоните')
  })

  it('no driver chosen: choose one', () => {
    const info = afterTrip('packed', trip({ driver: null }), OFFICE)
    expect(lines(info)[0]).toBe('Шофьор (още не е избран): подписва с паролата си, взема кашоните и тръгва утре, 9:00')
    expect(info.action).toEqual({ label: 'Избери шофьор', href: '/deliveries/trips/t1' })
  })

  it('a courier trip: waybills, handover by the person chosen, the courier, the stores', () => {
    const t = trip({
      carrier: 'speedy', driver: null,
      handover: { mode: 'dropoff', person: 'Наси', personId: 'u-nasi', when: 'утре, 10:00–12:00', office: 'София Витоша' },
    })
    const info = afterTrip('packed', t, OFFICE)
    expect(lines(info)).toEqual([
      'Офис: въвежда 2 товарителници',
      'Наси: занася кашоните в офис София Витоша (утре, 10:00–12:00) и натиска „Предадох на куриера“',
      'Спиди: носи пратките до Бургас и Ботев',
      'Продавачите в Бургас и Ботев: приемат пратката в „Пратки“: отметка ред по ред',
    ])
    expect(info.expected).toBe('Въведете товарителниците в курса.')
    const ready = afterTrip('packed', { ...t, withoutWaybill: 0 }, OFFICE)
    // Наси takes it, not this person: nothing for them.
    expect(ready.expected).toBeNull()
    expect(afterTrip('packed', { ...t, withoutWaybill: 0 }, { ...OFFICE, id: 'u-nasi' }).next[0].you).toBe(true)
  })

  it('the trip left: stock sells already, the stores accept, nothing for Офис', () => {
    const info = afterTrip('trip-sent', trip({ status: 'departed' }), OFFICE)
    expect(info.title).toBe('Курс К-000007 тръгна')
    expect(info.done).toBe('Стоката вече се продава в Бургас и Ботев.')
    expect(lines(info)).toEqual([
      'Ивайло (шофьор): носи кашоните до Бургас и Ботев',
      'Продавачите в Бургас и Ботев: приемат пратката в „Пратки“: отметка ред по ред',
    ])
    expect(info.expected).toBeNull()
    expect(afterTrip('trip-sent', trip({ status: 'departed', carrier: 'econt' }), OFFICE).title).toBe('Курс К-000007 е предаден на Еконт')
  })

  it('tripSnap reads the trip page in those words', () => {
    const t = {
      id: 't1', number: 7, status: 'open', carrier: null, planned_driver: 'Ивайло', driver: null,
      planned_date: '2026-12-12', planned_time: '09:00',
      handover: { mode: null, person: null, person_id: null, date: null, from: null, to: null, office: null },
      shipments: [
        { id: 's1', status: 'packing', store_name: 'Бургас', waybill_number: null },
        { id: 's2', status: 'packed', store_name: 'Ботев', waybill_number: 'X1' },
        { id: 's3', status: 'cancelled', store_name: 'Център', waybill_number: null },
      ],
    } as unknown as TripDetail
    const s = tripSnap(t, '2026-12-11')
    expect(s).toMatchObject({
      driver: 'Ивайло', when: 'утре, 9:00', stores: ['Бургас', 'Ботев'],
      toPack: [{ id: 's1', store: 'Бургас' }], withoutWaybill: 1,
    })
  })
})

describe('the store', () => {
  it('accepted with differences: the admin checks', () => {
    const info = afterAccepted({ id: 's1', number: 12, differences: 2, collect: null, otherWaiting: [] })
    expect(info.title).toBe('Пратка П-000012 е приета')
    expect(lines(info)).toEqual(['Администратор: проверява 2 разлики и решава в „Проблеми“; може да ви потърси'])
    expect(info.expected).toBeNull()
  })

  it('accepted as sent and nothing else: nothing to say', () => {
    expect(isEmpty(afterAccepted({ id: 's1', number: 12, differences: 0, collect: null, otherWaiting: [] }))).toBe(true)
  })

  it('something to take from the courier comes first, then the next shipment', () => {
    const c = afterAccepted({ id: 's1', number: 12, differences: 0, collect: { note: 'кашон от Арома', carrier: 'speedy' }, otherWaiting: [{ id: 's2', number: 13 }] })
    expect(c.expected).toBe('Вземете от Спиди: кашон от Арома. После натиснете „Взех го“ в пратката.')
    const o = afterAccepted({ id: 's1', number: 12, differences: 0, collect: null, otherWaiting: [{ id: 's2', number: 13 }] })
    expect(o.expected).toBe('Чака ви още една пратка: П-000013.')
    expect(o.action).toEqual({ label: 'Приеми я', href: '/my-shipments/s2' })
  })

  it('took it from the courier: accept the shipment if not yet', () => {
    expect(afterCollected({ id: 's1', number: 12, accepted: false }).expected).toContain('Приемете пратка П-000012')
    expect(isEmpty(afterCollected({ id: 's1', number: 12, accepted: true }))).toBe(true)
  })
})

describe('steps the screen knows', () => {
  it('a store request', () => {
    const info = afterRequest({ products: 3, units: 8 })
    expect(info.done).toBe('3 продукта, 8 бр.')
    expect(info.next.map(l => l.who)).toEqual(['Администратор', 'Офис', 'Вие'])
    expect(info.note).toContain('Не правете нова заявка')
  })

  it('an order to a supplier', () => {
    expect(afterOrderSent({ supplier: 'Панацея', emailed: true }).done).toBe('Панацея я получи по имейл.')
    expect(afterOrderSent({ supplier: 'Панацея', emailed: false }).title).toBe('Поръчката е записана')
  })

  it('CEO tasks and „Поемам“', () => {
    expect(lines(afterTaskGiven({ person: 'Наси', due: '14.12' }))[0]).toBe('Наси: я вижда в „Задачи“ и в лентата „Чака те“; напомняне всяка сутрин в 7:00, срок 14.12')
    expect(lines(afterTaskDone({ from: 'Мира' }))).toEqual(['Мира: вижда, че е свършена'])
    const c = afterClaim({ title: 'Етикетирай Д-000042', href: '/deliveries/labels?delivery=d1', cta: 'Етикетиране' })
    expect(c.action).toEqual({ label: 'Етикетиране', href: '/deliveries/labels?delivery=d1' })
  })

  it('leave', () => {
    expect(afterLeaveAsked({ forOther: null, byCeo: false }).next[0].who).toBe('CEO')
    expect(afterLeaveAsked({ forOther: 'Наси', byCeo: true }).title).toBe('Отпуската на Наси е записана')
    expect(lines(afterLeaveAnswered({ approved: true, person: 'Наси', substitute: 'Ивайло' }))).toEqual([
      'Наси: вижда в „Задачи“, че е одобрена',
      'Ивайло: вижда в „Задачи“, че замества Наси (от 30 дни преди нея)',
    ])
    expect(afterLeaveAnswered({ approved: false, person: 'Наси', substitute: null }).next).toHaveLength(1)
  })
})
