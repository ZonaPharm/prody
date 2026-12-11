import { describe, expect, it } from 'vitest'
import { zCanRun, zStepFrom } from './z-step'

// 11.12.2026 (Владимир): the Z report from Prody waits for a count of the drawer
// made after the last sale, so a shortage is known at once.

describe('the step before the Z report', () => {
  it('asks to count when nobody counted today', () => {
    const s = zStepFrom({ count_current: false, last: null })
    expect(s).toEqual({ phase: 'count', stale: false })
    expect(zCanRun(s)).toBe(false)
  })

  it('asks to count again when something was sold after the count', () => {
    const s = zStepFrom({ count_current: false, last: { created_at: '2026-12-11T17:00:00Z', difference_text: 'Точно' } })
    expect(s).toEqual({ phase: 'count', stale: true })
    expect(zCanRun(s)).toBe(false)
  })

  it('lets the Z report run after a current count and shows its result', () => {
    const s = zStepFrom({ count_current: true, last: { created_at: '2026-12-11T17:00:00Z', difference_text: 'Липсват 2,00 €' } })
    expect(s).toEqual({ phase: 'ready', at: '2026-12-11T17:00:00Z', text: 'Липсват 2,00 €' })
    expect(zCanRun(s)).toBe(true)
  })

  it('never blocks the Z report when Prody does not answer', () => {
    expect(zStepFrom(null)).toEqual({ phase: 'offline' })
    expect(zCanRun(zStepFrom(null))).toBe(true)
  })

  it('waits while checking; no store chosen keeps the old confirm', () => {
    expect(zCanRun({ phase: 'checking' })).toBe(false)
    expect(zCanRun(null)).toBe(true)
  })
})
