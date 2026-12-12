/**
 * „Първо разчистете наличността“: a product leaves the catalogue (Неактивен or
 * deleted) only with no units anywhere. Each store's units are either written
 * off with a reason and an explanation, or moved to another product in the same
 * store (migration 20270106_product_stock_guard). The database refuses the
 * status change or the delete while units are left (hint 'product_has_stock').
 */

export const HAS_STOCK_HINT = 'product_has_stock'

/** Reasons offered for a write-off; the explanation is always required too. */
export const WRITE_OFF_REASONS = [
  { value: 'duplicate', label: 'Двойно заведен продукт' },
  { value: 'wrong_entry', label: 'Грешно въвеждане' },
  { value: 'damaged', label: 'Повреден продукт' },
  { value: 'expired', label: 'Изтекъл срок' },
  { value: 'other', label: 'Друго' },
] as const

export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]['value']

export const MIN_NOTES = 3

export type ClearStockRequest =
  | { action: 'write_off'; store_id: string; qty: number; expected: number; reason: WriteOffReason; notes: string }
  | { action: 'move'; store_id: string; qty: number; expected: number; to_product_id: string; notes: string }

/** The request as the API takes it, or the reason it is refused, ready to show. */
export function parseClearStock(input: unknown, productId: string): { ok: true; value: ClearStockRequest } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Невалидна заявка' }
  const body = input as Record<string, unknown>
  const storeId = typeof body.store_id === 'string' ? body.store_id : ''
  if (!storeId) return { ok: false, error: 'Изберете обект' }
  const qty = body.qty
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty <= 0) return { ok: false, error: 'Невалидна бройка' }
  const expected = body.expected
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) return { ok: false, error: 'Невалидна наличност' }
  if (qty > expected) return { ok: false, error: `В обекта има само ${expected} бр.` }
  const notes = typeof body.notes === 'string' ? body.notes.replace(/\s+/g, ' ').trim() : ''
  if (notes.length < MIN_NOTES) return { ok: false, error: 'Напишете какво е станало с бройките' }
  if (notes.length > 500) return { ok: false, error: 'Обяснението е твърде дълго (до 500 знака)' }

  if (body.action === 'write_off') {
    const reason = WRITE_OFF_REASONS.find(r => r.value === body.reason)?.value
    if (!reason) return { ok: false, error: 'Изберете причина' }
    return { ok: true, value: { action: 'write_off', store_id: storeId, qty, expected, reason, notes } }
  }
  if (body.action === 'move') {
    const to = typeof body.to_product_id === 'string' ? body.to_product_id : ''
    if (!to) return { ok: false, error: 'Изберете продукта, към който отиват бройките' }
    if (to === productId) return { ok: false, error: 'Изберете друг продукт' }
    return { ok: true, value: { action: 'move', store_id: storeId, qty, expected, to_product_id: to, notes } }
  }
  return { ok: false, error: 'Изберете „Отпиши“ или „Премести“' }
}

export function reasonLabel(value: string): string {
  return WRITE_OFF_REASONS.find(r => r.value === value)?.label ?? value
}

/** True when a Supabase/PostgREST error is the „has stock“ refusal. */
export function isHasStockError(error: { hint?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  return error.hint === HAS_STOCK_HINT || /^Продуктът има наличност/.test(error.message ?? '') || /^Партида с наличност/.test(error.message ?? '')
}

export type StoreUnits = { store_id: string; name: string; qty: number }

/** Units per store from the product's batches, biggest first; stores with none left out. */
export function unitsByStore(batches: { store_id: string; quantity_remaining: number | null }[], names: Map<string, string>): StoreUnits[] {
  const by = new Map<string, number>()
  for (const b of batches) {
    const q = Math.max(0, b.quantity_remaining ?? 0)
    if (q > 0) by.set(b.store_id, (by.get(b.store_id) ?? 0) + q)
  }
  return [...by.entries()]
    .map(([store_id, qty]) => ({ store_id, name: names.get(store_id) ?? '?', qty }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'bg'))
}
