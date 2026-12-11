import { describe, it, expect } from 'vitest'
import { deliverySummary, doneSummary } from './summary'

describe('deliverySummary', () => {
  it('says what enters Офис, the price change and that sales stay', () => {
    const s = deliverySummary({
      supplierName: 'Фармнет', orderNumber: 12, skipped: 1,
      lines: [
        { name: 'Чай', quantity: 10, unit_cost: 2.5, last_cost: 2 },
        { name: 'Крем', quantity: 2, unit_cost: 5, last_cost: 5 },
      ],
    })
    expect(s[0]).toContain('чернова на доставка от Фармнет по поръчка ПР-000012')
    expect(s.join(' ')).toContain('в Офис влизат 12 бр. от 2 продукта: 10 × Чай; 2 × Крем')
    expect(s.join(' ')).toContain('Доставната цена се сменя при 1 продукт: Чай 2,00 → 2,50')
    expect(s.join(' ')).toContain('Общо 35,00 с ДДС')
    expect(s.join(' ')).toContain('1 ред от документа не влиза')
    expect(s.at(-1)).toBe('Продажбите не се променят.')
  })
  it('lists at most six products', () => {
    const lines = Array.from({ length: 8 }, (_, i) => ({ name: `П${i}`, quantity: 1, unit_cost: null, last_cost: null }))
    const s = deliverySummary({ supplierName: null, orderNumber: null, skipped: 0, lines })
    expect(s.join(' ')).toContain('и още 2')
    expect(s.join(' ')).toContain('Разпределението по обекти се избира в доставката.')
  })
})

describe('doneSummary', () => {
  it('a received invoice closed without a delivery says so', () => {
    expect(doneSummary('invoice', 'in')[0]).toContain('без доставка')
  })
  it('an outgoing invoice closed without a dispatch says so', () => {
    const s = doneSummary('invoice', 'out')
    expect(s[0]).toContain('без изписване')
    expect(s[1]).toContain('продажбите не се променят')
  })
})

describe('deliverySummary full stops', () => {
  it('no double full stop after a name ending in „бр.“', () => {
    const s = deliverySummary({ supplierName: null, orderNumber: null, skipped: 0, lines: [{ name: 'Чай 20 бр.', quantity: 1, unit_cost: 1, last_cost: 1 }] })
    expect(s[1]).toBe('При приемане в Офис влизат 1 бр. от 1 продукт: 1 × Чай 20 бр.')
  })
})

describe('doneSummary other outgoing', () => {
  it('an outgoing proforma is for reference', () => {
    expect(doneSummary('proforma', 'out')[0]).toContain('Проформа')
  })
})
