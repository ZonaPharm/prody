import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import type { DirectMovement } from './store-arrivals'

/**
 * Stock an admin put straight into the store (old "Прехвърли" / "Зареди"): the
 * transfer_in and restock movements without a shipment. A seller may read only
 * their own row in `users`, so the names of the admins who moved the stock need
 * the service key: this reads only the store the caller passes, which must be the
 * seller's own store (or the one an admin picked), and never selects a cost or a price.
 */
export async function directArrivals(storeId: string): Promise<DirectMovement[]> {
  const admin = createAdminClient() as any
  const rows = await fetchAll<any>(() =>
    admin
      .from('stock_movements')
      .select(
        'type, product_id, quantity, source_store_id, created_by, created_at, ' +
          'product:products!stock_movements_product_id_fkey(name), ' +
          'source:stores!stock_movements_source_store_id_fkey(name), ' +
          'author:users!stock_movements_created_by_fkey(display_name)',
      )
      .eq('store_id', storeId)
      .in('type', ['transfer_in', 'restock'])
      .is('shipment_id', null)
      .gt('quantity', 0)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  )
  return rows.map(r => ({
    type: r.type,
    product_id: r.product_id,
    product_name: r.product?.name ?? '?',
    quantity: r.quantity,
    source_store_id: r.source_store_id ?? null,
    source_store_name: r.source?.name ?? null,
    created_by: r.created_by ?? null,
    created_by_name: r.author?.display_name ?? null,
    created_at: r.created_at,
  }))
}

/** The end of the person's previous shift: their last sale before today (Sofia), or null. */
export async function lastSaleBeforeToday(supabase: any, userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('sales')
    .select('created_at')
    .eq('sold_by', userId)
    .lt('sale_date', sofiaToday())
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return (data?.[0]?.created_at as string | undefined) ?? null
}

/** An admin's later fix of what the store accepted („Поправи приемането“), one per product line. */
export type ReceiptCorrection = {
  at: string
  by: string | null
  product: string
  sent: number | null
  from: number | null
  to: number | null
  note: string | null
}

/**
 * The receipt corrections of one shipment, oldest first. Call only for a shipment the
 * seller has already read with their own session (RLS: their store). The log and the
 * admin's name are not readable by a seller, hence the service key; no prices.
 */
export async function shipmentCorrections(shipmentId: string): Promise<ReceiptCorrection[]> {
  const admin = createAdminClient() as any
  const { data, error } = await admin
    .from('delivery_events')
    .select('created_at, details, author:users!delivery_events_created_by_fkey(display_name)')
    .eq('shipment_id', shipmentId)
    .eq('type', 'receipt_corrected')
    .order('created_at', { ascending: true })
  if (error) throw error
  const rows = (data ?? []) as any[]
  // A shipment line from Офис stock has no delivery line, so the product comes from the event's details.
  const ids = [...new Set(rows.map(r => r.details?.product_id).filter((v): v is string => typeof v === 'string'))]
  const names = new Map<string, string>()
  if (ids.length) {
    const { data: products } = await admin.from('products').select('id, name').in('id', ids)
    for (const p of (products ?? []) as { id: string; name: string }[]) names.set(p.id, p.name)
  }
  return rows.map(r => {
    const d = r.details ?? {}
    const num = (v: unknown) => (typeof v === 'number' ? v : null)
    return {
      at: r.created_at,
      by: r.author?.display_name ?? null,
      product: names.get(d.product_id) ?? '?',
      sent: num(d.qty),
      from: num(d.from),
      to: num(d.to),
      note: typeof d.note === 'string' && d.note ? d.note : null,
    }
  })
}
