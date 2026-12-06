import { describe, expect, it } from 'vitest'
import {
  directTitle, filterArrivals, groupDirect, isNewFor, linesText, mergeArrivals, newSummary, parseArrivalFilter,
  previousShiftEnd, type DirectMovement, type ShipmentArrival,
} from './store-arrivals'

const mv = (over: Partial<DirectMovement>): DirectMovement => ({
  type: 'transfer_in', product_id: 'p1', product_name: 'Крем', quantity: 2,
  source_store_id: 'office', source_store_name: 'Офис', created_by: 'adm', created_by_name: 'Деси',
  created_at: '2026-12-05T08:00:00Z', ...over,
})

const ship = (id: string, at: string, by: string | null): ShipmentArrival => ({ kind: 'shipment', key: id, id, at, received_by: by })

describe('groupDirect', () => {
  it('groups one admin’s clicks of one Sofia day into one card and adds up the same product', () => {
    const g = groupDirect([
      mv({ created_at: '2026-12-05T08:00:00Z' }),
      mv({ created_at: '2026-12-05T08:05:00Z', quantity: 3 }),
      mv({ created_at: '2026-12-05T08:06:00Z', product_id: 'p2', product_name: 'Серум', quantity: 10 }),
    ])
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ type: 'transfer_in', from: 'Офис', by: 'Деси', units: 15, at: '2026-12-05T08:06:00Z' })
    expect(g[0].lines).toEqual([{ name: 'Серум', qty: 10 }, { name: 'Крем', qty: 5 }])
  })

  it('splits by Sofia day (22:30 UTC is already the next day in Sofia), source, person and kind', () => {
    const g = groupDirect([
      mv({ created_at: '2026-12-05T21:30:00Z' }), // 23:30 Sofia, 05.12
      mv({ created_at: '2026-12-05T22:30:00Z' }), // 00:30 Sofia, 06.12
      mv({ source_store_id: 's2', source_store_name: 'Ботев' }),
      mv({ created_by: 'adm2', created_by_name: 'Мира' }),
      mv({ type: 'restock', source_store_id: null, source_store_name: null }),
    ])
    expect(g).toHaveLength(5)
    expect(g[0].at).toBe('2026-12-05T22:30:00Z')
    const restock = g.find(x => x.type === 'restock')!
    expect(restock.from).toBeNull()
    expect(directTitle(restock)).toBe('Заредено от администратор')
    expect(directTitle(g.find(x => x.from === 'Ботев')!)).toBe('Прехвърлено от Ботев')
  })

  it('ignores rows that take stock out', () => {
    expect(groupDirect([mv({ quantity: -2 }), mv({ quantity: 0 })])).toEqual([])
  })
})

describe('new for me and filters', () => {
  const since = '2026-12-05T16:00:00Z'
  const direct = groupDirect([mv({ created_at: '2026-12-06T07:00:00Z' })])[0]
  const list = mergeArrivals(
    [ship('a', '2026-12-06T08:00:00Z', 'maria'), ship('b', '2026-12-06T09:00:00Z', 'ivan'), ship('c', '2026-12-04T09:00:00Z', 'ivan')],
    [direct],
  )

  it('lists newest first across kinds', () => {
    expect(list.map(a => a.key)).toEqual(['b', 'a', direct.key, 'c'])
  })

  it('"Ново за мен": after my previous shift and taken in by someone else', () => {
    expect(isNewFor(list[0], 'maria', since)).toBe(true) // Иван accepted it
    expect(isNewFor(list[1], 'maria', since)).toBe(false) // I accepted it myself
    expect(isNewFor(direct, 'maria', since)).toBe(true) // nobody in the store signed for it
    expect(isNewFor(list[3], 'maria', since)).toBe(false) // before my last shift
    expect(isNewFor(list[0], 'maria', null)).toBe(false)
    expect(filterArrivals(list, 'new', 'maria', since).map(a => a.key)).toEqual(['b', direct.key])
  })

  it('"Приети от мен": only shipments I signed for', () => {
    expect(filterArrivals(list, 'mine', 'ivan', since).map(a => a.key)).toEqual(['b', 'c'])
    expect(filterArrivals(list, 'all', 'ivan', since)).toHaveLength(4)
  })

  it('parses the filter from the address, anything else is "all"', () => {
    expect(parseArrivalFilter('new')).toBe('new')
    expect(parseArrivalFilter('mine')).toBe('mine')
    expect(parseArrivalFilter('x')).toBe('all')
    expect(parseArrivalFilter(undefined)).toBe('all')
  })

  it('without an earlier sale the last 7 days count as new', () => {
    expect(previousShiftEnd('2026-12-05T16:00:00Z')).toBe('2026-12-05T16:00:00Z')
    expect(previousShiftEnd(null, new Date('2026-12-08T10:00:00Z'))).toBe('2026-12-01T10:00:00.000Z')
  })

  it('summarises what came while I was away', () => {
    const units = (a: { kind: string }) => (a.kind === 'direct' ? 2 : 10)
    expect(newSummary(filterArrivals(list, 'new', 'maria', since), units)).toBe('1 пратка и 1 прехвърляне, 12 бр.')
    expect(newSummary([list[0], list[3]], units)).toBe('2 пратки, 20 бр.')
  })
})

describe('linesText', () => {
  it('shows two products and how many more', () => {
    expect(linesText([{ name: 'А', qty: 1 }, { name: 'Б', qty: 2 }, { name: 'В', qty: 3 }, { name: 'Г', qty: 4 }])).toBe('А 1 бр., Б 2 бр. и още 2')
    expect(linesText([])).toBe('')
  })
})
