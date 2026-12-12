import { matchesCode, normalizeCode, type ProductCodes } from './index'

/**
 * Counting a list by scanning: each scan is one piece of the row with that
 * product. Used by the checklists (Етикетиране, опаковане, приемане в магазина,
 * Получаване) where the system already knows how many should be there.
 *
 * A row is complete when the count reaches what is expected; the screen then
 * ticks it. A product that is not in the list, or one piece more than
 * expected, is the mistake the person must see at once.
 *
 * Pure: the screens keep the counts.
 */

export type CountRow = {
  id: string
  name: string
  expected: number
  codes: ProductCodes
  /** Ticked by hand without scanning: counts as all there. */
  ticked?: boolean
}

export type Counts = Record<string, number>

export type CountResult =
  | { kind: 'counted'; row: CountRow; count: number; complete: boolean }
  | { kind: 'over'; row: CountRow; count: number }
  | { kind: 'not_in_list'; code: string }

/** What the row holds now: its scans, or all of it when it was ticked by hand. */
export function countOf(row: CountRow, counts: Counts): number {
  const n = counts[row.id] ?? 0
  return row.ticked ? Math.max(n, row.expected) : n
}

/**
 * One scan. The same product can be on more than one row (two deliveries in one
 * shipment): the piece goes to the first row that still lacks some, and only
 * when all are full is it one too many (on the last of them).
 */
export function countScan(rows: CountRow[], counts: Counts, code: string): CountResult {
  const mine = rows.filter(r => matchesCode(r.codes, code))
  if (mine.length === 0) return { kind: 'not_in_list', code: normalizeCode(code) }
  const open = mine.find(r => countOf(r, counts) < r.expected)
  if (open) {
    const count = countOf(open, counts) + 1
    return { kind: 'counted', row: open, count, complete: count === open.expected }
  }
  const last = mine[mine.length - 1]
  return { kind: 'over', row: last, count: countOf(last, counts) + 1 }
}

/** Scanned pieces over the whole list, against what is expected. */
export function countProgress(rows: CountRow[], counts: Counts): { counted: number; expected: number } {
  let counted = 0
  let expected = 0
  for (const r of rows) {
    counted += Math.min(countOf(r, counts), r.expected)
    expected += r.expected
  }
  return { counted, expected }
}

/** The words under a row that has scans: "Сканирани 7 от 10", or how many too many. */
export function countText(count: number, expected: number): string {
  if (count > expected) return `Сканирани ${count} от ${expected} · ${count - expected} в повече`
  return `Сканирани ${count} от ${expected}`
}
