/** Pure parts of „Изписване към клиент“ from a document, shared by the screen and the server. */

export type DispatchStore = { id: string; name: string; office: boolean }

/** What each line needs: from the store, brought from Офис first, or missing. */
export type PlanLine = { product_id: string; name: string; quantity: number; have: number; topup: number; missing: number }

/** Pure: per product (the same product twice counts together). */
export function dispatchPlan(
  lines: { product_id: string; name: string; quantity: number }[],
  stock: Record<string, Record<string, number>>,
  storeId: string,
  officeId: string | null,
  topup: boolean,
): PlanLine[] {
  const by = new Map<string, PlanLine>()
  for (const l of lines) {
    const p = by.get(l.product_id) ?? { product_id: l.product_id, name: l.name, quantity: 0, have: 0, topup: 0, missing: 0 }
    p.quantity += l.quantity
    by.set(l.product_id, p)
  }
  for (const p of by.values()) {
    p.have = stock[p.product_id]?.[storeId] ?? 0
    const short = Math.max(0, p.quantity - p.have)
    const office = topup && officeId && officeId !== storeId ? stock[p.product_id]?.[officeId] ?? 0 : 0
    p.topup = Math.min(short, office)
    p.missing = short - p.topup
  }
  return [...by.values()]
}

const MAX_LISTED = 6

/** „Какво ще стане“ for an outgoing document. */
export function dispatchSummary(input: { client: string; storeName: string; officeName: string | null; plan: PlanLine[] }): string[] {
  const out: string[] = []
  const units = input.plan.reduce((s, p) => s + p.quantity, 0)
  const listed = input.plan.slice(0, MAX_LISTED).map(p => `${p.quantity} × ${p.name}`).join('; ')
  const more = input.plan.length > MAX_LISTED ? ` и още ${input.plan.length - MAX_LISTED}` : ''
  out.push(`Изписване към ${input.client || 'клиента'}: от ${input.storeName} излизат ${units} бр. от ${input.plan.length} ${input.plan.length === 1 ? 'продукт' : 'продукта'}: ${listed}${more}`.replace(/[.\s]+$/, '') + '.')
  const top = input.plan.filter(p => p.topup > 0)
  if (top.length) {
    out.push(`В ${input.storeName} няма достатъчно: първо от ${input.officeName ?? 'Офис'} се прехвърлят ${top.map(p => `${p.topup} бр. ${p.name}`).join('; ')}`.replace(/[.\s]+$/, '') + '. Занесете ги физически.')
  }
  const miss = input.plan.filter(p => p.missing > 0)
  if (miss.length) {
    out.push(`Не стига${miss.length > 1 ? 'т' : ''}: ${miss.map(p => `${p.name} (липсват ${p.missing} бр.)`).join('; ')}. Намалете бройките или първо заредете стока; иначе изписването не става.`)
  }
  out.push('Продажбите и касата не се променят: това е изписване към клиент, не продажба в магазин.')
  return out
}

