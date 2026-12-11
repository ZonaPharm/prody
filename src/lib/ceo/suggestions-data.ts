import { fetchAll } from '@/lib/fetch-all'
import { supplierForSource, type SupplierRef } from '@/lib/deliveries/suppliers'
import { isMissingDbObject } from './gate'
import {
  REJECT_DAYS, SALES_DAYS, STALE_DAYS, moveLineKey, orderLineKey, supplierOfProducts, suggest,
  type Qty, type SuggestInput, type Suggestions,
} from './suggestions'

/**
 * Reads what suggestions.ts needs (service-role client, server only; the route
 * has checked that the person is the CEO).
 */

type Admin = any
const DAY = 86400000

export type DecisionLine = { product_id: string; qty?: number }

/** The line keys rejected within REJECT_DAYS; none while the table is not there. */
export async function readRejected(admin: Admin, now: number): Promise<Set<string>> {
  const since = new Date(now - REJECT_DAYS * DAY).toISOString()
  const { data, error } = await admin.from('ceo_suggestions')
    .select('kind, from_store_id, to_store_id, lines')
    .eq('decision', 'rejected').gte('decided_at', since).limit(2000)
  if (error) {
    if (isMissingDbObject(error)) return new Set()
    throw error
  }
  const out = new Set<string>()
  for (const r of data ?? []) {
    for (const l of (Array.isArray(r.lines) ? r.lines : []) as DecisionLine[]) {
      if (!l?.product_id) continue
      out.add(r.kind === 'order' ? orderLineKey(l.product_id) : moveLineKey(l.product_id, r.from_store_id, r.to_store_id))
    }
  }
  return out
}

export async function getSuggestInput(admin: Admin, now = Date.now()): Promise<SuggestInput> {
  const since30 = new Date(now - SALES_DAYS * DAY).toISOString()
  const since60 = new Date(now - STALE_DAYS * DAY).toISOString()

  const [stores, products, suppliers, batches, sales, tripLines, requests, deliveryLines, orderLines, rejected] = await Promise.all([
    // select('*'): is_external_storage and in_distribution come with later migrations.
    fetchAll<any>(() => admin.from('stores').select('*').order('id')),
    fetchAll<any>(() => admin.from('products').select('id, name, sku, min_quantity, source').eq('status', 'active').order('id')),
    admin.from('suppliers').select('id, name, is_active').limit(1000),
    fetchAll<any>(() => admin.from('stock_batches').select('id, store_id, product_id, quantity_remaining').gt('quantity_remaining', 0).order('id')),
    fetchAll<any>(() => admin.from('sales')
      .select('id, store_id, product_id, quantity, created_at')
      .gte('created_at', since60)
      .or('voided.is.null,voided.eq.false')
      .order('id')),
    fetchAll<any>(() => admin.from('shipment_lines')
      .select('id, product_id, qty, shipment:shipments!shipment_lines_shipment_id_fkey!inner(store_id, status)')
      .in('shipment.status', ['packing', 'packed'])
      .order('id')),
    fetchAll<any>(() => admin.from('stock_requests')
      .select('id, store_id, product_id, requested_qty, shipped_qty, status')
      .in('status', ['pending', 'accepted', 'in_transit'])
      .order('id')),
    fetchAll<any>(() => admin.from('delivery_items')
      .select('id, product_id, supplier_id, pack_size, created_at, delivery:deliveries!inner(status)')
      .not('delivery.status', 'in', '(cancelled,draft)')
      .order('id')),
    fetchAll<any>(() => admin.from('supplier_order_items')
      .select('id, product_id, quantity, order:supplier_orders!inner(supplier_id, status, created_at)')
      .neq('order.status', 'cancelled')
      .order('id')),
    readRejected(admin, now),
  ])
  if (suppliers.error) throw suppliers.error

  let officeFree: Record<string, number> = {}
  const { data: free, error: freeError } = await admin.rpc('office_free_stock', { p_product_ids: null })
  if (!freeError && Array.isArray(free)) {
    officeFree = Object.fromEntries(free.map((f: any) => [f.product_id, Math.max(0, Number(f.free) || 0)]))
  }

  const sold30: Qty[] = []
  const sold60: Qty[] = []
  const soldSomething = new Set<string>()
  for (const s of sales) {
    if (!s.store_id || !s.product_id) continue
    const row = { store_id: s.store_id, product_id: s.product_id, qty: Number(s.quantity) || 0 }
    sold60.push(row)
    if (s.created_at >= since30) {
      sold30.push(row)
      soldSomething.add(s.store_id)
    }
  }

  const one = (x: any) => (Array.isArray(x) ? x[0] : x)
  const activeSuppliers = (suppliers.data ?? []).filter((s: any) => s.is_active !== false) as SupplierRef[]
  const activeIds = new Set(activeSuppliers.map(s => s.id))

  // Product → supplier: the newest delivery or order line, else the old „Източник“.
  const bySupplierLine = supplierOfProducts([
    ...deliveryLines.map((l: any) => ({ product_id: l.product_id, supplier_id: l.supplier_id, pack_size: l.pack_size, at: l.created_at })),
    ...orderLines.map((l: any) => ({ product_id: l.product_id, supplier_id: one(l.order)?.supplier_id ?? null, pack_size: null, at: one(l.order)?.created_at ?? '' })),
  ])
  // What is ordered and has not come yet (draft or sent).
  const ordered: Record<string, number> = {}
  for (const l of orderLines) {
    const st = one(l.order)?.status
    if (st === 'draft' || st === 'sent') ordered[l.product_id] = (ordered[l.product_id] ?? 0) + (Number(l.quantity) || 0)
  }

  return {
    stores: stores.map((s: any) => ({
      id: s.id,
      name: s.name,
      is_warehouse: !!s.is_warehouse,
      selling: s.is_active !== false && !s.is_transit && s.is_external_storage !== true
        && s.in_distribution !== false && (!!s.is_warehouse || soldSomething.has(s.id)),
    })),
    products: products.map((p: any) => {
      const line = bySupplierLine.get(p.id)
      const supplier = line && activeIds.has(line.supplier_id)
        ? line.supplier_id
        : !line ? supplierForSource(p.source, activeSuppliers)?.id ?? null : null
      return { id: p.id, name: p.name, sku: p.sku ?? null, min_quantity: p.min_quantity ?? null, supplier_id: supplier, pack: line?.pack ?? 1 }
    }),
    suppliers: activeSuppliers.map(s => ({ id: s.id, name: s.name })),
    stock: batches.map((b: any) => ({ store_id: b.store_id, product_id: b.product_id, qty: Number(b.quantity_remaining) || 0 })),
    sold30,
    sold60,
    onTrip: tripLines
      .filter((l: any) => l.product_id && one(l.shipment)?.store_id)
      .map((l: any) => ({ store_id: one(l.shipment).store_id, product_id: l.product_id, qty: Number(l.qty) || 0 })),
    requested: requests
      .filter((r: any) => r.store_id && r.product_id)
      .map((r: any) => ({
        store_id: r.store_id,
        product_id: r.product_id,
        qty: Number(r.status === 'in_transit' && r.shipped_qty !== null ? r.shipped_qty : r.requested_qty) || 0,
      })),
    officeFree,
    ordered,
    rejected,
  }
}

export async function loadSuggestions(admin: Admin, now = Date.now()): Promise<Suggestions> {
  return suggest(await getSuggestInput(admin, now))
}
