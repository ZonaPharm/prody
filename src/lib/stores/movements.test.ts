import { describe, it, expect } from 'vitest'
import { describeStoreMovement, movementTotals, type StoreMovement } from './movements'

const names = {
  store: (id: string | null) => ({ office: 'Офис', varna: 'Варна' } as Record<string, string>)[id ?? ''] ?? null,
  person: (id: string | null) => (id === 'ivo' ? 'Ивайло' : null),
  shipmentNumber: (id: string | null) => (id === 'sh' ? 38 : null),
  deliveryNumber: (id: string | null) => (id === 'd' ? 60 : null),
}
const m = (over: Partial<StoreMovement>): StoreMovement => ({
  id: 'm', type: 'transfer_in', quantity: 89, unit_cost: 1, product_id: 'p', source_store_id: 'office',
  shipment_id: null, delivery_id: null, notes: null, created_by: 'ivo', created_at: '2026-12-08T06:48:19Z', ...over,
})

describe('describeStoreMovement', () => {
  it('a shipment that came in from Офис', () => {
    expect(describeStoreMovement(m({ shipment_id: 'sh' }), names))
      .toMatchObject({ qty: 89, what: 'Пратка П-000038 от Офис', who: 'Ивайло', note: null })
  })
  it('taken out to a store with „Прехвърли“', () => {
    expect(describeStoreMovement(m({ type: 'transfer_out', quantity: -10, source_store_id: 'varna' }), names))
      .toMatchObject({ qty: -10, what: 'Изнесено към Варна' })
  })
  it('a revision keeps its number, a plain correction its note', () => {
    expect(describeStoreMovement(m({ type: 'correction', quantity: -2, notes: 'Ревизия №7' }), names))
      .toMatchObject({ what: 'Ревизия №7', note: null })
    expect(describeStoreMovement(m({ type: 'correction', quantity: -1, notes: 'счупен' }), names))
      .toMatchObject({ what: 'Корекция', note: 'счупен' })
  })
  it('a delivery', () => {
    expect(describeStoreMovement(m({ type: 'restock', delivery_id: 'd', source_store_id: null }), names).what).toBe('Доставка Д-000060')
  })
  it('изписване към клиент and its cancel say it in the note', () => {
    expect(describeStoreMovement(m({ type: 'client_dispatch', quantity: -40, source_store_id: null, notes: 'Изписване И-000003 към Фирма' }), names))
      .toMatchObject({ qty: -40, what: 'Изписване И-000003 към Фирма', note: null })
    expect(describeStoreMovement(m({ type: 'client_dispatch', quantity: 40, source_store_id: null }), names).what)
      .toBe('Отменено изписване към клиент')
  })
})

describe('movementTotals', () => {
  it('in and out as positive numbers', () => {
    expect(movementTotals([{ qty: 89 }, { qty: 7 }, { qty: -10 }, { qty: -1 }])).toEqual({ in: 96, out: 11 })
  })
})
