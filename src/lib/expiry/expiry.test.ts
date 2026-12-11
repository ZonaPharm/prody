import { describe, expect, it } from 'vitest'
import {
  canMarkSeen, daysLeft, daysText, expiredByProduct, expiryItems, expiryTasks, itemDateText, levelOf, moveHint,
  openItems, soldMap, soonByProduct, summarize, tillWarning, type ExpiringRow,
} from './expiry'

const TODAY = '2026-12-11'
const row = (p: Partial<ExpiringRow>): ExpiringRow => ({
  store_id: 'S1', product_id: 'P1', expiry_date: '2027-01-31', lot_number: null, quantity: 2, cost: 4, ...p,
})

describe('levels', () => {
  it('counts days and levels at the edges', () => {
    expect(daysLeft('2026-12-11', TODAY)).toBe(0)
    expect(daysLeft('2026-12-10', TODAY)).toBe(-1)
    expect(levelOf(-1)).toBe('expired')
    expect(levelOf(0)).toBe('urgent')
    expect(levelOf(30)).toBe('urgent')
    expect(levelOf(31)).toBe('soon')
    expect(levelOf(60)).toBe('soon')
    expect(levelOf(61)).toBeNull()
  })

  it('allows „Видях“ only at the level the date is at now', () => {
    expect(canMarkSeen(60, 45)).toBe(true)
    expect(canMarkSeen(30, 45)).toBe(false)
    expect(canMarkSeen(30, 10)).toBe(true)
    expect(canMarkSeen(60, 10)).toBe(false)
    expect(canMarkSeen(0, -2)).toBe(false)
    expect(canMarkSeen(60, 90)).toBe(false)
  })

  it('says the days in words', () => {
    expect(daysText(0)).toBe('днес е последният ден')
    expect(daysText(1)).toBe('остава 1 ден')
    expect(daysText(12)).toBe('остават 12 дни')
    expect(daysText(-1)).toBe('изтече вчера')
    expect(daysText(-4)).toBe('изтече преди 4 дни')
  })
})

describe('expiryItems', () => {
  it('joins the lots of one date, sorts soonest first and drops dates after 60 days', () => {
    const items = expiryItems([
      row({ lot_number: 'A1', quantity: 2, cost: 4 }),
      row({ lot_number: 'A2', quantity: '3', cost: '6' }),
      row({ product_id: 'P2', expiry_date: '2026-12-01' }),
      row({ product_id: 'P3', expiry_date: '2027-06-30' }),
      row({ product_id: 'P4', quantity: 0 }),
    ], [], TODAY)
    expect(items.map(i => [i.product_id, i.level, i.quantity, i.cost, i.lots])).toEqual([
      ['P2', 'expired', 2, 4, []],
      ['P1', 'soon', 5, 10, ['A1', 'A2']],
    ])
  })

  it('marks seen only at the current level, so a 60-day „Видях“ comes back at 30 days', () => {
    const checks = [{ store_id: 'S1', product_id: 'P1', expiry_date: '2027-01-31', level: 60, action: 'seen' }]
    const at60 = expiryItems([row({})], checks, TODAY)
    expect(at60[0].seen).toBe(true)
    expect(openItems(at60)).toHaveLength(0)
    const at30 = expiryItems([row({})], checks, '2027-01-10')
    expect(at30[0].level).toBe('urgent')
    expect(at30[0].seen).toBe(false)
  })

  it('keeps expired items open whatever was marked', () => {
    const items = expiryItems([row({ expiry_date: '2026-12-01' })],
      [{ store_id: 'S1', product_id: 'P1', expiry_date: '2026-12-01', level: 30, action: 'seen' }], TODAY)
    expect(openItems(items)).toHaveLength(1)
  })

  it('treats a line without a typed date as expired, one item per line', () => {
    const items = expiryItems([
      row({ expiry_date: TODAY, auto: true, delivery_item_id: 'D1' }),
      row({ expiry_date: TODAY, auto: true, delivery_item_id: 'D2' }),
    ], [], TODAY)
    expect(items).toHaveLength(2)
    expect(items.every(i => i.level === 'expired' && i.auto)).toBe(true)
    expect(items.map(i => i.delivery_item_id)).toEqual(['D1', 'D2'])
    expect(itemDateText(items[0])).toBe('без въведен срок, приет 11.12.2026')
  })
})

describe('expiryTasks', () => {
  const names = new Map([['P1', 'Крем'], ['P2', 'Сироп'], ['P3', 'Капки'], ['P4', 'Чай']])
  const store = { id: 'S1', name: 'Варна' }

  it('makes one card per level that waits, most urgent first, only for this store', () => {
    const items = expiryItems([
      row({ product_id: 'P1', expiry_date: '2026-12-01', quantity: 3 }),
      row({ product_id: 'P2', expiry_date: '2026-12-20', lot_number: 'L7' }),
      row({ product_id: 'P3', expiry_date: '2027-02-01' }),
      row({ product_id: 'P4', expiry_date: TODAY, auto: true, delivery_item_id: 'D1' }),
      row({ store_id: 'S2', product_id: 'P1', expiry_date: '2026-12-01' }),
    ], [], TODAY)
    const tasks = expiryTasks(items, names, store, '/my-expiry')
    expect(tasks.map(t => [t.key, t.tone])).toEqual([
      ['expiry-nodate-S1', 'problem'],
      ['expiry-expired-S1', 'problem'],
      ['expiry-urgent-S1', 'late'],
      ['expiry-soon-S1', 'do'],
    ])
    expect(tasks[1].title).toBe('Изтекъл срок в Варна: 1 продукт, 3 бр.')
    expect(tasks[1].items).toEqual(['Крем · изтекъл на 01.12.2026 · 3 бр.'])
    expect(tasks[2].items).toEqual(['Сироп · годен до 20.12.2026 · партида L7 · 2 бр.'])
    expect(tasks.every(t => t.href === '/my-expiry')).toBe(true)
  })

  it('has no cards once everything is seen and nothing is expired', () => {
    const checks = [{ store_id: 'S1', product_id: 'P3', expiry_date: '2027-02-01', level: 60, action: 'seen' }]
    expect(expiryTasks(expiryItems([row({ product_id: 'P3', expiry_date: '2027-02-01' })], checks, TODAY), names, store, '/x')).toEqual([])
  })

  it('lists at most six products and says how many more', () => {
    const many = Array.from({ length: 8 }, (_, i) => row({ product_id: `X${i}`, expiry_date: '2026-12-01' }))
    const [t] = expiryTasks(expiryItems(many, [], TODAY), new Map(), store, '/x')
    expect(t.items).toHaveLength(7)
    expect(t.items?.[6]).toBe('и още 2')
  })
})

