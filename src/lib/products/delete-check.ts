import { listBg } from './site-ready'

/**
 * Records that keep a product: sales, requests, deliveries, shipments, orders
 * to suppliers and stock corrections all point at it. Deleting such a product
 * used to wipe its stock batches and movements first and only then fail on
 * the product row, which left the stock counter out of step with the batches.
 * Now the delete checks these first and touches nothing when any exist.
 */
export const DELETE_REFS = [
  { table: 'sales', label: 'продажби' },
  { table: 'stock_requests', label: 'заявки' },
  { table: 'delivery_items', label: 'доставки' },
  { table: 'shipment_lines', label: 'пратки' },
  { table: 'supplier_order_items', label: 'поръчки към доставчик' },
  { table: 'stock_corrections', label: 'корекции на наличност' },
  { table: 'stock_movement_fixes', label: 'поправени движения' },
] as const

export type DeleteRefTable = (typeof DELETE_REFS)[number]['table']

/** null when the product can go; otherwise the reason, ready to show. */
export function deleteBlockedReason(counts: Partial<Record<DeleteRefTable, number>>): string | null {
  const found = DELETE_REFS.filter(r => (counts[r.table] ?? 0) > 0).map(r => r.label)
  if (found.length === 0) return null
  return `Продуктът не може да се изтрие, защото има ${listBg(found)}. Ако вече не се продава, сменете статуса му на „Неактивен“ от „Редактирай“.`
}
