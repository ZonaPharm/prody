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

describe('catalogStock: stock without a delivery line', () => {
  it('takes the product values for batches without a line, only while such units are in stock', () => {
    const { lots } = catalogStock([
      { product_id: 'p1', quantity_remaining: 4, store: { name: 'Варна' }, item: null },
      { product_id: 'p1', quantity_remaining: 2, store: { name: 'Варна' }, item: { lot_number: 'A', expiry_date: '2028-01-31' } },
      { product_id: 'p2', quantity_remaining: 0, store: { name: 'Варна' }, item: null },
      { product_id: 'p3', quantity_remaining: 3, store: { name: 'Офис' }, item: [] },
    ], {
      p1: { lot_number: 'OLD', expiry_date: '2027-03-31' },
      p2: { lot_number: 'GONE', expiry_date: null },
      p3: { lot_number: null, expiry_date: null },
    })
    expect(lots).toEqual({
      p1: [
        { lot_number: 'OLD', expiry_date: '2027-03-31', qty: 4, stores: [{ store_name: 'Варна', qty: 4 }] },
        { lot_number: 'A', expiry_date: '2028-01-31', qty: 2, stores: [{ store_name: 'Варна', qty: 2 }] },
      ],
    })
  })
})
