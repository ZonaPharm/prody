/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { fetchAll } from '@/lib/fetch-all'
import { addDays } from '@/lib/pos/daily-hints'
import type { Task } from '@/lib/deliveries/tasks'
import {
  SALES_WINDOW_DAYS, WARN_DAYS, expiryItems, expiryTasks, moveHint, soldMap,
  type CheckRow, type ExpiringRow, type ExpiryItem, type MoveHint,
} from './expiry'

type Db = any

/** The function or table is not there yet (migration 20270101_expiry_warnings not run). */
export function isMissingExpiry(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')
    || /expiring_stock|expiry_checks|write_off_expired/.test(error.message ?? ''))
}

/** Units within WARN_DAYS or past, per store, product, date and lot (all stores when storeId is null). */
export async function readExpiring(db: Db, storeId: string | null, days = WARN_DAYS): Promise<ExpiringRow[]> {
  try {
    // An RPC's rows are capped like a table's: paged, in a fixed order.
    return await fetchAll<ExpiringRow>(() => db.rpc('expiring_stock', { p_days: days, p_store: storeId })
      .order('store_id').order('product_id').order('expiry_date').order('lot_number').order('delivery_item_id'))
  } catch (e) {
    if (isMissingExpiry(e as { code?: string })) return []
    throw e
  }
}

/** „Видях“ marks of the dates that can still warn (the last 70 days are enough). */
export async function readChecks(db: Db, storeIds: string[] | null, today: string): Promise<CheckRow[]> {
  const build = () => {
    let q = db.from('expiry_checks').select('id, store_id, product_id, expiry_date, level, action')
      .eq('action', 'seen').gte('expiry_date', addDays(today, -1))
    if (storeIds && storeIds.length === 1) q = q.eq('store_id', storeIds[0])
    return q.order('id')
  }
  try {
    const rows = await fetchAll<CheckRow & { id: string }>(build)
    return storeIds && storeIds.length > 1 ? rows.filter(r => storeIds.includes(r.store_id)) : rows
  } catch (e) {
    if (isMissingExpiry(e as { code?: string })) return []
    throw e
  }
}

/** The items of one store (or all stores), with their „Видях“ marks. */
export async function loadExpiry(db: Db, storeId: string | null, today: string): Promise<ExpiryItem[]> {
  const [rows, checks] = await Promise.all([
    readExpiring(db, storeId),
    readChecks(db, storeId ? [storeId] : null, today),
  ])
  return expiryItems(rows, checks, today)
}

export async function productNames(db: Db, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(ids)]
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await db.from('products').select('id, name').in('id', unique.slice(i, i + 200))
    if (error) throw error
    for (const p of data ?? []) out.set(p.id, p.name)
  }
  return out
}

/**
 * The „Срок на годност“ cards on „Задачи“: the seller's store, or Офис for the
 * admin area. Empty while the migration is not run.
 */
export async function expiryTaskCards(db: Db, store: { id: string; name: string; warehouse?: boolean } | null, today: string, href: string): Promise<Task[]> {
  if (!store) return []
  const items = await loadExpiry(db, store.id, today)
  if (items.length === 0) return []
  const names = await productNames(db, items.map(i => i.product_id))
  return expiryTasks(items, names, store, href)
}

export type StoreRow = { id: string; name: string; is_warehouse?: boolean | null; is_active?: boolean | null; is_transit?: boolean | null }

export async function readStores(db: Db): Promise<StoreRow[]> {
  const { data, error } = await db.from('stores').select('id, name, is_warehouse, is_active, is_transit').order('name')
  if (error) throw error
  return (data ?? []) as StoreRow[]
}

/** Stores that sell to people: where an expiring product could go. */
export function sellingStores(stores: StoreRow[]): string[] {
  return stores.filter(s => s.is_active !== false && !s.is_warehouse && !s.is_transit).map(s => s.id)
}

export type CeoExpiryRow = ExpiryItem & { name: string; store: string; move: (MoveHint & { to_store: string }) | null }

/**
 * Everything for the CEO box on „Развитие“: every store's items, with the store
 * that sells the product when its own will not sell it in time.
 */
export async function loadCeoExpiry(db: Db, today: string): Promise<CeoExpiryRow[]> {
  const [items, stores] = await Promise.all([loadExpiry(db, null, today), readStores(db)])
  if (items.length === 0) return []
  const productIds = [...new Set(items.map(i => i.product_id))]
  const [names, sales] = await Promise.all([
    productNames(db, productIds),
    fetchAll<{ store_id: string; product_id: string; quantity: number }>(() => db.from('sales')
      .select('store_id, product_id, quantity').eq('voided', false)
      .gte('sale_date', addDays(today, -SALES_WINDOW_DAYS)).order('id'))
      .then(rows => rows.filter(r => productIds.includes(r.product_id))),
  ])
  const sold = soldMap(sales)
  const storeName = new Map(stores.map(s => [s.id, s.name]))
  const targets = sellingStores(stores)
  return items.map(i => {
    const m = moveHint(i, sold, targets)
    return {
      ...i,
      name: names.get(i.product_id) ?? 'Продукт',
      store: storeName.get(i.store_id) ?? '—',
      move: m ? { ...m, to_store: storeName.get(m.to_store_id) ?? '—' } : null,
    }
  })
}
