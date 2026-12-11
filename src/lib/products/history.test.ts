import { describe, expect, it } from 'vitest'
import { buildProductHistory, filterHistory, fixPreview, type MovementRow, type SaleRow } from './history'

const OFFICE = 'office'
const VARNA = 'varna'
const ZAIMOV = 'zaimov'

const users: Record<string, string> = { u1: 'Деси', u2: 'Мария', u3: 'Ивайло' }
const lookups = {
  userName: (id: string | null) => (id ? users[id] ?? null : null),
  deliveryNumber: (id: string) => (id === 'd1' ? 60 : null),
  shipmentNumber: (id: string) => (id === 'sh1' ? 47 : null),
  shipmentTrip: (id: string) => (id === 'sh1' ? 't1' : null),
  receiptNumber: (g: string | null) => (g === 'g1' ? '0001234' : null),
}

let n = 0
function mv(p: Partial<MovementRow> & Pick<MovementRow, 'type' | 'quantity' | 'store_id' | 'created_at'>): MovementRow {
  n += 1
  return {
    id: `m${n}`, unit_cost: 2, unit_price: null, source_store_id: null, sale_id: null, delivery_id: null,
    shipment_id: null, notes: null, created_by: 'u1', ...p,
  }
}

function sale(p: Partial<SaleRow> & Pick<SaleRow, 'id' | 'store_id' | 'quantity' | 'created_at'>): SaleRow {
  return { sold_by: 'u2', sale_price: 5, payment_method: 'cash', sale_group_id: null, voided: false, voided_at: null, voided_by: null, ...p }
}

