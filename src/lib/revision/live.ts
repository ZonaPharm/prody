import type { RevisionLine, RevisionRow } from '@/lib/revision/rows'

/**
 * Two admins counting one store at the same time (Владимир, 14.12): each screen
 * picks up the other's counts every few seconds, every counted row says who
 * counted it, and a count typed over someone else's newer count is not saved
 * until it is entered again. Pure, so it is tested without a browser.
 */

/** One counted line as the server sends it to the screen. */
export type LiveLine = RevisionLine & { productId: string }

/**
 * The rows with the lines from the server. Rows in `skip` (saved here after
 * the poll started, or still saving) keep what this screen has, so an older
 * answer never takes back a count just typed. A row the server has no line
 * for is uncounted (someone cleared it). Returns the same array when nothing
 * changed, so the screen does not redraw.
 */
export function mergeLines(rows: RevisionRow[], lines: LiveLine[], skip: Set<string>): RevisionRow[] {
  const by = new Map(lines.map(l => [l.productId, l]))
  let changed = false
  const next = rows.map(r => {
    if (skip.has(r.id)) return r
    const l = by.get(r.id)
    const line: RevisionLine | null = l
      ? { counted: l.counted, expectedAtCount: l.expectedAtCount, countedAt: l.countedAt, countedBy: l.countedBy }
      : null
    if (sameLine(r.line, line)) return r
    changed = true
    return { ...r, line }
  })
  return changed ? next : rows
}

function sameLine(a: RevisionLine | null, b: RevisionLine | null): boolean {
  if (!a || !b) return a === b
  return a.counted === b.counted && a.expectedAtCount === b.expectedAtCount &&
    sameTime(a.countedAt, b.countedAt) && a.countedBy === b.countedBy
}

/** The same moment, however the timestamp is written. */
export function sameTime(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b
  return a === b || Date.parse(a) === Date.parse(b)
}

/** The line as it is in the database now, for the conflict check. */
export type StoredLine = { counted: number; countedAt: string; countedById: string }

/**
 * Whether a save would overwrite a count this person has not seen. `prev` is
 * when the line this screen shows was counted (null: it shows none). Not a
 * conflict when the stored line is this person's own, when it is the one the
 * screen shows, or when it already holds the same number.
 */
export function isConflict(
  stored: StoredLine | null, prev: string | null, userId: string, qty: number | null,
): boolean {
  if (!stored) return false
  if (stored.countedById === userId) return false
  if (qty !== null && stored.counted === qty) return false
  return !sameTime(stored.countedAt, prev)
}

/** Who counted how many products in this revision, most first: „Мира 40 · Наталия 12“. */
export function counters(rows: RevisionRow[]): { name: string; products: number }[] {
  const by = new Map<string, number>()
  for (const r of rows) {
    if (!r.line) continue
    const name = r.line.countedBy || '?'
    by.set(name, (by.get(name) || 0) + 1)
  }
  return [...by.entries()]
    .map(([name, products]) => ({ name, products }))
    .sort((a, b) => b.products - a.products || a.name.localeCompare(b.name, 'bg'))
}
