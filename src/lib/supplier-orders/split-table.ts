import { splitForSupplier } from './format'

export type SplitColumn = {
  /** Store name, or the warehouse (Офис) for what is not split. */
  name: string
  warehouse: boolean
  /** Units for this column over all lines. */
  units: number
  /** On how many lines this column gets anything. */
  lines: number
}

export type SplitTable = {
  columns: SplitColumn[]
  /** Per line, units per column (same order as columns). */
  rows: number[][]
}

/**
 * The order as a table for our own screens: one column per store that gets
 * anything (in the stores' order), then the warehouse when anything is left
 * for it, each with its total. The same columns the supplier sees when the
 * split is sent, so the screen and the e-mail read alike. Null when nothing
 * is split: then everything stays in the warehouse.
 */
export function splitTable(
  lines: { quantity: number; plan: Record<string, number> }[],
  stores: { id: string; name: string; is_warehouse: boolean }[],
): SplitTable | null {
  const split = splitForSupplier(lines, stores)
  if (!split) return null
  const shopColumns = stores.filter(s => !s.is_warehouse && lines.some(l => (l.plan[s.id] ?? 0) > 0)).length
  return {
    rows: split.rows,
    columns: split.columns.map((name, c) => ({
      name,
      warehouse: c >= shopColumns,
      units: split.rows.reduce((n, r) => n + (r[c] ?? 0), 0),
      lines: split.rows.filter(r => (r[c] ?? 0) > 0).length,
    })),
  }
}
