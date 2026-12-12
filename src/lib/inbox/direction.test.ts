import { describe, expect, it } from 'vitest'
import { chosenDirection, documentDirection, ownBy, ownCompanies, ownSuggestions } from './direction'
import { directionCheck, documentChecks } from './checks'
import { readDocSchema, type MatchResult } from './types'

const own = [{ name: 'Зона Фарма ЕООД', eik: '203139612' }, { name: 'Зонафарм ООД', eik: '202415214' }]
const doc = (supplier: object, buyer: object) => readDocSchema.parse({
  kind: 'invoice', supplier, buyer, totals: { net: 10, vat: 2, gross: 12 },
  lines: [{ name: 'Витамин', quantity: 1, unit_price: 10, vat_rate: 20, line_total: 10 }],
})
const match: MatchResult = {
  supplier: null, order: null, missing_from_doc: [], duplicate_of: null,
  lines: [{ index: 0, product_id: null, product_name: null, match: 'none', candidates: [], last_cost: null, unit_cost: 12, ordered_qty: null }],
}

describe('which way the goods go', () => {
  it('we buy: a delivery (by ЕИК, also as a ДДС number)', () => {
    const d = documentDirection(doc({ name: '"ФАРМНЕТ" ЕАД', eik: '202513217' }, { name: 'ЗОНАФАРМ ООД', vat_number: 'BG202415214' }), own)
    expect(d).toEqual({ value: 'in', by: 'eik', other: '"ФАРМНЕТ" ЕАД' })
  })

  it('we sell or hand over: outgoing', () => {
    const d = documentDirection(doc({ name: 'Зона Фарма ЕООД', eik: '203139612' }, { name: 'ТЕЛЕКОМПЛЕКТ АД' }), own)
    expect(d.value).toBe('out')
    expect(d.other).toBe('ТЕЛЕКОМПЛЕКТ АД')
  })

  it('between our own companies', () => {
    expect(documentDirection(doc({ name: 'Зона Фарма ЕООД', eik: '203139612' }, { name: 'Зонафарм ООД', eik: '202415214' }), own).value).toBe('internal')
  })

  it('without a ЕИК the brand name tells it, even with no companies set', () => {
    const d = documentDirection(doc({ name: 'ТЕЛЕКОМПЛЕКТ АД' }, { name: 'Зонафарм ООД' }), [])
    expect(d).toEqual({ value: 'in', by: 'name', other: 'ТЕЛЕКОМПЛЕКТ АД' })
    expect(ownBy({ name: '„ЗОНА ФАРМ“ ЕООД', eik: null, vat_number: null }, [])).toBe('name')
  })

  it('neither side ours: not clear', () => {
    expect(documentDirection(doc({ name: 'Фарма Х' }, { name: 'Аптека Y' }), own).value).toBe('unknown')
  })

  it('a person’s choice wins', () => {
    expect(chosenDirection('out', doc({ name: 'A' }, { name: 'B' }))).toEqual({ value: 'out', by: 'person', other: 'B' })
  })

  it('outgoing: no supplier, order or price checks, and it says it is not a delivery', () => {
    const d = doc({ name: 'Зона Фарма ЕООД', eik: '203139612' }, { name: 'Клиент' })
    const checks = documentChecks(d, match, documentDirection(d, own))
    expect(checks[0].key).toBe('direction')
    expect(checks[0].text).toMatch(/Не е доставка/)
    expect(checks.map(c => c.key)).not.toContain('supplier')
    expect(checks.map(c => c.key)).not.toContain('products')
    expect(checks.map(c => c.key)).toContain('sum')
  })

  it('incoming keeps the delivery checks; unknown asks to choose', () => {
    const d = doc({ name: 'Фарма Х', eik: '123456789' }, { name: 'Зона Фарма ЕООД', eik: '203139612' })
    const keys = documentChecks(d, match, documentDirection(d, own)).map(c => c.key)
    expect(keys).toContain('supplier')
    expect(keys).toContain('products')
    expect(directionCheck({ value: 'unknown', by: 'none', other: null }).text).toMatch(/Изберете посоката/)
  })

  it('settings list is tidied; suggestions come from documents with the brand', () => {
    expect(ownCompanies([{ name: ' Зона Фарма ЕООД ', eik: 'BG203139612' }, { name: '', eik: 'x' }, null])).toEqual([{ name: 'Зона Фарма ЕООД', eik: '203139612' }])
    const s = ownSuggestions([
      { supplier: { name: '"ФАРМНЕТ" ЕАД', eik: '202513217', vat_number: null }, buyer: { name: 'Зона Фарма ЕООД', eik: '203139612', vat_number: null } },
      { supplier: { name: 'X', eik: null, vat_number: null }, buyer: { name: 'ЗОНАФАРМ ООД', eik: null, vat_number: 'BG202415214' } },
    ], [{ name: 'Зона Фарма ЕООД', eik: '203139612' }])
    expect(s).toEqual([{ name: 'ЗОНАФАРМ ООД', eik: '202415214' }])
  })
})

describe('what Prody does with a document', () => {
  it('only goods we receive on an invoice, delivery note or protocol become a delivery', async () => {
    const { documentAction } = await import('./direction')
    expect(documentAction('invoice', 'in').delivery).toBe(true)
    expect(documentAction('delivery_note', 'in').delivery).toBe(true)
    expect(documentAction('handover', 'in').delivery).toBe(true)
    expect(documentAction('invoice', 'out')).toMatchObject({ delivery: false, dispatch: true, text: expect.stringMatching(/Изходящ/) })
    expect(documentAction('proforma', 'in')).toMatchObject({ delivery: false, text: expect.stringMatching(/Проформа/) })
    expect(documentAction('order', 'out').delivery).toBe(false)
    expect(documentAction('credit_note', 'in').delivery).toBe(false)
    expect(documentAction('invoice', 'unknown').delivery).toBe(false)
    expect(documentAction('invoice', 'internal').delivery).toBe(false)
    expect(documentAction('other', 'in').delivery).toBe(false)
  })

  it('a proforma has no supplier or order checks', () => {
    const d = readDocSchema.parse({ kind: 'proforma', supplier: { name: 'Фарма Х', eik: '123456789' }, buyer: { name: 'Зона Фарма ЕООД', eik: '203139612' }, lines: [{ name: 'A', quantity: 1, unit_price: 1, line_total: 1 }], totals: { net: 1 } })
    const keys = documentChecks(d, match, documentDirection(d, own)).map(c => c.key)
    expect(keys).not.toContain('supplier')
    expect(keys).toContain('direction')
  })

  it('the person’s outgoing choice names the other side, not us', () => {
    const d = doc({ name: 'Фарма Х', eik: '123456789' }, { name: 'Зона Фарма ЕООД', eik: '203139612' })
    expect(chosenDirection('out', d, own).other).toBe('Фарма Х')
  })
})
