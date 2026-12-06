import { describe, expect, it } from 'vitest'
import { buildTaskReport, formatHours, parseDeadline, type TimelineRow } from './tasks-report'

const NOW = new Date('2026-12-03T12:00:00Z').getTime()
const h = (n: number) => new Date(NOW - n * 3600000).toISOString()
const row = (p: Partial<TimelineRow>): TimelineRow => ({
  kind: 'pack', ref_id: Math.random().toString(), ref_number: 1, link_id: null, store_id: 's1',
  started_at: h(10), done_at: null, done_by: null, owner_id: null, done_day: null, started_day: '2026-12-03', ...p,
})
const RANGE = { from: '2026-12-01', to: '2026-12-03' }

describe('task report', () => {
  it('lists what is late now, most late first, only for kinds with a deadline', () => {
    const r = buildTaskReport([
      row({ kind: 'pack', started_at: h(30) }),
      row({ kind: 'pack', started_at: h(50) }),
      row({ kind: 'pack', started_at: h(5) }),
      row({ kind: 'label', started_at: h(500) }),
    ], { pack: 24 }, RANGE, NOW)
    expect(r.late.map(t => t.over)).toEqual([26, 6])
    expect(r.byKind.pack).toMatchObject({ open: 3, late: 2 })
    expect(r.byKind.label).toMatchObject({ open: 1, late: 0 })
  })

  it('counts what each person finished in the period, on time or late', () => {
    const r = buildTaskReport([
      row({ kind: 'pack', started_at: h(30), done_at: h(20), done_by: 'ana', done_day: '2026-12-03' }),
      row({ kind: 'pack', started_at: h(60), done_at: h(20), done_by: 'ana', done_day: '2026-12-03' }),
      row({ kind: 'label', started_at: h(60), done_at: h(20), done_by: 'ana', done_day: '2026-12-03' }),
      row({ kind: 'pack', started_at: h(300), done_at: h(290), done_by: 'ana', done_day: '2026-11-20' }),
    ], { pack: 24 }, RANGE, NOW)
    expect(r.people.ana).toMatchObject({ done: 3, onTime: 1, late: 1, noDeadline: 1, byKind: { pack: 2, label: 1 } })
    expect(r.byKind.pack).toMatchObject({ done: 2, doneLate: 1, median: 25 })
  })

  it('counts what was given to a person by name, and what of it is open or late', () => {
    const r = buildTaskReport([
      row({ kind: 'send', owner_id: 'ivo', started_at: h(40) }),
      row({ kind: 'send', owner_id: 'ivo', started_at: h(2) }),
      row({ kind: 'send', owner_id: 'ivo', started_at: h(10), done_at: h(8), done_by: 'ivo', done_day: '2026-12-03', started_day: '2026-12-03' }),
      row({ kind: 'send', owner_id: 'ivo', started_at: h(400), done_at: h(390), done_by: 'ivo', done_day: '2026-11-17', started_day: '2026-11-17' }),
    ], { send: 24 }, RANGE, NOW)
    expect(r.people.ivo).toMatchObject({ assigned: 3, assignedOpen: 2, assignedLate: 1, done: 1, onTime: 1 })
  })

  it('a task taken with „Поемам“ and finished late counts against whoever took it', () => {
    const r = buildTaskReport([
      // Наси took the labelling, Ана finished it, 40 h after it could start: late for Наси.
      row({ kind: 'label', owner_id: 'nasi', started_at: h(50), done_at: h(10), done_by: 'ana', done_day: '2026-12-03', started_day: '2026-12-01' }),
      // In time.
      row({ kind: 'label', owner_id: 'nasi', started_at: h(12), done_at: h(2), done_by: 'nasi', done_day: '2026-12-03', started_day: '2026-12-03' }),
      // Late, but finished before the period: not counted.
      row({ kind: 'label', owner_id: 'nasi', started_at: h(400), done_at: h(300), done_by: 'nasi', done_day: '2026-11-20', started_day: '2026-11-18' }),
    ], { label: 24 }, RANGE, NOW)
    expect(r.people.nasi).toMatchObject({ assigned: 2, assignedOpen: 0, assignedLate: 1, done: 1, onTime: 1 })
    expect(r.people.ana).toMatchObject({ done: 1, late: 1, assigned: 0 })
  })

  it('formats and reads hours', () => {
    expect(formatHours(3.4)).toBe('3 ч.')
    expect(formatHours(28)).toBe('1 д. 4 ч.')
    expect(formatHours(48)).toBe('2 д.')
    expect(parseDeadline('24')).toBe(24)
    expect(parseDeadline('1,5')).toBe(1.5)
    expect(parseDeadline('')).toBeNull()
    expect(parseDeadline('0')).toBeUndefined()
    expect(parseDeadline('abc')).toBeUndefined()
    expect(parseDeadline(5000)).toBeUndefined()
  })
})
