import { describe, expect, it } from 'vitest'
import { buildTurnover, periodsFor, rangeStart, salesHref, sumSalesByDay, weekStart, type DayRow } from './turnover'

// Wednesday 2 December 2026.
const TODAY = '2026-12-02'
const A = 'store-a'
const B = 'store-b'

describe('periods', () => {
  it('weeks run Monday to Sunday', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-30')
    expect(weekStart('2026-11-30')).toBe('2026-11-30')
    expect(weekStart('2026-12-06')).toBe('2026-11-30')
    expect(weekStart('2026-12-07')).toBe('2026-12-07')
  })

  it('12 weeks, the last one is this week so far', () => {
    const p = periodsFor('week', TODAY)
    expect(p).toHaveLength(12)
    expect(p[11]).toMatchObject({ key: '2026-11-30', from: '2026-11-30', to: TODAY, partial: true, label: '30.11 – 6.12' })
    expect(p[10]).toMatchObject({ from: '2026-11-23', to: '2026-11-29', partial: false })
    expect(p[0].from).toBe('2026-09-14')
  })

  it('12 months across the new year', () => {
    const p = periodsFor('month', TODAY)
    expect(p).toHaveLength(12)
    expect(p[0]).toMatchObject({ from: '2026-01-01', to: '2026-01-31', label: 'януари 2026', short: 'яну 26' })
    expect(p[1]).toMatchObject({ from: '2026-02-01', to: '2026-02-28', short: 'фев' })
    expect(p[11]).toMatchObject({ from: '2026-12-01', to: TODAY, partial: true, label: 'декември 2026', short: 'дек' })
    expect(periodsFor('month', '2027-02-10')[0]).toMatchObject({ from: '2026-03-01' })
    expect(periodsFor('month', '2027-02-10')[10]).toMatchObject({ from: '2027-01-01', short: 'яну 27' })
  })

  it('14 days with the weekday', () => {
    const p = periodsFor('day', TODAY)
    expect(p).toHaveLength(14)
    expect(p[13]).toMatchObject({ key: TODAY, short: 'ср 2.12', partial: true })
    expect(p[0].from).toBe('2026-11-19')
    expect(rangeStart('day', TODAY)).toBe('2026-11-19')
  })
})

