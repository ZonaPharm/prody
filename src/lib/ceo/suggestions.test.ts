import { describe, expect, it } from 'vitest'
import {
  moveLineKey, orderLineKey, roundToPack, suggest, supplierOfProducts, linesText, planRows,
  type SuggestInput, type SProduct,
} from './suggestions'

const OFFICE = 'office'
const BOTEV = 'botev'
const VARNA = 'varna'
const TELE = 'tele'

const product = (id: string, over: Partial<SProduct> = {}): SProduct => ({
  id, name: `Продукт ${id}`, sku: null, min_quantity: 2, supplier_id: 'sup1', pack: 1, ...over,
})

function input(over: Partial<SuggestInput> = {}): SuggestInput {
  return {
    stores: [
      { id: OFFICE, name: 'Офис', is_warehouse: true, selling: true },
      { id: BOTEV, name: 'Ботев', is_warehouse: false, selling: true },
      { id: VARNA, name: 'Варна', is_warehouse: false, selling: true },
      { id: TELE, name: 'Телекомплект', is_warehouse: false, selling: false },
    ],
    products: [product('p1')],
    suppliers: [{ id: 'sup1', name: 'Панацея' }],
    stock: [],
    sold30: [],
    sold60: [],
    onTrip: [],
    requested: [],
    officeFree: {},
    ordered: {},
    rejected: new Set(),
    ...over,
  }
}

describe('order suggestions', () => {
  it('proposes an order when the chain runs out within 3 weeks', () => {
    // 30 sold in 30 days = 1 a day; 10 in stock -> 10 days left.
    const r = suggest(input({
      stock: [{ store_id: BOTEV, product_id: 'p1', qty: 4 }, { store_id: OFFICE, product_id: 'p1', qty: 6 }],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 20 }, { store_id: VARNA, product_id: 'p1', qty: 10 }],
    }))
    expect(r.orders).toHaveLength(1)
    const o = r.orders[0]
    expect(o.supplier_name).toBe('Панацея')
    expect(o.lines[0]).toMatchObject({ product_id: 'p1', sold: 30, have: 10, ordered: 0, days_left: 10, qty: 35 })
    // 45 days of 1 a day = 45, less the 10 we have.
    expect(o.units).toBe(35)
  })

  it('counts what is already ordered and does not propose when it is enough', () => {
    const r = suggest(input({
      stock: [{ store_id: BOTEV, product_id: 'p1', qty: 4 }],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 30 }],
      ordered: { p1: 30 },
    }))
    expect(r.orders).toHaveLength(0)
  })

  it('does not count a storage that does not sell (Телекомплект)', () => {
    const r = suggest(input({
      stock: [{ store_id: TELE, product_id: 'p1', qty: 500 }],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 30 }],
    }))
    expect(r.orders[0].lines[0].have).toBe(0)
  })

  it('leaves out products that hardly sell and rejected ones', () => {
    expect(suggest(input({ sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 1 }] })).orders).toHaveLength(0)
    const sold30 = [{ store_id: BOTEV, product_id: 'p1', qty: 30 }]
    expect(suggest(input({ sold30 })).orders).toHaveLength(1)
    expect(suggest(input({ sold30, rejected: new Set([orderLineKey('p1')]) })).orders).toHaveLength(0)
  })

  it('rounds up to the pack', () => {
    expect(roundToPack(35, 12)).toBe(36)
    expect(roundToPack(35, 1)).toBe(35)
    expect(roundToPack(35, 0)).toBe(35)
    const r = suggest(input({
      products: [product('p1', { pack: 12 })],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 30 }],
    }))
    expect(r.orders[0].lines[0].qty).toBe(48)
  })

  it('splits to the stores that lack it, after what Офис can send now', () => {
    const r = suggest(input({
      stock: [{ store_id: BOTEV, product_id: 'p1', qty: 0 }, { store_id: VARNA, product_id: 'p1', qty: 1 }, { store_id: OFFICE, product_id: 'p1', qty: 2 }],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 20 }, { store_id: VARNA, product_id: 'p1', qty: 10 }],
      officeFree: { p1: 2 },
    }))
    const line = r.orders[0].lines[0]
    // Ботев: target 19 (28 days of 20/30), Office gives 2 first -> 17; Варна: target 10 - 1 = 9.
    expect(line.plan).toEqual({ [BOTEV]: 17, [VARNA]: 9 })
    expect(line.qty).toBe(42)
    expect(planRows(line.plan)).toHaveLength(2)
  })

  it('lists products without a supplier apart', () => {
    const r = suggest(input({
      products: [product('p1', { supplier_id: null })],
      sold30: [{ store_id: BOTEV, product_id: 'p1', qty: 30 }],
    }))
    expect(r.orders).toHaveLength(0)
    expect(r.noSupplier).toEqual([{ product_id: 'p1', name: 'Продукт p1', days_left: 0, qty: 45 }])
  })
})

