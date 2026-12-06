import { describe, expect, it } from 'vitest'
import { dayCount, matchPreset, presetRange, previousRange, rangeError, rangeLabel } from './period'

const TODAY = '2026-12-03' // Thursday

describe('CEO period', () => {
  it('presets', () => {
    expect(presetRange('week', TODAY)).toEqual({ from: '2026-11-30', to: TODAY })
    expect(presetRange('last_week', TODAY)).toEqual({ from: '2026-11-23', to: '2026-11-29' })
    expect(presetRange('month', TODAY)).toEqual({ from: '2026-12-01', to: TODAY })
    expect(presetRange('last_month', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(presetRange('d30', TODAY)).toEqual({ from: '2026-11-04', to: TODAY })
    expect(dayCount(presetRange('d90', TODAY))).toBe(90)
    expect(presetRange('year', TODAY)).toEqual({ from: '2026-01-01', to: TODAY })
    expect(matchPreset({ from: '2026-12-01', to: TODAY }, TODAY)).toBe('month')
    expect(matchPreset({ from: '2026-12-02', to: TODAY }, TODAY)).toBeNull()
  })

  it('compares a month with the same days of the month before', () => {
    expect(previousRange({ from: '2026-12-01', to: '2026-12-03' })).toEqual({ from: '2026-11-01', to: '2026-11-03' })
    expect(previousRange({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(previousRange({ from: '2026-03-01', to: '2026-03-31' })).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(previousRange({ from: '2026-03-01', to: '2026-03-30' })).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('compares a year with the year before, anything else with as many days before', () => {
    expect(previousRange({ from: '2026-01-01', to: TODAY })).toEqual({ from: '2025-01-01', to: '2025-12-03' })
    expect(previousRange({ from: '2026-11-30', to: TODAY })).toEqual({ from: '2026-11-26', to: '2026-11-29' })
    expect(previousRange({ from: '2026-11-23', to: '2026-11-29' })).toEqual({ from: '2026-11-16', to: '2026-11-22' })
  })

  it('refuses periods it cannot read', () => {
    expect(rangeError({ from: '2026-11-01', to: TODAY }, TODAY)).toBeNull()
    expect(rangeError({ from: '2026-12-05', to: '2026-12-01' }, TODAY)).toMatch(/след/)
    expect(rangeError({ from: '2027-01-01', to: '2027-01-02' }, TODAY)).toMatch(/бъдещето/)
    expect(rangeError({ from: '2024-01-01', to: TODAY }, TODAY)).toMatch(/400/)
    expect(rangeError({ from: '0002-01-01', to: TODAY }, TODAY)).toMatch(/Невалидна/)
  })

  it('labels', () => {
    expect(rangeLabel({ from: '2026-12-01', to: TODAY })).toBe('1.12 – 3.12.2026')
    expect(rangeLabel({ from: '2025-12-01', to: TODAY })).toBe('1.12.2025 – 3.12.2026')
    expect(rangeLabel({ from: TODAY, to: TODAY })).toBe('3.12.2026')
  })
})
