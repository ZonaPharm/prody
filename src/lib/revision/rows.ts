import { matchesCode } from '@/lib/barcodes'

/**
 * Ревизия (stock count of one store): the rows of the counting screen and what
 * the screen shows about them. Pure, so it is tested without a browser or a
 * database. The database side is migration 20261217_stock_revision.
 *
 * Words used here:
 * - stock: the store's quantity in the system now (its batches).
 * - onWay: units sent to the store and not yet received. They are in the stock
 *   (sellable once sent) but not yet on the shelf.
 * - expected: what should be on the shelf = stock - onWay.
 * - line: what the admin counted, with what was expected at that moment
 *   (expectedAtCount). The difference is counted - expectedAtCount, so a sale
 *   made after counting a product is not a shortage.
 */

export type RevisionLine = {
  counted: number
  expectedAtCount: number
  countedAt: string
  countedBy: string | null
}

export type RevisionRow = {
  id: string
  name: string
  barcode: string | null
  internalBarcode: string | null
  category: string | null
  price: number | null
  stock: number
  onWay: number
  /** Ever had a batch in this store (kept for the record; the list goes by stock). */
  inStore: boolean
  /** Inactive in the catalogue but still holding units here: shown in red, to be cleared. */
  inactive?: boolean
  line: RevisionLine | null
}

export type RevisionFilter = 'todo' | 'diff' | 'counted' | 'all'

export function expectedOf(row: Pick<RevisionRow, 'stock' | 'onWay'>): number {
  return Math.max(0, row.stock - row.onWay)
}

/** Counted minus expected at count time; null until counted. */
export function diffOf(row: Pick<RevisionRow, 'line'>): number | null {
  return row.line ? row.line.counted - row.line.expectedAtCount : null
}

/**
 * The products a revision of the store goes through: the ones the system says
 * are on its shelf now (stock not on the way), plus any other product already
 * counted there. Not the whole catalogue, and not products the store once had
 * and sold out (Владимир, 07.12). A product found on the shelf that is not in
 * the list is reached by search and counted from there (a surplus).
 */
export function inScope(row: RevisionRow): boolean {
  return expectedOf(row) > 0 || row.line != null
}

function norm(s: string): string {
  return s.toLocaleLowerCase('bg').replace(/\s+/g, ' ').trim()
}

/** Name contains every word typed, or a barcode equals / starts with what was typed. */
export function matchesQuery(row: RevisionRow, query: string): boolean {
  const q = norm(query)
  if (!q) return true
  if (/^\d{4,}$/.test(q)) {
    return [row.barcode, row.internalBarcode].some(b => !!b && b.startsWith(q))
  }
  const name = norm(row.name)
  return q.split(' ').every(w => name.includes(w))
}

/** A scanned or typed barcode that names exactly one product (UPC with or without the leading 0). */
export function exactBarcode(rows: RevisionRow[], query: string): RevisionRow | null {
  const q = query.trim()
  if (!/^\d{4,}$/.test(q)) return null
  const hits = rows.filter(r => matchesCode({ barcode: r.barcode, internal_barcode: r.internalBarcode }, q))
  return hits.length === 1 ? hits[0] : null
}

/**
 * What one scan does to the count: one more piece of that product. `pending` is
 * the count already asked for and not yet saved, so quick scans add up.
 */
export function scannedCount(row: RevisionRow, pending?: number): number {
  return (pending ?? row.line?.counted ?? 0) + 1
}

export function filterRows(
  rows: RevisionRow[],
  opts: { query?: string; filter?: RevisionFilter; category?: string | null },
): RevisionRow[] {
  const { query = '', filter = 'all', category = null } = opts
  return rows.filter(r => {
    // A search reaches every product: something on the shelf may not be in the
    // store's list yet.
    if (!query.trim() && !inScope(r)) return false
    if (category && (r.category || '') !== category) return false
    if (!matchesQuery(r, query)) return false
    const d = diffOf(r)
    if (filter === 'todo') return r.line == null
    if (filter === 'diff') return d != null && d !== 0
    if (filter === 'counted') return r.line != null
    return true
  })
}

/** Category order on the screen, then name: shelf by shelf. */
export function sortRows(rows: RevisionRow[]): RevisionRow[] {
  return [...rows].sort((a, b) =>
    (a.category || 'яяя').localeCompare(b.category || 'яяя', 'bg') || a.name.localeCompare(b.name, 'bg'))
}

export type RevisionSummary = {
  /** Products the revision goes through. */
  total: number
  counted: number
  /** Not counted yet, with stock expected on the shelf. They stay as they are. */
  notCountedWithStock: number
  withDiff: number
  plus: number
  minus: number
  /** Shortage and surplus at the shop price, in euro. */
  minusValue: number
  plusValue: number
}

export function summarize(rows: RevisionRow[]): RevisionSummary {
  const s: RevisionSummary = {
    total: 0, counted: 0, notCountedWithStock: 0, withDiff: 0, plus: 0, minus: 0, minusValue: 0, plusValue: 0,
  }
  for (const r of rows) {
    if (!inScope(r)) continue
    s.total++
    const d = diffOf(r)
    if (d == null) {
      if (expectedOf(r) > 0) s.notCountedWithStock++
      continue
    }
    s.counted++
    if (d === 0) continue
    s.withDiff++
    const value = Math.abs(d) * (r.price ?? 0)
    if (d > 0) { s.plus += d; s.plusValue += value } else { s.minus -= d; s.minusValue += value }
  }
  s.minusValue = Math.round(s.minusValue * 100) / 100
  s.plusValue = Math.round(s.plusValue * 100) / 100
  return s
}

/** The rows to confirm, biggest difference first. */
export function differences(rows: RevisionRow[]): RevisionRow[] {
  return rows
    .filter(r => { const d = diffOf(r); return d != null && d !== 0 })
    .sort((a, b) => Math.abs(diffOf(b)!) - Math.abs(diffOf(a)!) || a.name.localeCompare(b.name, 'bg'))
}

/** What the admin typed: a whole count 0…100000, or null for "not counted". */
export function parseCount(text: string): number | null | 'invalid' {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d{1,6}$/.test(t)) return 'invalid'
  const n = Number(t)
  return n > 100000 ? 'invalid' : n
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}
