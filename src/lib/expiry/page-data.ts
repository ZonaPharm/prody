/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { sofiaToday } from '@/lib/date-utils'
import { storesFor } from './access'
import { warehouseIdOf } from './api'
import { loadExpiry, productNames, readStores } from './expiry-data'
import type { ExpiryItem } from './expiry'

export type ExpiryRowView = ExpiryItem & { name: string }

export type ExpiryPageData = {
  stores: { id: string; name: string }[]
  storeId: string
  /** The chosen store is Офис: it sends to the stores, it does not sell. */
  warehouse: boolean
  today: string
  rows: ExpiryRowView[]
}

/**
 * „Срок на годност“ for one person: the stores they may open (admin: all active,
 * Офис: Офис, seller: theirs), the chosen one (asked, else their own, else Офис),
 * and its items. Null when they may open none.
 */
export async function expiryPageData(admin: any, person: { role?: unknown; roles?: unknown; store_id?: string | null }, asked: string | null): Promise<ExpiryPageData | null> {
  const [all, warehouse] = await Promise.all([readStores(admin), warehouseIdOf(admin)])
  const active = all.filter(s => s.is_active !== false && !s.is_transit)
  const stores = storesFor(person, active, warehouse)
  if (stores.length === 0) return null
  const storeId = stores.find(s => s.id === asked)?.id
    ?? stores.find(s => s.id === person.store_id)?.id
    ?? stores.find(s => s.id === warehouse)?.id
    ?? stores[0].id
  const today = sofiaToday()
  const items = await loadExpiry(admin, storeId, today)
  const names = items.length ? await productNames(admin, items.map(i => i.product_id)) : new Map<string, string>()
  return {
    stores: stores.map(s => ({ id: s.id, name: s.name })),
    storeId,
    warehouse: storeId === warehouse,
    today,
    rows: items.map(i => ({ ...i, name: names.get(i.product_id) ?? 'Продукт' })),
  }
}
