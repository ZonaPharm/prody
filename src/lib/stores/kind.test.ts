import { describe, it, expect } from 'vitest'
import { canSellAt, isExternalStorage, isShop } from './kind'

const office = { is_warehouse: true }
const shop = { is_warehouse: false }
const tele = { is_warehouse: false, is_external_storage: true }
const oldRow = {} // before the column exists

describe('store kinds', () => {
  it('a външен склад is not a shop and nothing is sold there', () => {
    expect(isExternalStorage(tele)).toBe(true)
    expect(isShop(tele)).toBe(false)
    expect(canSellAt(tele)).toBe(false)
  })
  it('Офис is not a shop but sells', () => {
    expect(isShop(office)).toBe(false)
    expect(canSellAt(office)).toBe(true)
  })
  it('a store, also one read before the column existed', () => {
    for (const s of [shop, oldRow]) {
      expect(isShop(s)).toBe(true)
      expect(canSellAt(s)).toBe(true)
      expect(isExternalStorage(s)).toBe(false)
    }
  })
})