describe('buildTurnover', () => {
  const rows: DayRow[] = [
    // week of 16.11: 100 in A
    { sale_date: '2026-11-18', store_id: A, revenue: 100 },
    // week of 23.11: 150 in A, 50 in B
    { sale_date: '2026-11-23', store_id: A, revenue: '120.50' },
    { sale_date: '2026-11-29', store_id: A, revenue: 29.5 },
    { sale_date: '2026-11-25', store_id: B, revenue: 50 },
    // this week so far (Mon, Tue, Wed)
    { sale_date: '2026-11-30', store_id: A, revenue: 40 },
    { sale_date: '2026-12-02', store_id: A, revenue: 10 },
    // a store that is not in the list still counts in the total
    { sale_date: '2026-12-01', store_id: 'old-store', revenue: 5 },
    // out of range: ignored
    { sale_date: '2026-01-01', store_id: A, revenue: 999 },
    { sale_date: '2026-12-03', store_id: A, revenue: 999 },
  ]

  it('sums weeks per store and in total', () => {
    const v = buildTurnover(rows, 'week', TODAY, [A, B])
    expect(v.total.values.slice(-3)).toEqual([100, 200, 55])
    expect(v.byStore[A].values.slice(-3)).toEqual([100, 150, 50])
    expect(v.byStore[B].values.slice(-3)).toEqual([0, 50, 0])
    expect(v.total.values).toHaveLength(12)
  })

  it('compares the last two complete weeks', () => {
    const v = buildTurnover(rows, 'week', TODAY, [A, B])
    expect(v.byStore[A].lastChange).toMatchObject({ current: 150, previous: 100, pct: 50, currentLabel: '23.11 – 29.11' })
    // B had nothing the week before: no percent.
    expect(v.byStore[B].lastChange.pct).toBeNull()
  })

  it('compares this week so far with last week up to the same weekday', () => {
    const v = buildTurnover(rows, 'week', TODAY, [A, B])
    // Mon–Wed last week in A: only 23.11 (120.50); 29.11 is Sunday.
    expect(v.byStore[A].soFar).toMatchObject({ current: 50, previous: 120.5, previousLabel: 'миналата седмица до 25.11' })
    expect(v.total.soFar.previous).toBe(170.5)
  })

  it('days: yesterday against the same weekday a week before', () => {
    const v = buildTurnover([
      { sale_date: '2026-12-01', store_id: A, revenue: 80 },
      { sale_date: '2026-11-24', store_id: A, revenue: 100 },
      { sale_date: '2026-11-30', store_id: A, revenue: 1 },
    ], 'day', TODAY, [A])
    expect(v.byStore[A].lastChange).toMatchObject({ current: 80, previous: 100, pct: -20 })
  })

  it('months: this month so far against last month up to the same date', () => {
    const v = buildTurnover([
      { sale_date: '2026-11-01', store_id: A, revenue: 30 },
      { sale_date: '2026-11-02', store_id: A, revenue: 20 },
      { sale_date: '2026-11-03', store_id: A, revenue: 500 },
      { sale_date: '2026-12-01', store_id: A, revenue: 60 },
    ], 'month', TODAY, [A])
    expect(v.byStore[A].soFar).toMatchObject({ current: 60, previous: 50, pct: 20 })
    // 31 March: February has no 31st, so the whole of February.
    const m = buildTurnover([{ sale_date: '2026-02-28', store_id: A, revenue: 7 }], 'month', '2026-03-31', [A])
    expect(m.byStore[A].soFar.previous).toBe(7)
  })

  it('profit, margin and cost coverage only when asked', () => {
    const plain = buildTurnover(rows, 'week', TODAY, [A])
    expect(plain.total.profit).toBeUndefined()
    const v = buildTurnover([
      { sale_date: '2026-11-24', store_id: A, revenue: 200, revenue_with_cost: 150, cost: 90 },
      { sale_date: '2026-11-17', store_id: A, revenue: 50, revenue_with_cost: 0, cost: 0 },
    ], 'week', TODAY, [A], true)
    const s = v.byStore[A]
    expect(s.profit!.slice(-3)).toEqual([null, 60, null])
    expect(s.marginPct!.slice(-3)).toEqual([null, 40, null])
    expect(s.costCoverage!.slice(-3)).toEqual([0, 75, null])
  })
})

describe('per seller', () => {
  it('only when asked, a series for each seller who sold', () => {
    const rows: DayRow[] = [
      { sale_date: '2026-11-24', store_id: A, sold_by: 'u1', revenue: 100 },
      { sale_date: '2026-11-25', store_id: B, sold_by: 'u1', revenue: 20 },
      { sale_date: '2026-11-25', store_id: B, sold_by: 'u2', revenue: 30 },
      { sale_date: '2026-11-25', store_id: B, sold_by: null, revenue: 5 },
    ]
    expect(buildTurnover(rows, 'week', TODAY, [A, B]).bySeller).toBeUndefined()
    const v = buildTurnover(rows, 'week', TODAY, [A, B], false, true)
    expect(Object.keys(v.bySeller!).sort()).toEqual(['u1', 'u2'])
    expect(v.bySeller!.u1.lastChange.current).toBe(120)
    expect(v.bySeller!.u2.lastChange.current).toBe(30)
    expect(v.total.lastChange.current).toBe(155)
  })
})

describe('helpers', () => {
  it('sums sales lines by day and store', () => {
    expect(sumSalesByDay([
      { sale_date: '2026-12-01', store_id: A, quantity: 2, sale_price: '3.50' },
      { sale_date: '2026-12-01', store_id: A, quantity: 1, sale_price: 1 },
      { sale_date: '2026-12-01', store_id: B, quantity: 1, sale_price: 4 },
    ])).toEqual([
      { sale_date: '2026-12-01', store_id: A, revenue: 8 },
      { sale_date: '2026-12-01', store_id: B, revenue: 4 },
    ])
  })

  it('links to Продажби for the period and store', () => {
    expect(salesHref({ from: '2026-11-23', to: '2026-11-29' }, A)).toBe('/sales?store=store-a&from=2026-11-23&to=2026-11-29')
    expect(salesHref({ from: '2026-11-23', to: '2026-11-29' })).toBe('/sales?from=2026-11-23&to=2026-11-29')
  })
})
