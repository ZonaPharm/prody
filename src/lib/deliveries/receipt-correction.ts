/**
 * "Поправи приемането" (Владимир, 2026-12-02): an admin fixes how many units of a
 * store's accepted shipment really arrived (correct_store_receipt). A seller in Бургас
 * typed the missing count where the checklist asked what came; the admin could not
 * fix it. Pure functions: the screen keeps the typed numbers, these say what changes.
 */

export type CorrectionLine = { id: string; name: string; qty: number; received_qty: number | null }

export type CorrectionChange = {
  line_id: string
  name: string
  sent: number
  from: number
  to: number
  /** to − from: > 0 units come back into the store, < 0 units leave it. */
  delta: number
}

/** What the acceptance recorded for a line (no number = all of it). */
export function recorded(line: CorrectionLine): number {
  return line.received_qty ?? line.qty
}

/**
 * The lines whose typed number differs from what was recorded, or the first
 * problem in Bulgarian. An empty field means "unchanged".
 */
export function correctionChanges(
  lines: CorrectionLine[],
  typed: Record<string, string>,
): { changes: CorrectionChange[]; error: string | null } {
  const changes: CorrectionChange[] = []
  for (const l of lines) {
    const raw = (typed[l.id] ?? '').trim()
    if (raw === '') continue
    const to = Number(raw)
    if (!Number.isInteger(to) || to < 0) return { changes: [], error: `„${l.name}“: въведете цяло число` }
    if (to > l.qty) return { changes: [], error: `„${l.name}“: изпратени са ${l.qty} бр., не може да са получени ${to}` }
    const from = recorded(l)
    if (to !== from) changes.push({ line_id: l.id, name: l.name, sent: l.qty, from, to, delta: to - from })
  }
  return { changes, error: null }
}

/** "Получени 1 → 9 (липсват 1): +8 бр. се връщат в наличността" — one change, for the confirmation. */
export function changeText(c: CorrectionChange, storeName: string): string {
  const missing = c.sent - c.to
  const now = missing > 0 ? `липсват ${missing}` : 'всички са дошли'
  const stock = c.delta > 0
    ? `${c.delta} бр. се връщат в наличността на ${storeName}`
    : `${-c.delta} бр. излизат от наличността на ${storeName}`
  return `Получени ${c.from} → ${c.to} от ${c.sent} (${now}). ${stock}.`
}

export function correctionError(changes: CorrectionChange[], note: string): string | null {
  if (changes.length === 0) return 'Няма промяна: напишете колко са дошли реално на поне един ред'
  if (note.trim().length < 3) return 'Напишете защо поправяте (например „продавачът написа липсващите вместо получените“)'
  return null
}
