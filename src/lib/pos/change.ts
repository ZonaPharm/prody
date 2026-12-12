/**
 * Ресто on the till (Владимир, 11.12.2026): when the customer pays in cash, the
 * seller taps the note the customer gave (or types the sum) and Prody shows the
 * change in big letters, so nobody counts in their head. It must not slow a sale:
 * the tap on the note records the sale in cash, like „В брой“ does for the exact
 * sum, so it is never an extra step.
 *
 * Everything in whole cents, so 20 − 15.55 is 4.45 and not 4.449999.
 */

const cents = (euro: number) => Math.round(euro * 100)

/** Euro notes worth offering; 500 is not given in a pharmacy. */
const NOTES = [5, 10, 20, 50, 100, 200]

/**
 * The sums a customer is likely to give for this total, smallest first, at most
 * `max`: the next round 5 and 10 above it, then the notes above it.
 *   3.20 → 5, 10, 20 · 12.30 → 15, 20, 50 · 15.50 → 20, 50, 100 · 47 → 50, 100, 200
 * An exact round total (20.00) is not offered: that is „В брой“ itself.
 */
export function suggestedNotes(total: number, max = 3): number[] {
  const t = cents(total)
  if (!(t > 0)) return []
  const up = (step: number) => Math.ceil((t + 1) / (step * 100)) * step
  const all = new Set<number>([up(5), up(10), ...NOTES])
  return [...all].filter(n => n * 100 > t).sort((a, b) => a - b).slice(0, max)
}

/** The change in euro, rounded to the cent; null when the money given does not cover the total. */
export function changeDue(total: number, given: number): number | null {
  const t = cents(total)
  const g = cents(given)
  if (!Number.isFinite(t) || !Number.isFinite(g) || g < t) return null
  return (g - t) / 100
}

/** How much is still missing, in euro (0 when the money covers the total). */
export function shortBy(total: number, given: number): number {
  const d = cents(total) - cents(given)
  return d > 0 ? d / 100 : 0
}

/** „20“, „20,50“ and „20.5“ all read as euro; anything else (or 0) is not a sum. */
export function parseGiven(text: string): number | null {
  const t = text.trim().replace(/\s/g, '').replace(/€$/, '').replace(',', '.')
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/** „4,45 €“ — the comma the sellers read on the receipts. */
export function euroBg(n: number): string {
  return `${(cents(n) / 100).toFixed(2).replace('.', ',')} €`
}

/** What the till shows after a cash sale with a sum given. */
export type ChangeShown = { total: number; given: number; change: number }
