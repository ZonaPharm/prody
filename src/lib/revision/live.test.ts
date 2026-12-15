import { describe, expect, it } from 'vitest'
import { counters, isConflict, mergeLines, sameTime, type LiveLine } from './live'
import type { RevisionRow } from './rows'

const row = (id: string, line: RevisionRow['line'] = null): RevisionRow => ({
  id, name: id, barcode: null, internalBarcode: null, category: null, price: 1,
  stock: 5, onWay: 0, inStore: true, line,
})
const line = (counted: number, by: string, at = '2026-12-14T09:00:00+00:00') =>
  ({ counted, expectedAtCount: 5, countedAt: at, countedBy: by })
const live = (productId: string, counted: number, by: string, at?: string): LiveLine =>
  ({ productId, ...line(counted, by, at) })

describe('mergeLines', () => {
  it('brings in what others counted and clears what they cleared', () => {
    const rows = [row('a'), row('b', line(3, 'Мира')), row('c')]
    const out = mergeLines(rows, [live('a', 4, 'Наталия')], new Set())
    expect(out[0].line).toMatchObject({ counted: 4, countedBy: 'Наталия' })
    expect(out[1].line).toBeNull()
    expect(out[2]).toBe(rows[2])
  })

  it('keeps rows saved here after the poll started', () => {
    const rows = [row('a', line(7, 'Мира', '2026-12-14T09:05:00+00:00'))]
    const out = mergeLines(rows, [live('a', 4, 'Мира')], new Set(['a']))
    expect(out).toBe(rows)
  })

  it('returns the same array when nothing changed, whatever the timestamp format', () => {
    const rows = [row('a', line(3, 'Мира', '2026-12-14T09:00:00.123+00:00'))]
    expect(mergeLines(rows, [live('a', 3, 'Мира', '2026-12-14T09:00:00.123Z')], new Set())).toBe(rows)
  })
})

describe('isConflict', () => {
  const stored = { counted: 5, countedAt: '2026-12-14T09:00:00+00:00', countedById: 'mira' }

  it('is no conflict when nothing is stored, or the stored count is mine', () => {
    expect(isConflict(null, null, 'nat', 3)).toBe(false)
    expect(isConflict(stored, null, 'mira', 3)).toBe(false)
  })

  it('is a conflict when someone else counted after what I saw', () => {
    expect(isConflict(stored, null, 'nat', 3)).toBe(true)
    expect(isConflict(stored, '2026-12-14T08:00:00+00:00', 'nat', 3)).toBe(true)
    expect(isConflict(stored, '2026-12-14T08:00:00+00:00', 'nat', null)).toBe(true)
  })

  it('is no conflict when I saw their count, or I enter the same number', () => {
    expect(isConflict(stored, '2026-12-14T09:00:00Z', 'nat', 3)).toBe(false)
    expect(isConflict(stored, null, 'nat', 5)).toBe(false)
  })
})

describe('counters', () => {
  it('counts products per person, most first', () => {
    const rows = [row('a', line(1, 'Наталия')), row('b', line(1, 'Мира')), row('c', line(2, 'Мира')), row('d')]
    expect(counters(rows)).toEqual([{ name: 'Мира', products: 2 }, { name: 'Наталия', products: 1 }])
  })
})

describe('sameTime', () => {
  it('treats two missing times as the same', () => {
    expect(sameTime(null, undefined)).toBe(true)
    expect(sameTime(null, '2026-12-14T09:00:00Z')).toBe(false)
  })
})