describe('till and hints', () => {
  it('warns at the till for expired units with a typed date, not for lines without one', () => {
    const items = expiryItems([
      row({ expiry_date: '2026-11-30', quantity: 1 }),
      row({ expiry_date: '2026-12-05', quantity: 2 }),
      row({ product_id: 'P2', expiry_date: TODAY, auto: true, delivery_item_id: 'D' }),
      row({ product_id: 'P3', expiry_date: '2027-01-01' }),
    ], [], TODAY)
    const e = expiredByProduct(items)
    expect(e).toEqual([{ product_id: 'P1', units: 3, expiry_date: '2026-11-30' }])
    expect(tillWarning(e[0])).toBe('В обекта има 3 бр. с изтекъл срок (11.2026). Проверете срока на опаковката.')
  })

  it('gives the products not yet expired with their soonest date, soonest first', () => {
    const items = expiryItems([
      row({ product_id: 'P1', expiry_date: '2027-01-31', quantity: 1 }),
      row({ product_id: 'P1', expiry_date: '2027-01-15', quantity: 2 }),
      row({ product_id: 'P2', expiry_date: '2026-12-20' }),
      row({ product_id: 'P3', expiry_date: '2026-12-01' }),
    ], [], TODAY)
    expect(soonByProduct(items)).toEqual([
      { product_id: 'P2', units: 2, expiry_date: '2026-12-20', days: 9 },
      { product_id: 'P1', units: 3, expiry_date: '2027-01-15', days: 35 },
    ])
  })
})

describe('CEO', () => {
  it('sums products, units and cost per bucket', () => {
    const s = summarize(expiryItems([
      row({ product_id: 'P1', expiry_date: '2026-12-01', quantity: 2, cost: 5 }),
      row({ store_id: 'S2', product_id: 'P1', expiry_date: '2026-12-01', quantity: 1, cost: 2.5 }),
      row({ product_id: 'P2', expiry_date: '2026-12-20', quantity: 4, cost: 8 }),
      row({ product_id: 'P4', expiry_date: TODAY, auto: true, delivery_item_id: 'D', quantity: 1, cost: 1 }),
    ], [], TODAY))
    expect(s.expired).toEqual({ products: 1, units: 3, cost: 7.5 })
    expect(s.urgent).toEqual({ products: 1, units: 4, cost: 8 })
    expect(s.noDate).toEqual({ products: 1, units: 1, cost: 1 })
    expect(s.soon).toEqual({ products: 0, units: 0, cost: 0 })
  })

  it('suggests the store that sells it when its own store will not sell it in time', () => {
    const [item] = expiryItems([row({ quantity: 10, expiry_date: '2027-01-10' })], [], TODAY) // 30 days
    const sold = soldMap([
      { store_id: 'S1', product_id: 'P1', quantity: 3 },  // 3 in 30 days → 3 more before the date
      { store_id: 'S2', product_id: 'P1', quantity: 5 },
      { store_id: 'S3', product_id: 'P1', quantity: 9 },
      { store_id: 'S4', product_id: 'P1', quantity: 20 },
    ])
    expect(moveHint(item, sold, ['S1', 'S2', 'S3'])).toEqual({ to_store_id: 'S3', sold: 9, left_over: 7 })
  })

  it('suggests nothing when the store sells it in time, nobody else sells it, or it is past', () => {
    const [item] = expiryItems([row({ quantity: 2, expiry_date: '2027-01-10' })], [], TODAY)
    expect(moveHint(item, soldMap([{ store_id: 'S1', product_id: 'P1', quantity: 4 }, { store_id: 'S2', product_id: 'P1', quantity: 9 }]), ['S2'])).toBeNull()
    expect(moveHint(item, soldMap([]), ['S2'])).toBeNull()
    const [past] = expiryItems([row({ expiry_date: '2026-12-01' })], [], TODAY)
    expect(moveHint(past, soldMap([{ store_id: 'S2', product_id: 'P1', quantity: 9 }]), ['S2'])).toBeNull()
  })
})

describe('expiryTasks in Офис', () => {
  it('says to send them first instead of offering them', () => {
    const items = expiryItems([row({ expiry_date: '2026-12-20' }), row({ product_id: 'P2', expiry_date: '2027-01-31' })], [], TODAY)
    const tasks = expiryTasks(items, new Map(), { id: 'S1', name: 'Офис', warehouse: true }, '/expiry')
    expect(tasks.map(t => t.detail)).toEqual([
      'Изпратете ги първи към магазините, преди по-новите.',
      'При следващото изпращане към магазините сложете първо тях.',
    ])
  })
})
