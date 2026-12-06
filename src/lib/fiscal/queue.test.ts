import { describe, expect, it } from 'vitest'
import { enqueue, isRetryable, markAttempt, readQueue, removeFromQueue, syncBody, writeQueue, type QueuedSale } from './queue'

function memory() {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}

const sale = (id: string): QueuedSale => ({
  sale_group_id: id, store_id: 's1', payment_method: 'cash', sold_at: '2026-12-05T10:00:00Z',
  items: [{ product_id: 'p1', quantity: 2, unit_price: 3.5, name: 'Чай' }], total: 7,
  fiscal: { receipt_id: 'r-' + id, device_id: 'd1', unp: 'DT279013-0001-0000001', request: {}, receipt_number: '1', receipt_datetime: null, fiscal_memory_serial: null, confirmed_by_hand: false, printed_at: '2026-12-05T10:00:00Z' },
  offline: false, attempts: 0,
})

describe('sale queue', () => {
  it('kept per seller and read back', () => {
    const st = memory()
    writeQueue(st, 'u1', enqueue([], sale('a')))
    expect(readQueue(st, 'u1').map(q => q.sale_group_id)).toEqual(['a'])
    expect(readQueue(st, 'u2')).toEqual([])
  })
  it('the same sale is queued once', () => {
    expect(enqueue(enqueue([], sale('a')), sale('a'))).toHaveLength(1)
  })
  it('broken storage reads as empty, not an error', () => {
    const st = memory()
    st.setItem('prody:sale-queue:u1', '{not json')
    expect(readQueue(st, 'u1')).toEqual([])
  })
  it('attempts and refusals are recorded; sent ones leave', () => {
    let q = enqueue(enqueue([], sale('a')), sale('b'))
    q = markAttempt(q, 'a', 'Продуктът не съществува')
    expect(q[0]).toMatchObject({ attempts: 1, offline: true, rejected: 'Продуктът не съществува' })
    expect(removeFromQueue(q, 'a').map(x => x.sale_group_id)).toEqual(['b'])
  })
  it('the body sent to the server has no product names', () => {
    expect(syncBody(sale('a')).items).toEqual([{ product_id: 'p1', quantity: 2, unit_price: 3.5 }])
  })
  it('what is tried again', () => {
    expect(isRetryable(null)).toBe(true)
    expect(isRetryable(503)).toBe(true)
    expect(isRetryable(401)).toBe(true)
    expect(isRetryable(400)).toBe(false)
    expect(isRetryable(403)).toBe(false)
  })
})
