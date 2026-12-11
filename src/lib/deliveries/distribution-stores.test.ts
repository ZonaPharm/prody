import { describe, it, expect } from 'vitest'
import { distributionStores, storesInPlans } from './distribution-stores'

const office = { id: 'office', name: 'Офис', is_warehouse: true, in_distribution: true }
const botev = { id: 'botev', name: 'Ботев', is_warehouse: false, in_distribution: true }
const tele = { id: 'tele', name: 'Телекомплект', is_warehouse: false, in_distribution: false }
const old = { id: 'old', name: 'Бургас', is_warehouse: false } // before the column exists

describe('distributionStores', () => {
  it('leaves out the warehouse and a store taken out of the distribution', () => {
    expect(distributionStores([office, botev, tele]).map(s => s.id)).toEqual(['botev'])
  })

  it('a store without the column (old database) is in', () => {
    expect(distributionStores([office, old]).map(s => s.id)).toEqual(['old'])
  })

  it('a store taken out stays where it already has units planned', () => {
    expect(distributionStores([botev, tele], ['tele']).map(s => s.id)).toEqual(['botev', 'tele'])
  })

  it('a външен склад is never a field, unless it already has units', () => {
    const ext = { id: 'ext', name: 'Телекомплект', is_warehouse: false, in_distribution: true, is_external_storage: true }
    expect(distributionStores([botev, ext]).map(s => s.id)).toEqual(['botev'])
    expect(distributionStores([botev, ext], ['ext']).map(s => s.id)).toEqual(['botev', 'ext'])
  })

  it('the warehouse never becomes a field, even with units', () => {
    expect(distributionStores([office, botev], ['office']).map(s => s.id)).toEqual(['botev'])
  })
})

describe('storesInPlans', () => {
  it('only stores with more than 0', () => {
    expect(storesInPlans([{ tele: 3, botev: 0 }, { tele: '', old: '2' }, { x: null, y: undefined }]).sort()).toEqual(['old', 'tele'])
  })
})
