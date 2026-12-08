import { describe, expect, it } from 'vitest'
import { storeOwner, unclaimedStores, withStoreOwners, type SaleMark } from './store-owner'
import { recipients, type OpenTask, type Person } from './reminders'

// 2026-12-08 14:00 Sofia (12:00 UTC)
const NOW = Date.parse('2026-12-08T12:00:00Z')
const P = (id: string, store: string | null, roles: string[] = ['seller'], active = true): Person =>
  ({ id, name: id, roles, store_id: store, active })
const sale = (store: string, by: string, at: string): SaleMark => ({ store_id: store, sold_by: by, created_at: at })
const task = (over: Partial<OpenTask> = {}): OpenTask => ({
  key: 'store:sh1', kind: 'store', ref: 'sh1', numbers: [23], storeIds: ['plovdiv'], ownerId: null,
  waited: 5, deadline: null, over: null, ...over,
})

const people = [
  P('salza', 'plovdiv'),
  P('dore', 'burgas'),
  P('tanya', 'zaimov'),
  P('maria', 'zaimov'),
  P('mira', 'office', ['ceo', 'admin', 'office', 'seller']),
  P('natalia', null, ['admin', 'office']),
  P('old', 'burgas', ['seller'], false),
]

describe('storeOwner: who has a store acceptance nobody took', () => {
  it('a store with one seller: that seller, even with no sales', () => {
    expect(storeOwner('plovdiv', people, [], NOW)).toEqual({ id: 'salza', why: 'only' })
    // an inactive account of the store does not count
    expect(storeOwner('burgas', people, [], NOW)).toEqual({ id: 'dore', why: 'only' })
  })

  it('two who take turns (Заимов): the one who sells there today', () => {
    const sales = [sale('zaimov', 'tanya', '2026-12-07T15:00:00Z'), sale('zaimov', 'maria', '2026-12-08T07:30:00Z')]
    expect(storeOwner('zaimov', people, sales, NOW)).toEqual({ id: 'maria', why: 'today' })
  })

  it('two who take turns, nobody sold yet today: the one who worked there last', () => {
    const sales = [sale('zaimov', 'maria', '2026-12-06T09:00:00Z'), sale('zaimov', 'tanya', '2026-12-07T15:00:00Z')]
    expect(storeOwner('zaimov', people, sales, NOW)).toEqual({ id: 'tanya', why: 'last' })
  })

  it('two who take turns, no sales at all: the first by name, not nobody', () => {
    expect(storeOwner('zaimov', people, [], NOW)).toEqual({ id: 'maria', why: 'last' })
  })

  it('a substitute who sells in the store today gets it, also an admin from Офис', () => {
    const sales = [sale('plovdiv', 'salza', '2026-12-07T10:00:00Z'), sale('plovdiv', 'natalia', '2026-12-08T08:00:00Z')]
    expect(storeOwner('plovdiv', people, sales, NOW)).toEqual({ id: 'natalia', why: 'today' })
  })

  it('"today" is the Sofia day: 23:30 UTC yesterday is already today in Sofia', () => {
    const sales = [sale('zaimov', 'tanya', '2026-12-07T22:30:00Z')] // 00:30 Sofia on 08.12
    expect(storeOwner('zaimov', people, sales, NOW)).toEqual({ id: 'tanya', why: 'today' })
  })

  it('a sale by an inactive account or with no seller is ignored', () => {
    const sales = [sale('burgas', 'old', '2026-12-08T08:00:00Z'), { store_id: 'burgas', sold_by: null, created_at: '2026-12-08T09:00:00Z' }]
    expect(storeOwner('burgas', people, sales, NOW)).toEqual({ id: 'dore', why: 'only' })
  })

  it('a store with nobody of its own (Телекомплект) stays with nobody', () => {
    expect(storeOwner('telekomplekt', people, [], NOW)).toBeNull()
  })

  it('sales in other stores do not count', () => {
    const sales = [sale('burgas', 'dore', '2026-12-08T08:00:00Z')]
    expect(storeOwner('plovdiv', people, sales, NOW)).toEqual({ id: 'salza', why: 'only' })
  })
})

describe('withStoreOwners', () => {
  it('only store acceptances nobody took; a taken one keeps who took it', () => {
    const tasks = [
      task(),
      task({ key: 'store:sh2', ref: 'sh2', storeIds: ['burgas'], ownerId: 'mira' }),
      task({ key: 'label:d1', kind: 'label', ref: 'd1', storeIds: ['plovdiv'] }),
      task({ key: 'store:sh3', ref: 'sh3', storeIds: ['telekomplekt'] }),
    ]
    const out = withStoreOwners(tasks, people, [], NOW)
    expect(out.map(t => [t.ownerId, t.auto ?? null])).toEqual([
      ['salza', 'only'],
      ['mira', null],
      [null, null],
      [null, null],
    ])
    expect(unclaimedStores(tasks)).toEqual(['plovdiv', 'telekomplekt'])
  })
})

describe('recipients of a store acceptance on a name by the store rule', () => {
  it('the whole store, and the substitute too', () => {
    const zaimov = task({ storeIds: ['zaimov'], ownerId: 'tanya', auto: 'last' })
    expect(recipients(zaimov, people).map(p => p.id).sort()).toEqual(['maria', 'tanya'])
    const covered = task({ ownerId: 'natalia', auto: 'today' })
    expect(recipients(covered, people).map(p => p.id)).toEqual(['natalia', 'salza'])
  })

  it('taken with „Поемам“: only who took it, as before', () => {
    expect(recipients(task({ storeIds: ['zaimov'], ownerId: 'tanya' }), people).map(p => p.id)).toEqual(['tanya'])
  })
})
