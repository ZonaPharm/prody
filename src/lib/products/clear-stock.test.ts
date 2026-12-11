import { describe, expect, it } from 'vitest'
import { isHasStockError, parseClearStock, unitsByStore } from './clear-stock'

const base = { store_id: 's1', qty: 3, expected: 5, notes: 'Двойно заведен' }

describe('parseClearStock', () => {
  it('takes a write-off with a reason and an explanation', () => {
    const r = parseClearStock({ ...base, action: 'write_off', reason: 'duplicate' }, 'p1')
    expect(r).toEqual({ ok: true, value: { action: 'write_off', store_id: 's1', qty: 3, expected: 5, reason: 'duplicate', notes: 'Двойно заведен' } })
  })

  it('takes a move to another product', () => {
    const r = parseClearStock({ ...base, action: 'move', to_product_id: 'p2' }, 'p1')
    expect(r.ok && r.value.action === 'move' && r.value.to_product_id).toBe('p2')
  })

  it('refuses without an explanation, whatever the action', () => {
    expect(parseClearStock({ ...base, notes: '  ', action: 'write_off', reason: 'other' }, 'p1')).toEqual({ ok: false, error: 'Напишете какво е станало с бройките' })
    expect(parseClearStock({ ...base, notes: 'ок', action: 'move', to_product_id: 'p2' }, 'p1').ok).toBe(false)
  })

  it('refuses a write-off without a known reason', () => {
    expect(parseClearStock({ ...base, action: 'write_off' }, 'p1')).toEqual({ ok: false, error: 'Изберете причина' })
    expect(parseClearStock({ ...base, action: 'write_off', reason: 'inventory_count' }, 'p1').ok).toBe(false)
  })

  it('refuses a move to the same product or to none', () => {
    expect(parseClearStock({ ...base, action: 'move', to_product_id: 'p1' }, 'p1')).toEqual({ ok: false, error: 'Изберете друг продукт' })
    expect(parseClearStock({ ...base, action: 'move' }, 'p1').ok).toBe(false)
  })

  it('refuses more units than the store holds, zero, fractions', () => {
    expect(parseClearStock({ ...base, qty: 6, action: 'write_off', reason: 'other' }, 'p1')).toEqual({ ok: false, error: 'В обекта има само 5 бр.' })
    expect(parseClearStock({ ...base, qty: 0, action: 'write_off', reason: 'other' }, 'p1').ok).toBe(false)
    expect(parseClearStock({ ...base, qty: 1.5, action: 'write_off', reason: 'other' }, 'p1').ok).toBe(false)
  })

  it('refuses an unknown action', () => {
    expect(parseClearStock({ ...base, action: 'delete' }, 'p1').ok).toBe(false)
  })
})

describe('isHasStockError', () => {
  it('knows the database refusal by its hint or text', () => {
    expect(isHasStockError({ hint: 'product_has_stock', message: 'x' })).toBe(true)
    expect(isHasStockError({ message: 'Продуктът има наличност (Варна: 3 бр.).' })).toBe(true)
    expect(isHasStockError({ message: 'duplicate key' })).toBe(false)
    expect(isHasStockError(null)).toBe(false)
  })
})

describe('unitsByStore', () => {
  it('sums batches per store, drops empty ones, biggest first', () => {
    const names = new Map([['a', 'Ботев'], ['b', 'Варна'], ['c', 'Заимов']])
    expect(unitsByStore([
      { store_id: 'a', quantity_remaining: 2 },
      { store_id: 'b', quantity_remaining: 30 },
      { store_id: 'a', quantity_remaining: 1 },
      { store_id: 'c', quantity_remaining: 0 },
    ], names)).toEqual([
      { store_id: 'b', name: 'Варна', qty: 30 },
      { store_id: 'a', name: 'Ботев', qty: 3 },
    ])
  })
})
