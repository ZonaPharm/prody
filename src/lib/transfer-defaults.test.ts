import { describe, expect, it } from 'vitest'
import { defaultTransferFrom } from './transfer-defaults'

const STORES = [
  { id: 'zaimov', is_warehouse: false },
  { id: 'office', is_warehouse: true },
  { id: 'varna', is_warehouse: false },
]

describe('defaultTransferFrom (Прехвърли: „От магазин“)', () => {
  it('starts from Офис when it has stock', () => {
    expect(defaultTransferFrom(STORES, [{ store_id: 'zaimov', qty: 30 }, { store_id: 'office', qty: 2 }])).toBe('office')
  })
  it('otherwise from the store with the most', () => {
    expect(defaultTransferFrom(STORES, [{ store_id: 'zaimov', qty: 3 }, { store_id: 'varna', qty: 9 }, { store_id: 'office', qty: 0 }])).toBe('varna')
  })
  it('leaves it empty when there is nothing anywhere', () => {
    expect(defaultTransferFrom(STORES, [])).toBe('')
  })
})
