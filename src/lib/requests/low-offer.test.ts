import { describe, expect, it } from 'vitest'
import { lowStockOffer, storeQuantities } from './low-offer'
import { toOfficeStockMap } from './office-stock'

const office = toOfficeStockMap([
  { product_id: 'a', on_hand: 10, for_deliveries: 0, in_shipments: 0 },
  { product_id: 'b', on_hand: 3, for_deliveries: 3, in_shipments: 0 }, // all kept for deliveries
  { product_id: 'd', on_hand: 1, for_deliveries: 0, in_shipments: 0 },
])

const products = [
  { id: 'a', name: 'Алое', price: 5, min_quantity: 4, category: { name: 'Арома' } },
  { id: 'b', name: 'Боровинка', price: 2, min_quantity: 4, category: null },
  { id: 'c', name: 'Цинк', price: 3, min_quantity: 4, category: null }, // not in Офис at all
  { id: 'd', name: 'Джинджифил', price: null, min_quantity: null, category: [{ name: 'Панацея' }] },
  { id: 'e', name: 'Ехинацея', price: 1, min_quantity: 2, category: null },
]

describe('low stock in Заявки offers only what Офис has', () => {
  it('sums the store batches', () => {
    expect(storeQuantities([
      { product_id: 'a', quantity_remaining: 1 },
      { product_id: 'a', quantity_remaining: 2 },
      { product_id: 'b', quantity_remaining: 0 },
    ])).toEqual({ a: 3, b: 0 })
  })

  it('keeps low products free in Офис and leaves out the rest', () => {
    const qty = { a: 3, b: 0, c: 0, d: 5, e: 9 }
    const out = lowStockOffer(products, qty, office)
    // b: low but nothing free in Офис; c: not in Офис; e: not low.
    expect(out.map(p => p.id)).toEqual(['a', 'd'])
    expect(out[0]).toMatchObject({ category: 'Арома', current_qty: 3, office_qty: 10, office_reason: null })
    // No minimum on the product: 5 as before, so 5 is low.
    expect(out[1]).toMatchObject({ min_quantity: 5, current_qty: 5, office_qty: 1, category: 'Панацея' })
  })

  it('puts the emptiest first, then by name', () => {
    const out = lowStockOffer(
      [products[3], products[0]],
      { a: 0, d: 0 },
      office,
    )
    expect(out.map(p => p.name)).toEqual(['Алое', 'Джинджифил'])
  })

  it('offers nothing when Офис could not be read', () => {
    expect(lowStockOffer(products, { a: 0, c: 0 }, {})).toEqual([])
  })
})
