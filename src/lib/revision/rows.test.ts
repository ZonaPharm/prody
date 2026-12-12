import { describe, expect, it } from 'vitest'
import {
  inScope,
  diffOf, differences, exactBarcode, expectedOf, filterRows, matchesQuery, parseCount, scannedCount, sortRows, summarize,
  type RevisionRow,
} from './rows'

function row(over: Partial<RevisionRow> = {}): RevisionRow {
  return {
    id: 'p1', name: 'Маска за лице', barcode: '3800000000011', internalBarcode: '2000000000017',
    category: 'Арома', price: 10, stock: 5, onWay: 0, inStore: true, line: null, ...over,
  }
}
const counted = (n: number, expectedAtCount: number) =>
  ({ counted: n, expectedAtCount, countedAt: '2026-12-06T10:00:00Z', countedBy: 'Деси' })

describe('revision rows', () => {
  it('expects the stock minus what is on the way, never below 0', () => {
    expect(expectedOf(row({ stock: 10, onWay: 4 }))).toBe(6)
    expect(expectedOf(row({ stock: 2, onWay: 4 }))).toBe(0)
  })

  it('takes the difference against what was expected when counted, not now', () => {
    // counted 7 when 10 were expected; two sold since (stock 8): still 3 missing
    expect(diffOf(row({ stock: 8, line: counted(7, 10) }))).toBe(-3)
    expect(diffOf(row())).toBeNull()
  })

  it('finds by any word of the name, or by the start of a barcode', () => {
    expect(matchesQuery(row(), 'лице маска')).toBe(true)
    expect(matchesQuery(row(), 'МАСКА')).toBe(true)
    expect(matchesQuery(row(), 'крем')).toBe(false)
    expect(matchesQuery(row(), '380000')).toBe(true)
    expect(matchesQuery(row(), '2000000000017')).toBe(true)
    expect(matchesQuery(row(), '4000')).toBe(false)
  })

  it('jumps to a product only for one exact barcode', () => {
    const rows = [row(), row({ id: 'p2', barcode: '3800000000028', internalBarcode: null })]
    expect(exactBarcode(rows, '3800000000028')?.id).toBe('p2')
    expect(exactBarcode(rows, '38000')).toBeNull()
    expect(exactBarcode(rows, 'маска')).toBeNull()
  })

  it('lists the store products by default and every product once searched', () => {
    const rows = [row(), row({ id: 'p2', name: 'Маска друга', inStore: false, stock: 0 })]
    expect(filterRows(rows, {}).map(r => r.id)).toEqual(['p1'])
    expect(filterRows(rows, { query: 'маска' }).map(r => r.id)).toEqual(['p1', 'p2'])
  })

  // Владимир, 07.12: only what the store has, not the company's whole catalogue.
  it('lists only products with stock on the shelf, not ones the store once had', () => {
    const rows = [
      row({ id: 'has' }),                                         // 5 in the store
      row({ id: 'sold-out', stock: 0 }),                          // had batches, now 0
      row({ id: 'never', inStore: false, stock: 0 }),             // never in the store
      row({ id: 'all-on-way', stock: 3, onWay: 3 }),              // all of it still on the way
      row({ id: 'found', inStore: false, stock: 0, line: counted(2, 0) }), // surplus found by search
    ]
    expect(rows.filter(inScope).map(r => r.id)).toEqual(['has', 'found'])
    expect(filterRows(rows, {}).map(r => r.id)).toEqual(['has', 'found'])
  })

  it('filters: not counted, with a difference, by category', () => {
    const rows = [
      row({ id: 'a' }),
      row({ id: 'b', line: counted(5, 5) }),
      row({ id: 'c', line: counted(3, 5), category: 'Панацея' }),
    ]
    expect(filterRows(rows, { filter: 'todo' }).map(r => r.id)).toEqual(['a'])
    expect(filterRows(rows, { filter: 'diff' }).map(r => r.id)).toEqual(['c'])
    expect(filterRows(rows, { filter: 'counted' }).map(r => r.id)).toEqual(['b', 'c'])
    expect(filterRows(rows, { category: 'Панацея' }).map(r => r.id)).toEqual(['c'])
  })

  it('sorts shelf by shelf: category, then name; no category last', () => {
    const rows = [row({ id: 'x', category: null, name: 'А' }), row({ id: 'b', name: 'Б' }), row({ id: 'a', name: 'А' })]
    expect(sortRows(rows).map(r => r.id)).toEqual(['a', 'b', 'x'])
  })

  it('sums the revision: counted, left out, shortage and surplus in units and euro', () => {
    const s = summarize([
      row({ id: 'a' }),                                           // not counted, 5 expected
      row({ id: 'c', line: counted(5, 5) }),
      row({ id: 'd', line: counted(2, 5), price: 4.5 }),          // -3
      row({ id: 'e', line: counted(6, 5) }),                      // +1
      row({ id: 'f', inStore: false, stock: 0 }),                 // not the store's
    ])
    expect(s).toEqual({
      total: 4, counted: 3, notCountedWithStock: 1, withDiff: 2, plus: 1, minus: 3, minusValue: 13.5, plusValue: 10,
    })
  })

  it('lists the differences biggest first', () => {
    const rows = [row({ id: 'a', line: counted(4, 5) }), row({ id: 'b', line: counted(9, 5) }), row({ id: 'c', line: counted(5, 5) })]
    expect(differences(rows).map(r => r.id)).toEqual(['b', 'a'])
  })

  it('accepts only whole counts', () => {
    expect(parseCount('')).toBeNull()
    expect(parseCount(' 12 ')).toBe(12)
    expect(parseCount('0')).toBe(0)
    expect(parseCount('-1')).toBe('invalid')
    expect(parseCount('1.5')).toBe('invalid')
    expect(parseCount('200000')).toBe('invalid')
  })
})

describe('scanning in a revision', () => {
  it('finds a UPC either way', () => {
    const rows = [row({ barcode: '0012345678905' })]
    expect(exactBarcode(rows, '012345678905')?.id).toBe('p1')
  })
  it('adds one piece per scan, on top of what is waiting to be saved', () => {
    expect(scannedCount(row())).toBe(1)
    expect(scannedCount(row({ line: { counted: 4, expectedAtCount: 5, countedAt: '', countedBy: null } }))).toBe(5)
    expect(scannedCount(row({ line: { counted: 4, expectedAtCount: 5, countedAt: '', countedBy: null } }), 6)).toBe(7)
  })
})
