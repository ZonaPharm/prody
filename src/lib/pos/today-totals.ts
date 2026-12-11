/**
 * „Днес“ on the till: how much the seller has taken today in cash and by card,
 * so they do not have to leave the till for „Моите продажби“ to check the
 * drawer or the card terminal.
 *
 * Владимир, 11.12.2026: only the seller's own sales (not the whole store).
 *
 * Сторно is already out: a voided row (whole or the split-off part of a
 * partial сторно, which becomes its own voided row) is not read, so the sums
 * net the returns without anything negative.
 */
export type PayRow = {
  id: string
  quantity: number
  sale_price: number | string
  payment_method: string | null
  sale_group_id: string | null
  voided?: boolean | null
}

export type PaySums = {
  /** In euro, rounded to the cent. */
  cash: number
  card: number
  /** Legacy „Превод“ and anything else that is neither cash nor card. */
  other: number
  total: number
  /** Receipts: lines of one sale (one sale_group_id) count once. */
  sales: number
}

export const EMPTY_SUMS: PaySums = { cash: 0, card: 0, other: 0, total: 0, sales: 0 }

/** Summed in cents, so 0.1 + 0.2 stays 0.30. */
export function sumByPayment(rows: readonly PayRow[]): PaySums {
  let cash = 0
  let card = 0
  let other = 0
  const sales = new Set<string>()
  for (const r of rows) {
    if (r.voided) continue
    const cents = Math.round(Number(r.quantity) * Number(r.sale_price) * 100)
    if (!Number.isFinite(cents)) continue
    const method = r.payment_method || 'cash'
    if (method === 'cash') cash += cents
    else if (method === 'card') card += cents
    else other += cents
    sales.add(r.sale_group_id || r.id)
  }
  return {
    cash: cash / 100,
    card: card / 100,
    other: other / 100,
    total: (cash + card + other) / 100,
    sales: sales.size,
  }
}

/** „12.40 €“ */
export function euro(n: number): string {
  return `${n.toFixed(2)} €`
}

/** „1 продажба“ / „3 продажби“ */
export function salesWord(n: number): string {
  return n === 1 ? '1 продажба' : `${n} продажби`
}