describe('moves between stores', () => {
  const base = {
    // Ботев has 12 and sold 1 in 60 days; Варна has 0 and sold 6 in 30 days.
    stock: [{ store_id: BOTEV, product_id: 'p1', qty: 12 }, { store_id: VARNA, product_id: 'p1', qty: 0 }],
    sold60: [{ store_id: BOTEV, product_id: 'p1', qty: 1 }, { store_id: VARNA, product_id: 'p1', qty: 8 }],
    sold30: [{ store_id: VARNA, product_id: 'p1', qty: 6 }],
  }

  it('proposes moving the spare from the store where it stands', () => {
    const r = suggest(input(base))
    expect(r.moves).toHaveLength(1)
    const m = r.moves[0]
    expect(m).toMatchObject({ from_name: 'Ботев', to_name: 'Варна' })
    // Варна needs max(2×2, 28 days of 6/30 = 6) = 6; Ботев keeps 2 and could give 10.
    expect(m.lines[0]).toMatchObject({ qty: 6, from_qty: 12, from_sold: 1, to_qty: 0, reason: 'out' })
  })

  it('does not move when Офис has enough free', () => {
    const r = suggest(input({ ...base, officeFree: { p1: 10 } }))
    expect(r.moves).toHaveLength(0)
  })

  it('does not take from a store that sells it', () => {
    const r = suggest(input({ ...base, sold60: [{ store_id: BOTEV, product_id: 'p1', qty: 10 }] }))
    // 12 units at 10 per 60 days = 72 days < 90: it sells there.
    expect(r.moves).toHaveLength(0)
  })

  it('never takes from Офис or a storage that does not sell', () => {
    const r = suggest(input({
      ...base,
      stock: [{ store_id: TELE, product_id: 'p1', qty: 96 }, { store_id: VARNA, product_id: 'p1', qty: 0 }],
    }))
    expect(r.moves).toHaveLength(0)
  })

  it('skips a rejected route for that product', () => {
    const r = suggest(input({ ...base, rejected: new Set([moveLineKey('p1', BOTEV, VARNA)]) }))
    expect(r.moves).toHaveLength(0)
  })

  it('does not move a single unit to a store that still has some', () => {
    const r = suggest(input({
      ...base,
      stock: [{ store_id: BOTEV, product_id: 'p1', qty: 3 }, { store_id: VARNA, product_id: 'p1', qty: 1 }],
      sold30: [{ store_id: VARNA, product_id: 'p1', qty: 3 }],
    }))
    // Ботев can give 1 (keeps 2); Варна has 1: not worth it.
    expect(r.moves).toHaveLength(0)
  })
})

describe('helpers', () => {
  it('takes the newest supplier line per product', () => {
    const m = supplierOfProducts([
      { product_id: 'p1', supplier_id: 'a', pack_size: 6, at: '2026-11-01' },
      { product_id: 'p1', supplier_id: 'b', pack_size: null, at: '2026-12-01' },
      { product_id: 'p2', supplier_id: null, at: '2026-12-01' },
    ])
    expect(m.get('p1')).toMatchObject({ supplier_id: 'b', pack: 6 })
    expect(m.has('p2')).toBe(false)
  })

  it('words', () => {
    expect(linesText(1, 5)).toBe('1 продукт, 5 бр.')
    expect(linesText(3, 14)).toBe('3 продукта, 14 бр.')
  })
})
