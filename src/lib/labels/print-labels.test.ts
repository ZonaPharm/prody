import { describe, expect, it } from 'vitest'
import { deliveryItemLabel, labelMeta, priceChangeLabel, productLabel } from './print-labels'
import { DEFAULT_LABEL_OPTIONS } from './options'

describe('productLabel', () => {
  it('prints one label of the product, with no delivery number', () => {
    expect(productLabel({
      id: 'p1', name: 'Крем', description: '<p>Нощен&nbsp;крем</p>', price: '12.50',
      barcode: null, internal_barcode: '2000000000015', sku: 'K-1',
    })).toEqual({
      key: 'p1', name: 'Крем', description: 'Нощен крем', price: 12.5,
      code: '2000000000015', source: '', count: 1, priceOnly: false, importer: '', options: DEFAULT_LABEL_OPTIONS,
    })
  })

  it('prints a price-only sticker for a product of kind "Само цена"', () => {
    expect(productLabel({ id: 'p3', name: 'Шампоан', price: 9.9, barcode: '3800000000002', label_kind: 'price' }).priceOnly).toBe(true)
    expect(productLabel({ id: 'p4', name: 'Сироп', price: 9.9, label_kind: 'full' }).priceOnly).toBe(false)
    expect(productLabel({ id: 'p5', name: 'Готов', price: 9.9, label_kind: 'none' }).priceOnly).toBe(false)
  })

  it('carries the label settings of the product, with defaults for the rest', () => {
    const l = productLabel({ id: 'p6', name: 'Крем', price: 1, label_options: { sheet: '5x13', barcode: false } })
    expect(l.options).toEqual({ ...DEFAULT_LABEL_OPTIONS, sheet: '5x13', barcode: false })
    expect(productLabel({ id: 'p7', name: 'Крем', price: 1 }).options).toEqual(DEFAULT_LABEL_OPTIONS)
  })

  it('adds the shop texts the product is set to print, as plain text', () => {
    const p = { id: 'p8', name: 'Крем', description: 'Нощен крем.', price: 1, wp_usage: '<p>Вечер.</p>', wp_ingredients: 'Aqua', wp_warnings: 'Само външно.' }
    expect(productLabel(p).description).toBe('Нощен крем.')
    expect(productLabel({ ...p, label_options: { usage: true, warnings: true } }).description)
      .toBe('Нощен крем. Употреба: Вечер. Внимание: Само външно.')
  })

  it('uses the short web description when there is no description, and no price as null', () => {
    const l = productLabel({ id: 'p2', name: 'Чай', description: '', wp_short_description: 'Билков', price: null, barcode: '3800000000001' })
    expect(l.description).toBe('Билков')
    expect(l.price).toBeNull()
    expect(l.code).toBe('3800000000001')
  })
})

describe('deliveryItemLabel', () => {
  it('counts the units still without a label and names the delivery', () => {
    const l = deliveryItemLabel({
      id: 'i1', received_qty: 10, labelled_qty: 3, delivery: { number: 29 },
      product: { name: 'Крем', price: 5, barcode: '3800000000001' },
    })
    expect(l).toMatchObject({ key: 'i1', name: 'Крем', count: 7, price: 5, code: '3800000000001' })
    expect(l.source).toMatch(/29/)
  })

  it('never goes below zero and copes with a missing product', () => {
    const l = deliveryItemLabel({ id: 'i2', received_qty: 2, labelled_qty: 5, product: null })
    expect(l.count).toBe(0)
    expect(l.name).toBe('—')
    expect(l.code).toBe('')
  })
})

describe('labelMeta', () => {
  it('leaves out the empty source for a catalogue label', () => {
    expect(labelMeta({ source: '', code: '200123' }, '1,00 €')).toBe('200123 · 1,00 €')
  })
  it('keeps the delivery and says when there is no barcode', () => {
    expect(labelMeta({ source: 'Д-000029', code: '' }, '1,00 €')).toBe('Д-000029 · без баркод · 1,00 €')
  })
})

describe('the importer on the label', () => {
  it('is printed only when the product is set to, as „Вносител: …“', () => {
    const p = { id: 'p9', name: 'Крем', price: 1, importer: ' Арома  ЕООД ' }
    expect(productLabel(p).importer).toBe('')
    expect(productLabel({ ...p, label_options: { importer: true } }).importer).toBe('Вносител: Арома ЕООД')
    expect(productLabel({ id: 'p10', name: 'Крем', price: 1, label_options: { importer: true } }).importer).toBe('')
  })
})

describe('priceChangeLabel', () => {
  const p = { id: 'p1', name: 'Магнезий', price: 12.5, label_kind: 'none' }
  it('as many labels as units in the location, for that store', () => {
    const l = priceChangeLabel(p as any, { id: 'r1', units: 4 }, 'Ботев', 'full')
    expect(l).toMatchObject({ key: 'r1', count: 4, source: 'за Ботев', price: 12.5, priceOnly: false })
  })
  it('a „Готов“ product with a price stuck by hand gets a „Само цена“ sticker', () => {
    expect(priceChangeLabel(p as any, { id: 'r1', units: 2 }, 'Ботев', 'price').priceOnly).toBe(true)
  })
})
