import { describe, expect, it } from 'vitest'
import { buildCashReport } from './cash-report'
import type { CashCloseRow } from './cash-close-data'

const close = (p: Partial<CashCloseRow>): CashCloseRow => ({
  id: p.id ?? Math.random().toString(36), store_id: 'a', day: '2026-12-10', counted: 100, expected: 100, difference: 0,
  opening: 0, deposits: 0, withdrawals: 0, cash_sales: 100, refunds: 0, has_device: false, card_sales: 0,
  card_terminal: null, left_for_tomorrow: 0, note: null, created_by: 'u', created_at: '2026-12-10T18:00:00Z', ...p,
})

const stores = [{ id: 'a', name: 'Бургас' }, { id: 'b', name: 'Варна' }]

describe('buildCashReport', () => {
  it('the latest count of the day stands; earlier ones are kept', () => {
    const { rows, summary } = buildCashReport({
      closes: [
        close({ id: '1', difference: -5, created_at: '2026-12-10T18:00:00Z' }),
        close({ id: '2', difference: 0, created_at: '2026-12-10T18:05:00Z' }),
      ],
      soldDays: [{ store_id: 'a', day: '2026-12-10' }],
      stores, today: '2026-12-11',
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].close?.id).toBe('2')
    expect(rows[0].counts.map(c => c.id)).toEqual(['2', '1'])
    expect(summary).toEqual({ short: 0, over: 0, daysWithDifference: 0, missing: 0, closed: 1 })
  })

  it('a store that sold but did not close is missing; today is not', () => {
    const { rows, summary } = buildCashReport({
      closes: [],
      soldDays: [{ store_id: 'b', day: '2026-12-10' }, { store_id: 'b', day: '2026-12-11' }],
      stores, today: '2026-12-11',
    })
    expect(rows.map(r => [r.day, r.store, r.missing])).toEqual([['2026-12-10', 'Варна', true]])
    expect(summary.missing).toBe(1)
  })

  it('sums the differences and counts the card ones too', () => {
    const { rows, summary } = buildCashReport({
      closes: [
        close({ store_id: 'a', difference: -5.5 }),
        close({ store_id: 'b', difference: 2, day: '2026-12-09' }),
        close({ store_id: 'b', day: '2026-12-10', card_sales: 30, card_terminal: 31.1 }),
      ],
      soldDays: [], stores, today: '2026-12-11',
    })
    // A surplus in one store does not hide a shortage in another.
    expect(summary.short).toBe(5.5)
    expect(summary.over).toBe(2)
    expect(summary.daysWithDifference).toBe(3)
    expect(rows.find(r => r.store_id === 'b' && r.day === '2026-12-10')?.cardDiff).toBe(1.1)
    // Newest day first, stores by name.
    expect(rows.map(r => `${r.day} ${r.store}`)).toEqual(['2026-12-10 Бургас', '2026-12-10 Варна', '2026-12-09 Варна'])
  })
})
