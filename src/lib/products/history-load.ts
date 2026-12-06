import type { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import {
  buildProductHistory,
  type CorrectionRow,
  type FixRow,
  type MovementRow,
  type ProductHistory,
  type SaleRow,
} from './history'

export type ProductHistoryResponse = ProductHistory & {
  /** Every store the history names, active or not, for the names and the filter. */
  stores: { id: string; name: string; is_active: boolean }[]
}

/**
 * Reads everything one product's „История“ needs and builds it. Call with the
 * service-key client, after checking the caller is an admin: the rows carry
 * purchase prices and every seller's sales.
 */
export async function loadProductHistory(db: ReturnType<typeof createAdminClient>, productId: string): Promise<ProductHistoryResponse> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated types are out of date (CLAUDE.md)
  const q = db as any
  const [movements, sales, corrections, batches, users, stores, fixes] = await Promise.all([
    // '*': fix_id comes with migration 20261217; before it the history still shows.
    fetchAll<MovementRow>(() => q.from('stock_movements')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })),
    fetchAll<SaleRow>(() => q.from('sales')
      .select('id, store_id, sold_by, quantity, sale_price, payment_method, sale_group_id, voided, voided_at, voided_by, created_at')
      .eq('product_id', productId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })),
    fetchAll<CorrectionRow & { id: string }>(() => q.from('stock_corrections')
      .select('id, movement_id, reason, old_quantity, new_quantity, notes')
      .eq('product_id', productId)
      .order('id', { ascending: true })),
    fetchAll<{ id: string; store_id: string; quantity_remaining: number }>(() => q.from('stock_batches')
      .select('id, store_id, quantity_remaining')
      .eq('product_id', productId)
      .order('id', { ascending: true })),
    fetchAll<{ id: string; display_name: string | null; email: string | null }>(() => q.from('users')
      .select('id, display_name, email')
      .order('id', { ascending: true })),
    fetchAll<{ id: string; name: string; is_active: boolean | null }>(() => q.from('stores')
      .select('id, name, is_active')
      .order('name', { ascending: true })),
    // Before migration 20261217 there is no such table: no fixes yet.
    fetchAll<FixRow>(() => q.from('stock_movement_fixes')
      .select('id, kind, original_ids, store_id, to_store_id, old_qty, new_qty, reason, created_by, created_at')
      .eq('product_id', productId)
      .order('id', { ascending: true })).catch(() => [] as FixRow[]),
  ])

  const deliveryIds = [...new Set(movements.map(m => m.delivery_id).filter((x): x is string => !!x))]
  const shipmentIds = [...new Set(movements.map(m => m.shipment_id).filter((x): x is string => !!x))]
  const groupIds = [...new Set(sales.map(s => s.sale_group_id).filter((x): x is string => !!x))]

  const [deliveries, shipments, receipts] = await Promise.all([
    fetchByIds<{ id: string; number: number | null }>(ids => q.from('deliveries').select('id, number').in('id', ids), deliveryIds, 100),
    fetchByIds<{ id: string; number: number | null; trip_id: string | null }>(ids => q.from('shipments').select('id, number, trip_id').in('id', ids), shipmentIds, 100),
    // The fiscal tables came with the till (05.12.2026); a history still shows without them.
    fetchByIds<{ sale_group_id: string; receipt_number: string | null; unp: string | null }>(
      ids => q.from('fiscal_receipts').select('sale_group_id, receipt_number, unp').eq('kind', 'sale').in('sale_group_id', ids),
      groupIds, 100,
    ).catch(() => []),
  ])

  const userById = new Map(users.map(u => [u.id, u.display_name || u.email || null]))
  const deliveryById = new Map(deliveries.map(d => [d.id, d.number]))
  const shipmentById = new Map(shipments.map(s => [s.id, s]))
  const receiptByGroup = new Map(receipts.map(r => [r.sale_group_id, r.receipt_number || r.unp]))

  const stockNow = new Map<string, number>()
  for (const b of batches) stockNow.set(b.store_id, (stockNow.get(b.store_id) ?? 0) + (b.quantity_remaining ?? 0))

  const history = buildProductHistory({
    movements,
    sales,
    corrections,
    fixes,
    stockNow,
    lookups: {
      userName: id => (id ? userById.get(id) ?? null : null),
      deliveryNumber: id => deliveryById.get(id) ?? null,
      shipmentNumber: id => shipmentById.get(id)?.number ?? null,
      shipmentTrip: id => shipmentById.get(id)?.trip_id ?? null,
      receiptNumber: g => (g ? receiptByGroup.get(g) ?? null : null),
    },
  })

  return {
    ...history,
    stores: stores.map(s => ({ id: s.id, name: s.name, is_active: s.is_active !== false })),
  }
}
