/**
 * Kinds of places in `stores` (Владимир, 2026-12-11):
 * - Офис: THE warehouse (is_warehouse, exactly one). Deliveries come here first.
 * - Външен склад (is_external_storage): a place that only keeps our stock, e.g.
 *   Телекомплект. Its units are our stock at cost; nobody sells there, so it has no
 *   till, no turnover, no plan, no low stock and no field in the delivery distribution.
 * - Магазин: everything else, the stores that sell.
 * The hidden „При куриера“ (is_transit) is never active and never listed.
 *
 * Read the stores with select('*'): before 20261225_external_storage the column is
 * missing and every store reads as before.
 */
export type StoreKindRow = { is_warehouse?: boolean | null; is_external_storage?: boolean | null }

export function isExternalStorage(s: StoreKindRow): boolean {
  return s.is_external_storage === true
}

/** A store that sells: not Офис, not a външен склад. */
export function isShop(s: StoreKindRow): boolean {
  return !s.is_warehouse && !isExternalStorage(s)
}

/** Where a till may sell: anything but a външен склад (Офис sells too). */
export function canSellAt(s: StoreKindRow): boolean {
  return !isExternalStorage(s)
}
