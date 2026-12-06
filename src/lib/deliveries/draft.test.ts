import { describe, expect, it } from 'vitest'
import { draftTotals, lineMissing, lineProblem, parseMoney, parseQty, saveBlocker, toDraftPayload, type DraftLineState } from './draft'

function line(over: Partial<DraftLineState> = {}): DraftLineState {
  return {
    key: 'k1',
    id: null,
    product: { id: 'p1', name: 'Крем', sku: null, image: null, status: 'active', price: 8.9 },
    supplier_id: 's1',
    doc_number: ' 123 ',
    lot_number: '',
    expiry: '',
    quantity: '100',
    pack_size: '',
    unit_cost: '5,40',
    needs_label: true,
    label_kind: 'full',
    plan: { a: '20', b: '', c: '10' },
    ...over,
  }
}

describe('parsing what was typed', () => {
  it('quantities are whole numbers', () => {
    expect(parseQty('12')).toBe(12)
    expect(parseQty(' 12 ')).toBe(12)
    expect(parseQty('1.5')).toBeNull()
    expect(parseQty('')).toBeNull()
  })

  it('prices take a comma or a point, up to four decimals', () => {
    expect(parseMoney('5,40')).toBe(5.4)
    expect(parseMoney('5.4')).toBe(5.4)
    expect(parseMoney('0')).toBe(0)
    expect(parseMoney('5,40 €')).toBeNull()
    expect(parseMoney('-1')).toBeNull()
  })
})

describe('a line', () => {
  it('names what is missing', () => {
    expect(lineProblem(line())).toBeNull()
    expect(lineProblem(line({ quantity: '' }))).toBe('количество')
    expect(lineProblem(line({ quantity: '0' }))).toBe('количество')
    expect(lineProblem(line({ unit_cost: '' }))).toBe('доставна цена')
    expect(lineProblem(line({ pack_size: '0' }))).toBe('бройки в кутия')
    expect(lineProblem(line({ plan: { a: 'x' } }))).toBe('разпределение')
  })

  it('becomes the autosave body: numbers, trimmed text, plan rows above zero', () => {
    expect(toDraftPayload({ order_ref: ' ', notes: 'бележка' }, [line()])).toEqual({
      order_ref: null,
      notes: 'бележка',
      items: [{
        id: null,
        key: 'k1',
        product_id: 'p1',
        supplier_id: 's1',
        doc_number: '123',
        lot_number: null,
        expiry_date: null,
        pack_size: 1,
        quantity: 100,
        unit_cost: 5.4,
        needs_label: null,
        label_kind: null,
        plan: [{ store_id: 'a', planned_qty: 20 }, { store_id: 'c', planned_qty: 10 }],
      }],
    })
  })

  it('sends "Без етикет" only when it was changed on this screen', () => {
    expect(toDraftPayload({ order_ref: '', notes: '' }, [line({ needs_label: false })]).items[0].needs_label).toBeNull()
    expect(toDraftPayload({ order_ref: '', notes: '' }, [line({ needs_label: false, label_changed: true })]).items[0].needs_label).toBe(false)
    // "Само цена" is sent as the kind; the database derives needs_label from it.
    const price = toDraftPayload({ order_ref: '', notes: '' }, [line({ needs_label: false, label_kind: 'price', label_changed: true })]).items[0]
    expect([price.label_kind, price.needs_label]).toEqual(['price', false])
    expect(toDraftPayload({ order_ref: '', notes: '' }, [line({ label_kind: 'price' })]).items[0].label_kind).toBeNull()
  })
})

describe('партида и срок на годност', () => {
  it('are sent trimmed, the date as YYYY-MM-DD; a month means its last day', () => {
    const item = toDraftPayload({ order_ref: '', notes: '' }, [line({ lot_number: ' A12 ', expiry: '05.2027' })]).items[0]
    expect([item.lot_number, item.expiry_date]).toEqual(['A12', '2027-05-31'])
  })
  it('a half-typed date is not sent (the saved one stays) and holds „Запиши“', () => {
    const l = line({ expiry: '05.202' })
    expect('expiry_date' in toDraftPayload({ order_ref: '', notes: '' }, [l]).items[0]).toBe(false)
    expect(lineProblem(l)).toBe('срок на годност (напр. 05.2027)')
    expect(lineMissing(l)).toEqual(['верен срок на годност'])
  })
  it('are by choice: empty is fine', () => {
    expect(lineProblem(line({ lot_number: '', expiry: '' }))).toBeNull()
  })
})

describe('what a line still needs', () => {
  it('a complete line needs nothing', () => {
    expect(lineMissing(line())).toEqual([])
  })
  it('a freshly picked product asks for count and price together', () => {
    expect(lineMissing(line({ quantity: '', unit_cost: '' }))).toEqual(['бройки', 'цена'])
  })
  it('names a bad box size and a bad distribution', () => {
    expect(lineMissing(line({ pack_size: '0', plan: { a: 'x' } }))).toEqual(['бройки в кутия', 'разпределение'])
  })
})

describe('the draft', () => {
  it('adds up lines, units and value', () => {
    const t = draftTotals([line(), line({ key: 'k2', quantity: '10', unit_cost: '1' })])
    expect(t).toEqual({ lines: 2, units: 110, value: 550 })
  })

  it('cannot be saved empty, with an incomplete line, or over-planned', () => {
    expect(saveBlocker([])).toBe('Добавете поне един ред')
    expect(saveBlocker([line({ unit_cost: '' })])).toMatch(/Ред 1 .*доставна цена/)
    expect(saveBlocker([line({ quantity: '20' })])).toMatch(/Ред 1 .*разпределено повече, отколкото е дошло. Намалете магазините/)
    expect(saveBlocker([line()])).toBeNull()
  })
})
