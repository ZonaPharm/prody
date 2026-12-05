import { describe, expect, it } from 'vitest'
import { deviceSchema, fiscalSaleSchema, itemsTotal, soldAtProblem } from './schemas'

const G = '11111111-1111-4111-8111-111111111111'
const UNP = 'DT279013-0001-0000042'
const sale = (over: Record<string, unknown> = {}, fiscal: Record<string, unknown> = {}) => ({
  sale_group_id: G, store_id: G, payment_method: 'cash', sold_at: new Date().toISOString(),
  items: [{ product_id: G, quantity: 2, unit_price: 3.5 }],
  fiscal: { receipt_id: G, device_id: G, unp: UNP, request: { uniqueSaleNumber: UNP, payments: [{ amount: 7 }] },
    receipt_number: '17', receipt_datetime: null, fiscal_memory_serial: null, confirmed_by_hand: false, printed_at: new Date().toISOString(), ...fiscal },
  ...over,
})

describe('fiscalSaleSchema', () => {
  it('a printed sale passes', () => {
    expect(fiscalSaleSchema.safeParse(sale()).success).toBe(true)
  })
  it('needs the receipt number, or the seller saying it came out', () => {
    expect(fiscalSaleSchema.safeParse(sale({}, { receipt_number: null })).success).toBe(false)
    expect(fiscalSaleSchema.safeParse(sale({}, { receipt_number: null, confirmed_by_hand: true })).success).toBe(true)
  })
  it('the request must carry the УНП', () => {
    expect(fiscalSaleSchema.safeParse(sale({}, { request: { uniqueSaleNumber: 'DT279013-0001-0000043' } })).success).toBe(false)
  })
  it('only cash or card, whole pieces', () => {
    expect(fiscalSaleSchema.safeParse(sale({ payment_method: 'check' })).success).toBe(false)
    expect(fiscalSaleSchema.safeParse(sale({ items: [{ product_id: G, quantity: 1.5, unit_price: 1 }] })).success).toBe(false)
  })
})

describe('soldAtProblem', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  it('a sale from the queue a day later is fine', () => {
    expect(soldAtProblem('2026-12-04T09:00:00Z', now)).toBeNull()
  })
  it('a clock far in the future is refused', () => {
    expect(soldAtProblem('2026-12-05T11:00:00Z', now)).toMatch(/бъдещето/)
  })
  it('older than 30 days is refused', () => {
    expect(soldAtProblem('2026-10-01T10:00:00Z', now)).toMatch(/30 дни/)
  })
})

describe('itemsTotal', () => {
  it('in cents', () => {
    expect(itemsTotal([{ quantity: 3, unit_price: 0.1 }, { quantity: 1, unit_price: 0.2 }])).toBe(0.5)
  })
})

describe('deviceSchema', () => {
  it('serial in capitals, default ErpNet.FP address', () => {
    const r = deviceSchema.parse({ store_id: G, printer_id: 'dt279013', serial_number: 'dt279013' })
    expect(r.serial_number).toBe('DT279013')
    expect(r.bridge_url).toBe('http://localhost:8001')
  })
  it('refuses a wrong serial or address', () => {
    expect(deviceSchema.safeParse({ store_id: G, printer_id: 'x', serial_number: '279013' }).success).toBe(false)
    expect(deviceSchema.safeParse({ store_id: G, printer_id: 'x', serial_number: 'DT279013', bridge_url: 'localhost' }).success).toBe(false)
  })
})
