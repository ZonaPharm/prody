/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { hasRole, isCeo } from '@/lib/roles'
import { isMissingPriceChanges, loadItems, readActiveChanges, readRecentChanges } from './data'
import type { ChangeRow, Item } from './model'

/** How far back „Смени на цени“ lists every change. */
export const HISTORY_DAYS = 30

export type ChangeMeta = {
  id: string
  productId: string
  name: string
  oldPrice: number | null
  newPrice: number | null
  changedAt: string
  changedBy: string | null
  mode: ChangeRow['mode']
  status: ChangeRow['status']
  note: string | null
  approvedBy: string | null
  labelKind: string | null
  /** „Готов“ product: a price stuck on the units by hand (true), none (false), not asked (null). */
  stickerSaid: boolean | null
  open: boolean
  closedReason: string | null
  /** Units in the locations now, for a proposal (the locations are written on approval). */
  unitsNow?: { store: string; units: number; warehouse: boolean }[]
  /** Офис printed (or swapped) somewhere: the labels choice cannot change any more. */
  started: boolean
  /** The product is on zonapharm.com: its price there is changed from the product page. */
  site: boolean
}

export type PricePageData = {
  area: 'admin' | 'seller'
  admin: boolean
  ceo: boolean
  office: boolean
  /** Seller area: the store shown. */
  store: { id: string; name: string } | null
  items: Item[]
  changes: ChangeMeta[]
  /** The tables are not there yet (migration not run). */
  missing: boolean
}

type Person = { id: string; role?: unknown; roles?: unknown; store_id?: string | null; created_at?: string | null }

export async function pricePageData(db: any, person: Person, area: 'admin' | 'seller', now = Date.now()): Promise<PricePageData> {
  const admin = person.role === 'admin' || hasRole(person, 'admin')
  const office = hasRole(person, 'office')
  const ceo = isCeo(person)
  const storeId = area === 'seller' ? person.store_id ?? null : null
  const base: PricePageData = { area, admin, ceo, office, store: null, items: [], changes: [], missing: false }
  if (area === 'seller') {
    if (!storeId) return base
    const { data: s } = await db.from('stores').select('id, name').eq('id', storeId).maybeSingle()
    base.store = s ? { id: s.id, name: s.name } : null
    if (!base.store) return base
  }
  let all: ChangeRow[]
  try {
    const [active, recent] = await Promise.all([readActiveChanges(db, now), readRecentChanges(db, HISTORY_DAYS, now)])
    const seen = new Set<string>()
    all = [...active, ...recent].filter(c => (seen.has(c.id) ? false : (seen.add(c.id), true)))
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at))
  } catch (e) {
    if (isMissingPriceChanges(e as { code?: string })) return { ...base, missing: true }
    throw e
  }
  if (!all.length) return base
  // Sellers see changes in effect only (not proposals or rejections).
  if (area === 'seller') all = all.filter(c => c.status === 'applied')
  const loaded = await loadItems(db, all, { id: person.id, since: person.created_at ?? null }, storeId, now)
  // A proposal has no location rows yet: the units there now, for the CEO's decision.
  const waiting = area === 'admin' ? loaded.changes.filter(c => c.status === 'waiting') : []
  const unitsNow = new Map<string, { store: string; units: number; warehouse: boolean }[]>()
  if (waiting.length) {
    const { data: b } = await db.from('stock_batches')
      .select('product_id, store_id, quantity_remaining, store:stores(name, is_warehouse, is_active, is_transit)')
      .in('product_id', waiting.map(c => c.product_id)).gt('quantity_remaining', 0)
    for (const c of waiting) {
      const per = new Map<string, { store: string; units: number; warehouse: boolean }>()
      for (const r of (b ?? []).filter((x: any) => x.product_id === c.product_id && x.store && x.store.is_active !== false && !x.store.is_transit)) {
        const cur = per.get(r.store_id) ?? { store: r.store.name, units: 0, warehouse: !!r.store.is_warehouse }
        cur.units += r.quantity_remaining
        per.set(r.store_id, cur)
      }
      unitsNow.set(c.id, [...per.values()].sort((x, y) => Number(y.warehouse) - Number(x.warehouse) || x.store.localeCompare(y.store, 'bg')))
    }
  }
  const { data: wp } = await db.from('products').select('id, wp_product_id')
    .in('id', [...new Set(loaded.changes.map(c => c.product_id))].slice(0, 300))
  const onSite = new Set((wp ?? []).filter((p: any) => p.wp_product_id != null).map((p: any) => p.id))
  const started = new Set(loaded.rows.filter(r => r.printed_at || r.done_at).map(r => r.change_id))
  return {
    ...base,
    items: loaded.items,
    changes: loaded.changes.map(c => ({
      id: c.id,
      productId: c.product_id,
      name: loaded.names.products.get(c.product_id) ?? 'Продукт',
      oldPrice: c.old_price == null ? null : Number(c.old_price),
      newPrice: c.new_price == null ? null : Number(c.new_price),
      changedAt: c.changed_at,
      changedBy: c.changed_by ? loaded.names.users.get(c.changed_by) ?? null : null,
      mode: c.mode,
      status: c.status,
      note: c.note ?? null,
      approvedBy: c.approved_by && c.approved_by !== c.changed_by ? loaded.names.users.get(c.approved_by) ?? null : null,
      labelKind: c.label_kind,
      stickerSaid: c.sticker_said ?? null,
      unitsNow: unitsNow.get(c.id),
      open: !c.closed_at,
      closedReason: c.closed_reason,
      started: started.has(c.id),
      site: onSite.has(c.product_id),
    })),
  }
}
