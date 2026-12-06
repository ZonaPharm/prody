import { describe, expect, it } from 'vitest'
import { productLabelFace } from './product-face'
import { labelOptionsOf } from './options'

describe('productLabelFace', () => {
  const o = labelOptionsOf({})
  it('uses the saved product as the form would', () => {
    const f = productLabelFace({ name: ' Пластири ', description: '<p>За  сън</p>', price: 12.9, barcode: '3800000000001' }, o)
    expect(f.name).toBe('Пластири')
    expect(f.price).toBe(12.9)
    expect(f.code).toBe('3800000000001')
    expect(f.description).toContain('За сън')
  })
  it('reads a typed price and falls back to the short shop text', () => {
    const f = productLabelFace({ name: '', price: '7.50', wp_short_description: 'Кратко' }, o)
    expect(f.name).toBe('Име на продукта')
    expect(f.price).toBe(7.5)
    expect(f.description).toContain('Кратко')
    expect(productLabelFace({ price: '' }, o).price).toBeNull()
    expect(productLabelFace({ price: 'abc' }, o).price).toBeNull()
  })
})

describe('productLabelFace importer', () => {
  it('shows the importer as typed only when it is set to print', () => {
    expect(productLabelFace({ name: 'Крем', importer: 'Арома ЕООД' }, labelOptionsOf({})).importer).toBe('')
    expect(productLabelFace({ name: 'Крем', importer: 'Арома ЕООД' }, labelOptionsOf({ importer: true })).importer).toBe('Вносител: Арома ЕООД')
  })
})
