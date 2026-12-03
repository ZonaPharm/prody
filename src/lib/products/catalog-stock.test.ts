import { describe, expect, it } from 'vitest'
import { catalogStock } from './catalog-stock'

describe('catalogStock', () => {
  it('counts per store as before and adds the lots in stock', () => {
    const { stock, lots } = catalogStock([
      { product_id: 'p1', quantity_remaining: 3, store: { name: 'Варна' }, item: { lot_number: 'A', expiry_date: '2027-05-31' } },
      { product_id: 'p1', quantity_remaining: 0, store: { name: 'Варна' }, item: { lot_number: 'OLD', expiry_date: '2026-01-31' } },
      { product_id: 'p1', quantity_remaining: 2, store: [{ name: 'Офис' }], item: null },
      { product_id: 'p2', quantity_remaining: 5, store: { name: 'Варна' }, item: null },
    ])
    expect(stock).toEqual({
      p1: [{ store_name: 'Варна', qty: 3 }, { store_name: 'Офис', qty: 2 }],
      p2: [{ store_name: 'Варна', qty: 5 }],
    })
    expect(lots).toEqual({
      p1: [{ lot_number: 'A', expiry_date: '2027-05-31', qty: 3, stores: [{ store_name: 'Варна', qty: 3 }] }],
    })
  })
})