describe('buildProductHistory', () => {
  const T1 = '2026-12-01T08:00:00.000+00:00'
  const T2 = '2026-12-02T09:00:00.000+00:00'
  const T3 = '2026-12-03T10:00:00.000+00:00'
  const T4 = '2026-12-04T11:00:00.000+00:00'
  const OLD = '2026-08-01T07:00:00.000+00:00'

  const movements: MovementRow[] = [
    mv({ type: 'restock', quantity: 20, store_id: OFFICE, delivery_id: 'd1', created_at: T1, notes: 'Доставка Д-000060' }),
    // A shipment out of two Офис batches: four rows, one line.
    mv({ type: 'transfer_out', quantity: -3, store_id: OFFICE, source_store_id: VARNA, shipment_id: 'sh1', delivery_id: 'd1', created_at: T2, created_by: 'u3' }),
    mv({ type: 'transfer_in', quantity: 3, store_id: VARNA, source_store_id: OFFICE, shipment_id: 'sh1', delivery_id: 'd1', created_at: T2, created_by: 'u3' }),
    mv({ type: 'transfer_out', quantity: -2, store_id: OFFICE, source_store_id: VARNA, shipment_id: 'sh1', delivery_id: 'd1', created_at: T2, created_by: 'u3' }),
    mv({ type: 'transfer_in', quantity: 2, store_id: VARNA, source_store_id: OFFICE, shipment_id: 'sh1', delivery_id: 'd1', created_at: T2, created_by: 'u3' }),
    // A sale out of two batches: one line, the seller from the sale.
    mv({ id: 'sell-a', type: 'sell', quantity: -1, store_id: VARNA, sale_id: 's1', unit_price: 5, created_at: T3, created_by: 'u2' }),
    mv({ id: 'sell-b', type: 'sell', quantity: -1, store_id: VARNA, sale_id: 's1', unit_price: 5, created_at: T3, created_by: 'u2' }),
    mv({ id: 'corr', type: 'correction', quantity: -1, store_id: OFFICE, created_at: T4 }),
  ]
  const sales: SaleRow[] = [
    sale({ id: 's1', store_id: VARNA, quantity: 2, created_at: T3, sale_group_id: 'g1', payment_method: 'card' }),
    // Before 30.08.2026: no movement, took the units all the same.
    sale({ id: 's0', store_id: ZAIMOV, quantity: 1, created_at: OLD }),
  ]
  const corrections = [{ movement_id: 'corr', reason: 'damaged', old_quantity: 15, new_quantity: 14, notes: null }]

  const stockNow = new Map([[OFFICE, 14], [VARNA, 3], [ZAIMOV, -1 + 1]])
  const h = buildProductHistory({ movements, sales, corrections, stockNow, lookups })

  it('puts the newest line first and one line per action', () => {
    expect(h.entries.map(e => e.kind)).toEqual(['correction', 'sale', 'shipment', 'delivery', 'sale'])
  })

  it('reads a shipment from Офис to the store as one line with both counts after it', () => {
    const s = h.entries.find(e => e.kind === 'shipment')!
    expect(s.title).toBe('Пратка П-000047')
    expect(s.fromStoreId).toBe(OFFICE)
    expect(s.toStoreId).toBe(VARNA)
    expect(s.person).toBe('Ивайло')
    expect(s.changes).toEqual([
      { storeId: OFFICE, qty: -5, after: 15 },
      { storeId: VARNA, qty: 5, after: 5 },
    ])
    expect(s.href).toBe('/deliveries/trips/t1')
    expect(s.detail).toBe('от доставка Д-000060')
    expect(s.movementIds).toHaveLength(4)
  })

  it('shows a till sale with the seller, price, payment and receipt', () => {
    const s = h.entries.find(e => e.saleId === 's1')!
    expect(s.title).toBe('Продажба')
    expect(s.person).toBe('Мария')
    expect(s.changes).toEqual([{ storeId: VARNA, qty: -2, after: 3 }])
    expect(s.detail).toContain('с карта')
    expect(s.detail).toContain('бон 0001234')
    expect(s.fromSalesTable).toBe(false)
  })

  it('adds an old sale with no movement from the sales table', () => {
    const s = h.entries.find(e => e.saleId === 's0')!
    expect(s.fromSalesTable).toBe(true)
    expect(s.person).toBe('Мария')
    expect(s.changes).toEqual([{ storeId: ZAIMOV, qty: -1, after: -1 }])
  })

  it('gives a correction its reason and before/after', () => {
    const c = h.entries.find(e => e.kind === 'correction')!
    expect(c.detail).toBe('Повреден продукт · беше 15, стана 14')
    expect(c.changes).toEqual([{ storeId: OFFICE, qty: -1, after: 14 }])
  })

  it('names the delivery with its number and link', () => {
    const d = h.entries.find(e => e.kind === 'delivery')!
    expect(d.title).toBe('Доставка Д-000060')
    expect(d.href).toBe('/deliveries/d1')
    expect(d.changes).toEqual([{ storeId: OFFICE, qty: 20, after: 20 }])
  })

  it('reports a store where the history does not add up to the batches', () => {
    // Заимов: the old sale took 1 from stock that came before any movement.
    expect(h.gaps).toEqual([{ storeId: ZAIMOV, history: -1, actual: 0 }])
  })

  it('reports nothing when the history explains the stock', () => {
    const ok = buildProductHistory({ movements, sales: sales.filter(s => s.id !== 's0'), corrections, stockNow: new Map([[OFFICE, 14], [VARNA, 3]]), lookups })
    expect(ok.gaps).toEqual([])
  })

  it('keeps a transfer with only one half and says so', () => {
    const one = buildProductHistory({
      movements: [mv({ type: 'transfer_out', quantity: -2, store_id: OFFICE, source_store_id: VARNA, created_at: T1 })],
      sales: [], corrections: [], stockNow: new Map(), lookups,
    })
    expect(one.entries[0].kind).toBe('transfer')
    expect(one.entries[0].detail).toBe('липсва входящата половина')
  })

  it('joins the two halves of an old transfer written a second apart', () => {
    const old = buildProductHistory({
      movements: [
        mv({ type: 'transfer_out', quantity: -3, store_id: OFFICE, source_store_id: VARNA, created_at: '2026-10-01T08:00:00.100Z' }),
        mv({ type: 'transfer_in', quantity: 3, store_id: VARNA, source_store_id: OFFICE, created_at: '2026-10-01T08:00:01.400Z' }),
        // Another transfer the same way a minute later stays its own line.
        mv({ type: 'transfer_out', quantity: -1, store_id: OFFICE, source_store_id: VARNA, created_at: '2026-10-01T08:01:00.000Z' }),
        mv({ type: 'transfer_in', quantity: 1, store_id: VARNA, source_store_id: OFFICE, created_at: '2026-10-01T08:01:00.900Z' }),
      ],
      sales: [], corrections: [], stockNow: new Map([[OFFICE, -4], [VARNA, 4]]), lookups,
    })
    expect(old.entries.map(e => [e.kind, e.detail, e.changes.map(c => c.qty).join('/')])).toEqual([
      ['transfer', null, '-1/1'],
      ['transfer', null, '-3/3'],
    ])
    expect(old.gaps).toEqual([])
  })

  it('labels a voided sale and its сторно', () => {
    const v = buildProductHistory({
      movements: [
        mv({ type: 'sell', quantity: -1, store_id: VARNA, sale_id: 's9', created_at: T1, created_by: 'u2' }),
        mv({ type: 'void', quantity: 1, store_id: VARNA, sale_id: 's9', created_at: T2, notes: 'Сторнирана продажба — връщане на склад' }),
      ],
      sales: [sale({ id: 's9', store_id: VARNA, quantity: 1, created_at: T1, voided: true })],
      corrections: [], stockNow: new Map([[VARNA, 0]]), lookups,
    })
    expect(v.entries.map(e => e.title)).toEqual(['Сторно', 'Продажба'])
    expect(v.entries[0].detail).toBe('продажба от 01.12.2026 · продавач Мария · Сторнирана продажба — връщане на склад')
    expect(v.entries[1].detail).toContain('сторнирана по-късно')
    expect(v.gaps).toEqual([])
  })

  it('shows a partial сторно once: the sale with all units, the return of a part', () => {
    // Sold 3; 1 returned later: the row keeps 2, a voided row of 1 split from it.
    const v = buildProductHistory({
      movements: [
        mv({ type: 'sell', quantity: -3, store_id: VARNA, sale_id: 's7', created_at: T1, created_by: 'u2' }),
        mv({ type: 'void', quantity: 1, store_id: VARNA, sale_id: 's7b', created_at: T2, notes: 'Частично сторно: 1 от 3 бр. — връщане на склад' }),
      ],
      sales: [
        sale({ id: 's7', store_id: VARNA, quantity: 2, created_at: T1 }),
        sale({ id: 's7b', store_id: VARNA, quantity: 1, created_at: T1, voided: true, split_from: 's7' }),
      ],
      corrections: [], stockNow: new Map([[VARNA, -2]]), lookups,
    })
    expect(v.entries.map(e => e.title)).toEqual(['Сторно', 'Продажба'])
    expect(v.entries[0].detail).toContain('частично сторно')
    expect(v.entries[1].detail).toContain('част сторнирана по-късно')
    expect(v.gaps).toEqual([])
  })

  it('a partial сторно of an old sale (no movement) still adds up', () => {
    const v = buildProductHistory({
      movements: [mv({ type: 'void', quantity: 1, store_id: ZAIMOV, sale_id: 'o1b', created_at: T2 })],
      sales: [
        sale({ id: 'o1', store_id: ZAIMOV, quantity: 2, created_at: OLD }),
        sale({ id: 'o1b', store_id: ZAIMOV, quantity: 1, created_at: OLD, voided: true, split_from: 'o1' }),
      ],
      corrections: [], stockNow: new Map([[ZAIMOV, -2]]), lookups,
    })
    expect(v.entries.map(e => e.title)).toEqual(['Сторно', 'Продажба', 'Продажба'])
    expect(v.gaps).toEqual([])
  })
})

