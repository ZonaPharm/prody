import { describe, expect, it } from 'vitest'
import { buildProductHistory, filterHistory, type MovementRow, type SaleRow } from './history'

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
