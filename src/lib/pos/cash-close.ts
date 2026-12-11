/**
 * Затваряне на касата (Владимир, 11.12.2026): at the end of the day the seller
 * counts the cash in the drawer and Prody compares it with what should be there.
 *
 * - Per STORE and day, not per seller: the drawer is one for everybody who sold there.
 * - Blind count: the seller types what they counted and only then sees the
 *   difference (they never see the expected sum first, and the till keeps showing
 *   only their own sales, his choice of 11.12). Every count is kept; the CEO sees
 *   the whole picture on „Каса по дни“.
 *
 * What should be in the drawer:
 *   opening (разменни сутринта)
 * + money put in (Внеси on the касов апарат)
 * − money taken out (Изнеси on the касов апарат, or typed by hand without one)
 * + cash sales of the day (also those returned later: the money did come in)
 * − cash given back that day: a printed сторно paid in cash (a card sale is also
 *   refunded in cash, Владимир 05.12), or a sale voided without a касов бон
 *
 * A store WITH a касов апарат starts the day with „Внеси“ (the Z report empties
 * the device's cash), so the opening is what was put in and there is no separate
 * opening. A store without one carries „Оставям за утре“ to the next morning.
 *
 * The card side: the card sales of the day that the terminal really charged, to
 * compare with the terminal's own day close typed by the seller (the button that
 * reads it from the terminal is not done yet). A card sale voided without a касов
 * бон is a wrong button, not a payment, so it is not counted.
 *
 * All sums in cents.
 */

export type CloseSaleRow = {
  id: string
  quantity: number
  sale_price: number | string
  payment_method: string | null
  sale_date: string
  voided?: boolean | null
  voided_at?: string | null
}

export type CloseReversal = {
  sale_id: string | null
  amount: number | string
  /** How the money went back, as printed on the сторно (refundReceiptMethod). */
  refund: 'cash' | 'card'
  printed_at: string
}

/**
 * How a сторно paid the money back: what the device printed (the request's
 * payment), not the original sale's payment, which fiscal_receipts keeps. A card
 * sale is refunded in cash unless an X register drives its own terminal.
 */
export function refundReceiptMethod(request: unknown): 'cash' | 'card' {
  const p = (request as { payments?: { paymentType?: unknown }[] } | null)?.payments?.[0]?.paymentType
  return p === 'card' ? 'card' : 'cash'
}

export type CloseInputs = {
  /** The Sofia day, YYYY-MM-DD. */
  day: string
  /** The store's sales sold that day (voided ones too) and the earlier ones voided that day. */
  rows: readonly CloseSaleRow[]
  /** The store's printed сторно receipts (any day: they also tell which rows were stornoed on the device). */
  reversals: readonly CloseReversal[]
  /** Euro; for a store without a касов апарат. */
  opening: number
  deposits: number
  withdrawals: number
  /** Sofia day of a timestamp. */
  dayOf: (at: string) => string
}

export type CloseFigures = {
  opening: number
  deposits: number
  withdrawals: number
  cashSales: number
  refunds: number
  expected: number
  /** Card sales the terminal charged that day. */
  card: number
}

const c = (euro: number | string) => Math.round(Number(euro) * 100)
const rowCents = (r: CloseSaleRow) => Math.round(Number(r.quantity) * Number(r.sale_price) * 100)

export function closeFigures(i: CloseInputs): CloseFigures {
  const stornoed = new Set(i.reversals.map(r => r.sale_id).filter((x): x is string => !!x))
  let cashSales = 0
  let refunds = 0
  let card = 0
  const seen = new Set<string>()
  for (const r of i.rows) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    const amount = rowCents(r)
    if (!Number.isFinite(amount)) continue
    const method = r.payment_method || 'cash'
    const soldToday = r.sale_date === i.day
    const plainVoid = !!r.voided && !stornoed.has(r.id)
    const voidDay = r.voided ? (r.voided_at ? i.dayOf(r.voided_at) : r.sale_date) : null
    if (method === 'cash') {
      if (soldToday) cashSales += amount
      // Voided without a касов бон: the money went back the day it was voided
      // (the same day it simply cancels the sale).
      if (plainVoid && voidDay === i.day) refunds += amount
    } else if (method === 'card') {
      if (soldToday && !plainVoid) card += amount
    }
  }
  // Сторно printed on the device that day, paid back in cash.
  for (const rv of i.reversals) {
    if (rv.refund === 'cash' && i.dayOf(rv.printed_at) === i.day) refunds += c(rv.amount)
  }
  const opening = c(i.opening)
  const deposits = c(i.deposits)
  const withdrawals = c(i.withdrawals)
  const expected = opening + deposits - withdrawals + cashSales - refunds
  return {
    opening: opening / 100,
    deposits: deposits / 100,
    withdrawals: withdrawals / 100,
    cashSales: cashSales / 100,
    refunds: refunds / 100,
    expected: expected / 100,
    card: card / 100,
  }
}

/** counted − expected, in euro to the cent: + more money than expected, − missing. */
export function difference(counted: number, expected: number): number {
  return (c(counted) - c(expected)) / 100
}

/** „Точно“ / „Липсват 5,00 €“ / „Има 5,00 € повече“ */
export function differenceText(diff: number): string {
  const d = c(diff)
  if (d === 0) return 'Точно'
  const amount = `${(Math.abs(d) / 100).toFixed(2).replace('.', ',')} €`
  return d < 0 ? `Липсват ${amount}` : `Има ${amount} повече`
}

/** What goes to the office: counted minus what stays for tomorrow. */
export function handedOver(counted: number, leftForTomorrow: number): number {
  return Math.max(0, c(counted) - c(leftForTomorrow)) / 100
}

/** The form's numbers: a sum of money, 0 allowed. */
export function parseCash(text: string): number | null {
  const t = text.trim().replace(/\s/g, '').replace(/€$/, '').replace(',', '.')
  if (t === '') return null
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null
  return Number(t)
}

/**
 * Before the Z report the drawer must be counted, and counted AFTER the last thing
 * that changed it: a sale, a сторно or money put in / taken out. Otherwise the
 * count no longer says whether money is missing from what the Z report shows.
 * `lastMoveAt` is the newest of those moments today (null: nothing moved).
 */
export function countIsCurrent(lastCountAt: string | null | undefined, lastMoveAt: string | null | undefined): boolean {
  if (!lastCountAt) return false
  if (!lastMoveAt) return true
  return new Date(lastCountAt).getTime() >= new Date(lastMoveAt).getTime()
}

/** The newest of several moments (ISO strings, nulls ignored). */
export function latest(...times: Array<string | null | undefined>): string | null {
  let best: string | null = null
  let bestMs = -Infinity
  for (const t of times) {
    if (!t) continue
    const ms = new Date(t).getTime()
    if (Number.isFinite(ms) && ms > bestMs) { best = t; bestMs = ms }
  }
  return best
}
