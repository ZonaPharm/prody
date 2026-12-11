import { describe, it, expect } from 'vitest'
import { buildExternalStorage } from './external-storage'

const stores = [{ id: 'tk', name: 'Телекомплект' }]

describe('buildExternalStorage', () => {
  it('stock now at purchase price, top products, units without a price', () => {
    const [c] = buildExternalStorage({
      stores,
      batches: [
        { store_id: 'tk', product_id: 'shark', quantity_remaining: 89, unit_cost: 1 },
        { store_id: 'tk', product_id: 'shark', quantity_remaining: 7, unit_cost: 0 },
        { store_id: 'tk', product_id: 'gel', quantity_remaining: 10, unit_cost: '2.50' },
        { store_id: 'tk', product_id: 'old', quantity_remaining: 3, unit_cost: null },
        { store_id: 'tk', product_id: 'gone', quantity_remaining: 0, unit_cost: 9 },
        { store_id: 'office', product_id: 'shark', quantity_remaining: 500, unit_cost: 1 },
      ],
      movements: [],
      dispatches: [],
      topN: 2,
    })
    expect(c).toMatchObject({ units: 109, value: 114, unitsWithoutCost: 3, products: 3 })
    expect(c.top).toEqual([{ productId: 'shark', units: 96, value: 89 }, { productId: 'gel', units: 10, value: 25 }])
  })

  it('in and out of the period, and what went to clients (cancelled left out)', () => {
    const [c] = buildExternalStorage({
      stores,
      batches: [],
      movements: [
        { store_id: 'tk', type: 'transfer_in', quantity: 96 },
        { store_id: 'tk', type: 'client_dispatch', quantity: -40 },
        { store_id: 'office', type: 'transfer_out', quantity: -96 },
      ],
      dispatches: [
        { store_id: 'tk', client_name: 'Фирма', units: 40, cancelled_at: null, lines: [{ qty: 40, unit_price: '1.50' }] },
        { store_id: 'tk', client_name: 'Друга', units: 5, cancelled_at: null, lines: [{ qty: 5, unit_price: null }] },
        { store_id: 'tk', client_name: 'Фирма', units: 9, cancelled_at: '2026-12-11T10:00:00Z', lines: [{ qty: 9, unit_price: 1 }] },
      ],
    })
    expect(c.period).toEqual({ in: 96, out: 40 })
    expect(c.dispatched).toEqual({ count: 2, units: 45, value: 60, clients: [{ name: 'Фирма', units: 40 }, { name: 'Друга', units: 5 }] })
  })

  it('an empty store shows zeros', () => {
    expect(buildExternalStorage({ stores, batches: [], movements: [], dispatches: [] })[0])
      .toMatchObject({ units: 0, value: 0, products: 0, top: [], period: { in: 0, out: 0 }, dispatched: { count: 0, units: 0 } })
  })
})
