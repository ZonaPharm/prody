import { describe, expect, it } from 'vitest'
import { splitTable } from './split-table'

const stores = [
  { id: 'b', name: 'Ботев', is_warehouse: false },
  { id: 'o', name: 'Офис', is_warehouse: true },
  { id: 'p', name: 'Пловдив', is_warehouse: false },
  { id: 't', name: 'Телекомплект', is_warehouse: false },
]

describe('splitTable', () => {
  it('is null when nothing is split', () => {
    expect(splitTable([{ quantity: 10, plan: {} }], stores)).toBeNull()
  })

  it('has a column per store that gets anything, then Офис for the rest, with totals', () => {
    const t = splitTable([
      { quantity: 20, plan: { b: 5, p: 10 } },
      { quantity: 10, plan: {} },
      { quantity: 6, plan: { b: 6 } },
    ], stores)!
    expect(t.columns).toEqual([
      { name: 'Ботев', warehouse: false, units: 11, lines: 2 },
      { name: 'Пловдив', warehouse: false, units: 10, lines: 1 },
      { name: 'Офис', warehouse: true, units: 15, lines: 2 },
    ])
    expect(t.rows).toEqual([[5, 10, 5], [0, 0, 10], [6, 0, 0]])
  })

  it('leaves Офис out when every unit goes to a store', () => {
    const t = splitTable([{ quantity: 10, plan: { p: 4, b: 6 } }], stores)!
    expect(t.columns.map(c => c.name)).toEqual(['Ботев', 'Пловдив'])
    expect(t.columns.every(c => !c.warehouse)).toBe(true)
  })

  it('column totals add up to the order', () => {
    const lines: { quantity: number; plan: Record<string, number> }[] = [{ quantity: 96, plan: { b: 24, p: 24 } }, { quantity: 5, plan: { t: 5 } }]
    const t = splitTable(lines, stores)!
    expect(t.columns.reduce((n, c) => n + c.units, 0)).toBe(101)
  })
})
