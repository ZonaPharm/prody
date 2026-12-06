/**
 * „Прехвърли“ on the product page: which store the goods come from when the
 * dialog opens. Stock always comes to Офис first and goes out to the stores
 * from there, so Офис is picked when it has some; otherwise the store with the
 * most. Before, both lists started empty and had to be opened every time.
 */
export function defaultTransferFrom(
  stores: { id: string; is_warehouse: boolean }[],
  stock: { store_id: string; qty: number }[],
): string {
  const qty = (id: string) => stock.find(s => s.store_id === id)?.qty || 0
  const office = stores.find(s => s.is_warehouse && qty(s.id) > 0)
  if (office) return office.id
  let best = ''
  let most = 0
  for (const s of stores) {
    if (qty(s.id) > most) { most = qty(s.id); best = s.id }
  }
  return best
}