describe('filterHistory', () => {
  const h = buildProductHistory({
    movements: [
      mv({ type: 'restock', quantity: 5, store_id: OFFICE, created_at: '2026-12-01T22:30:00.000Z' }),
      mv({ type: 'transfer_out', quantity: -2, store_id: OFFICE, source_store_id: VARNA, created_at: '2026-12-03T08:00:00.000Z' }),
      mv({ type: 'transfer_in', quantity: 2, store_id: VARNA, source_store_id: OFFICE, created_at: '2026-12-03T08:00:00.000Z' }),
    ],
    sales: [], corrections: [], stockNow: new Map(), lookups,
  })

  it('keeps a transfer under either store', () => {
    expect(filterHistory(h.entries, { storeId: VARNA }).map(e => e.kind)).toEqual(['transfer'])
    expect(filterHistory(h.entries, { storeId: OFFICE })).toHaveLength(2)
  })

  it('filters by kind', () => {
    expect(filterHistory(h.entries, { kind: 'restock' })).toHaveLength(1)
  })

  it('counts days in Sofia time (22:30 UTC on 1.12 is 2.12 in Sofia)', () => {
    expect(filterHistory(h.entries, { from: '2026-12-02', to: '2026-12-02' }).map(e => e.kind)).toEqual(['restock'])
  })
})

