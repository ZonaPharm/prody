/**
 * The lines of an order being written. A product is in an order once: adding
 * it again changes nothing (the screen then jumps to its quantity instead).
 */
export type OrderLine<P extends { id: string }> = {
  product: P
  quantity: string
  note: string
  noteOpen: boolean
  /** How many we took last time, shown beside the line. */
  hint: number | null
  /** How many of it go to which store (store_id → typed text); the rest stays in Офис. */
  plan: Record<string, string>
  planOpen: boolean
}

export function addOrderLine<P extends { id: string }>(
  lines: OrderLine<P>[],
  product: P,
  opts: { hint?: number | null; quantity?: number | null } = {},
): { lines: OrderLine<P>[]; added: boolean } {
  if (lines.some(l => l.product.id === product.id)) return { lines, added: false }
  const q = opts.quantity
  const quantity = q != null && Number.isInteger(q) && q > 0 ? String(q) : ''
  return {
    lines: [...lines, { product, quantity, note: '', noteOpen: false, hint: opts.hint ?? null, plan: {}, planOpen: false }],
    added: true,
  }
}
