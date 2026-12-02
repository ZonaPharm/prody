import { describe, expect, it } from 'vitest'
import { sellerStrengths, staleByStore, topProductsByStore, type ProductSaleRow } from './ceo-insights'

const row = (store_id: string, sold_by: string | null, product_id: string, units: number, revenue = units * 10): ProductSaleRow =>
  ({ store_id, sold_by, product_id, units, revenue })

describe('topProductsByStore', () => {
  it('sums sellers together and keeps the best by turnover', () => {
    const top = topProductsByStore([
      row('A', 'u1', 'p1', 2, 20), row('A', 'u2', 'p1', 1, '10' as any),
      row('A', 'u1', 'p2', 5, 25),
      row('A', 'u1', 'p3', 1, 5),
      row('B', 'u3', 'p1', 1, 10),
    ], 2)
    expect(top.A).toEqual([
      { product_id: 'p1', units: 3, revenue: 30 },
      { product_id: 'p2', units: 5, revenue: 25 },
    ])
    expect(top.B).toHaveLength(1)
  })
})

describe('sellerStrengths', () => {
  // Store A: u1 and u2 sell 50 units each. u1 sells 9 of the 10 p1 (expected 5).
  const rows = [
    row('A', 'u1', 'p1', 9), row('A', 'u2', 'p1', 1),
    row('A', 'u1', 'p2', 41), row('A', 'u2', 'p2', 49),
    // Store B has one seller: nothing to compare with.
    row('B', 'u3', 'p1', 20),
  ]

  it('finds what a seller sells more of than the colleagues', () => {
    const s = sellerStrengths(rows)
    expect(s.u1).toEqual([{ product_id: 'p1', store_id: 'A', units: 9, expected: 5, times: 1.8 }])
    expect(s.u2).toBeUndefined()
    expect(s.u3).toBeUndefined()
  })

  it('skips small numbers and products nobody else sold', () => {
    expect(sellerStrengths(rows, { minUnits: 10 }).u1).toBeUndefined()
    const alone = sellerStrengths([row('A', 'u1', 'p1', 5), row('A', 'u2', 'p2', 5)])
    expect(alone).toEqual({})
  })

  it('ignores rows without a seller', () => {
    expect(sellerStrengths([row('A', null, 'p1', 9), row('A', 'u2', 'p1', 1)])).toEqual({})
  })
})

describe('staleByStore', () => {
  it('totals per store, biggest value first', () => {
    const s = staleByStore([
      { store_id: 'A', product_id: 'p1', units: 2, value: '10.50', last_sale: null, since: '2026-01-01' },
      { store_id: 'A', product_id: 'p2', units: 3, value: 30, last_sale: '2026-08-01', since: '2026-01-01' },
      { store_id: 'B', product_id: 'p1', units: 1, value: 0, last_sale: null, since: '2026-01-01' },
    ])
    expect(s.A).toMatchObject({ count: 2, units: 5, value: 40.5 })
    expect(s.A.top.map(t => t.product_id)).toEqual(['p2', 'p1'])
    expect(s.B.value).toBe(0)
  })
})