describe('fixes', () => {
  const T1 = '2026-12-01T08:00:00.000Z'
  const T2 = '2026-12-02T08:00:00.000Z'
  const T3 = '2026-12-03T08:00:00.000Z'

  const restock = mv({ id: 'r1', type: 'restock', quantity: 10, store_id: VARNA, created_at: T1 })
  const fixRows = [
    mv({ id: 'x1', type: 'reversal', quantity: -9, store_id: VARNA, created_at: T2, fix_id: 'f1', notes: 'Беше 1' }),
  ]
  const fixes = [{
    id: 'f1', kind: 'restock' as const, original_ids: ['r1'], store_id: VARNA, to_store_id: null,
    old_qty: 10, new_qty: 1, reason: 'Беше 1', created_by: 'u1', created_at: T2,
  }]
  const h = buildProductHistory({ movements: [restock, ...fixRows], sales: [], corrections: [], fixes, stockNow: new Map([[VARNA, 1]]), lookups })

  it('shows the fix as its own line and marks the original', () => {
    expect(h.entries.map(e => e.kind)).toEqual(['fix', 'restock'])
    const fix = h.entries[0]
    expect(fix.title).toBe('Поправка')
    expect(fix.detail).toBe('зареждане: 10 → 1 · Беше 1')
    expect(fix.changes).toEqual([{ storeId: VARNA, qty: -9, after: 1 }])
    expect(fix.fixable).toBeNull()
    const original = h.entries[1]
    expect(original.fixes).toEqual([{ person: 'Деси', at: T2, oldQty: 10, newQty: 1, reason: 'Беше 1' }])
    expect(original.fixable).toEqual({ kind: 'restock', movementIds: ['r1'], current: 1, storeId: VARNA, toStoreId: null })
    expect(h.gaps).toEqual([])
    expect(h.stockNow).toEqual({ [VARNA]: 1 })
  })

  it('offers no fix on sales, deliveries or shipments', () => {
    const d = buildProductHistory({
      movements: [
        mv({ type: 'restock', quantity: 5, store_id: OFFICE, delivery_id: 'd1', created_at: T1 }),
        mv({ type: 'sell', quantity: -1, store_id: OFFICE, sale_id: 's1', created_at: T2 }),
        mv({ type: 'transfer_out', quantity: -2, store_id: OFFICE, source_store_id: VARNA, shipment_id: 'sh1', created_at: T3 }),
        mv({ type: 'transfer_in', quantity: 2, store_id: VARNA, source_store_id: OFFICE, shipment_id: 'sh1', created_at: T3 }),
      ],
      sales: [sale({ id: 's1', store_id: OFFICE, quantity: 1, created_at: T2 })], corrections: [], stockNow: new Map(), lookups,
    })
    expect(d.entries.map(e => e.fixable)).toEqual([null, null, null])
  })

  it('offers a fix on a plain transfer and a correction', () => {
    const d = buildProductHistory({
      movements: [
        mv({ id: 'o', type: 'transfer_out', quantity: -4, store_id: OFFICE, source_store_id: VARNA, created_at: T1 }),
        mv({ id: 'i', type: 'transfer_in', quantity: 4, store_id: VARNA, source_store_id: OFFICE, created_at: T1 }),
        mv({ id: 'c', type: 'correction', quantity: -2, store_id: VARNA, created_at: T2 }),
      ],
      sales: [], corrections: [], stockNow: new Map(), lookups,
    })
    expect(d.entries[0].fixable).toEqual({ kind: 'correction', movementIds: ['c'], current: -2, storeId: VARNA, toStoreId: null })
    expect(d.entries[1].fixable).toEqual({ kind: 'transfer', movementIds: ['o', 'i'], current: 4, storeId: OFFICE, toStoreId: VARNA })
  })
})

describe('fixPreview', () => {
  const name = (id: string | null) => ({ [OFFICE]: 'Офис', [VARNA]: 'Варна' } as Record<string, string>)[id ?? ''] ?? '?'
  const restock = { kind: 'restock' as const, movementIds: ['r'], current: 10, storeId: VARNA, toStoreId: null }
  const transfer = { kind: 'transfer' as const, movementIds: ['o', 'i'], current: 5, storeId: OFFICE, toStoreId: VARNA }

  it('says what leaves and what is there now', () => {
    expect(fixPreview(restock, 1, { [VARNA]: 12 }, name)).toEqual({ change: -9, text: 'Ще се извадят 9 бр. от Варна. Сега там има 12 бр.', blocked: false })
  })

  it('stops when the units are gone', () => {
    const p = fixPreview(restock, 0, { [VARNA]: 3 }, name)
    expect(p.blocked).toBe(true)
    expect(p.text).toContain('Във Варна има 3 бр., а поправката трябва да вземе 10.')
  })

  it('adds without asking what is there', () => {
    expect(fixPreview(restock, 12, {}, name)).toEqual({ change: 2, text: 'Ще се добавят 2 бр. във Варна.', blocked: false })
  })

  it('moves a transfer back or further', () => {
    expect(fixPreview(transfer, 2, { [VARNA]: 5 }, name).text).toBe('Ще се върнат 3 бр. от Варна в Офис. Сега там има 5 бр.')
    expect(fixPreview(transfer, 7, { [OFFICE]: 9 }, name).text).toBe('Ще се преместят още 2 бр. от Офис във Варна. Сега там има 9 бр.')
  })

  it('refuses no change and negative units', () => {
    expect(fixPreview(restock, 10, {}, name).blocked).toBe(true)
    expect(fixPreview(restock, -1, {}, name).blocked).toBe(true)
    expect(fixPreview({ ...restock, kind: 'correction', current: -2 }, 0, {}, name)).toEqual({ change: 2, text: 'Ще се добавят 2 бр. във Варна.', blocked: false })
  })
})
