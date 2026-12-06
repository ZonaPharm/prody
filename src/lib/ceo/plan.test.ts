import { describe, expect, it } from 'vitest'
import { buildPlan, isMonth, monthsIn, parseTarget } from './plan'

describe('plan per store', () => {
  it('splits a period into months by days', () => {
    expect(monthsIn({ from: '2026-11-25', to: '2026-12-03' })).toEqual([
      { month: '2026-11-01', days: 6, daysInMonth: 30 },
      { month: '2026-12-01', days: 3, daysInMonth: 31 },
    ])
  })

  it('takes the part of each month in the period and compares', () => {
    const p = buildPlan(
      [{ store_id: 'a', month: '2026-11-01', revenue: 3000 }, { store_id: 'a', month: '2026-12-01', revenue: 3100 }],
      { from: '2026-11-25', to: '2026-12-03' }, { a: 1200, b: 50 }, ['a', 'b'], '2026-12-05')
    expect(p.stores.a).toMatchObject({ plan: 900, actual: 1200, done: 133.3, forecast: null })
    expect(p.stores.b.plan).toBeNull()
    expect(p.total).toMatchObject({ plan: 900, actual: 1200 })
  })

  it('forecasts the month at the pace so far when the period ends today', () => {
    const p = buildPlan([{ store_id: 'a', month: '2026-12-01', revenue: 31000 }],
      { from: '2026-12-01', to: '2026-12-10' }, { a: 8000 }, ['a'], '2026-12-10', { a: 8000 })
    expect(p.stores.a).toMatchObject({ plan: 10000, done: 80, forecast: 24800, monthPlan: 31000, forecastPct: 80 })
    expect(p.total).toMatchObject({ forecast: 24800, forecastPct: 80 })
  })

  it('reads the form', () => {
    expect(parseTarget('12 000')).toBe(12000)
    expect(parseTarget('1500,5')).toBe(1500.5)
    expect(parseTarget('')).toBeNull()
    expect(parseTarget('-1')).toBeUndefined()
    expect(isMonth('2026-12-01')).toBe(true)
    expect(isMonth('2026-12-02')).toBe(false)
  })
})
