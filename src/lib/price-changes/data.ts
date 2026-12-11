/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { ACK_DAYS, num, oldSummary, toItems, type AckRow, type ChangeRow, type Item, type Mode, type Names, type OldLine, type OldSummary, type StoreRow } from './model'

type Db = any

export const CHANGE_COLS = 'id, product_id, old_price, new_price, label_kind, mode, status, changed_by, changed_at, approved_by, approved_at, rejected_by, rejected_at, note, closed_at, closed_reason, sticker_said'
const ROW_COLS = 'id, change_id, store_id, units, warehouse, printed_at, printed_by, sent_at, sent_by, sent_how, sent_shipment_id, done_at, done_by'

/** Before migration 20270107_price_changes there are no tables: nothing to show. */
export function isMissingPriceChanges(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')
    || /price_change/.test(error.message ?? ''))
}

function sinceIso(days: number, now: number): string {
  return new Date(now - days * 86_400_000).toISOString()
}

/**
 * The changes that can still ask something of someone: waiting for the CEO, open
 * ones within the „Разбрах“ window, and open ones with labels or old-price units
 * (or no choice yet) at any age.
 */
export async function readActiveChanges(db: Db, now = Date.now()): Promise<ChangeRow[]> {
  return fetchAll<ChangeRow>(() => db.from('price_changes').select(CHANGE_COLS)
    .is('closed_at', null)
    .in('status', ['waiting', 'applied'])
    .or(`changed_at.gte.${sinceIso(ACK_DAYS, now)},status.eq.waiting,mode.eq.labels,mode.eq.sellout,mode.is.null`)
    .order('changed_at', { ascending: false }).order('id'))
}

export type OldUnitsRow = {
  change_id: string
  row_id: string
  product_id: string
  store_id: string
  warehouse: boolean
  mode: string | null
  old_price: number | string | null
  new_price: number | string | null
  approved_at: string | null
  units: number
  units_left: number
  wrong: boolean
}

/** Every location with units still carrying the old price (old_price_units()). */
export async function readOldUnits(db: Db): Promise<OldUnitsRow[]> {
  const { data, error } = await db.rpc('old_price_units')
  if (error) throw error
  return (data ?? []) as OldUnitsRow[]
}

/** Every change (open or not) since `days` ago, newest first, for the overview. */
export async function readRecentChanges(db: Db, days: number, now = Date.now(), productId?: string): Promise<ChangeRow[]> {
  return fetchAll<ChangeRow>(() => {
    let q = db.from('price_changes').select(CHANGE_COLS).gte('changed_at', sinceIso(days, now))
    if (productId) q = q.eq('product_id', productId)
    return q.order('changed_at', { ascending: false }).order('id')
  })
}

export async function readChange(db: Db, id: string): Promise<ChangeRow | null> {
  const { data, error } = await db.from('price_changes').select(CHANGE_COLS).eq('id', id).maybeSingle()
  if (error) throw error
  return data ?? null
}

export async function readRows(db: Db, changeIds: string[], storeId?: string | null): Promise<StoreRow[]> {
  if (!changeIds.length) return []
  return fetchByIds<StoreRow>(ids => {
    let q = db.from('price_change_stores').select(ROW_COLS).in('change_id', ids)
    if (storeId) q = q.eq('store_id', storeId)
    return q
  }, changeIds, 100)
}

export async function readRowsById(db: Db, rowIds: string[]): Promise<StoreRow[]> {
  if (!rowIds.length) return []
  return fetchByIds<StoreRow>(ids => db.from('price_change_stores').select(ROW_COLS).in('id', ids), rowIds, 100)
}

export async function readAcks(db: Db, rowIds: string[]): Promise<AckRow[]> {
  if (!rowIds.length) return []
  return fetchByIds<AckRow>(ids => db.from('price_change_acks').select('store_row_id, user_id, acked_at').in('store_row_id', ids), rowIds, 100)
}

export async function readNames(db: Db, productIds: string[], userIds: string[]): Promise<Names> {
  const [prods, stores, users] = await Promise.all([
    fetchByIds<{ id: string; name: string }>(ids => db.from('products').select('id, name').in('id', ids), [...new Set(productIds)], 100),
    fetchAll<{ id: string; name: string }>(() => db.from('stores').select('id, name').order('name')),
    fetchByIds<{ id: string; display_name: string | null; email: string | null }>(
      ids => db.from('users').select('id, display_name, email').in('id', ids), [...new Set(userIds.filter(Boolean))], 100),
  ])
  return {
    products: new Map(prods.map(p => [p.id, p.name])),
    stores: new Map(stores.map(s => [s.id, s.name])),
    users: new Map(users.map(u => [u.id, u.display_name || u.email || '—'])),
  }
}

export type Loaded = { changes: ChangeRow[]; rows: StoreRow[]; acks: AckRow[]; items: Item[]; names: Names }

/** Changes → their location rows (one store, or all) → „Разбрах“ → items for one viewer. */
export async function loadItems(db: Db, changes: ChangeRow[], viewer: { id: string; since?: string | null }, storeId?: string | null, now = Date.now()): Promise<Loaded> {
  const rows = await readRows(db, changes.map(c => c.id), storeId)
  const acks = await readAcks(db, rows.map(r => r.id))
  const used = new Set(rows.map(r => r.change_id))
  const mine = storeId ? changes.filter(c => used.has(c.id)) : changes
  const names = await readNames(db, mine.map(c => c.product_id), [
    ...mine.map(c => c.changed_by ?? ''), ...mine.map(c => c.approved_by ?? ''), ...acks.map(a => a.user_id), ...rows.map(r => r.done_by ?? ''),
  ])
  // Units still with the old price, per location row (an empty map if the function fails).
  const left = new Map<string, number>()
  if (rows.length) {
    const old = await readOldUnits(db).catch(() => [] as OldUnitsRow[])
    const ids = new Set(rows.map(r => r.id))
    for (const o of old) if (ids.has(o.row_id)) left.set(o.row_id, o.units_left)
    for (const r of rows) if (!left.has(r.id)) left.set(r.id, 0)
  }
  return { changes: mine, rows, acks, names, items: toItems(mine, rows, acks, names, viewer, now, left) }
}

/** The active items (open changes) of one store, or of every location (storeId null). */
export async function loadActive(db: Db, viewer: { id: string; since?: string | null }, storeId: string | null, now = Date.now()): Promise<Loaded> {
  try {
    const changes = await readActiveChanges(db, now)
    if (!changes.length) return { changes: [], rows: [], acks: [], items: [], names: { products: new Map(), stores: new Map(), users: new Map() } }
    return await loadItems(db, changes, viewer, storeId, now)
  } catch (e) {
    if (isMissingPriceChanges(e as { code?: string })) {
      return { changes: [], rows: [], acks: [], items: [], names: { products: new Map(), stores: new Map(), users: new Map() } }
    }
    throw e
  }
}

/**
 * „Бройки със стара цена“ on „Развитие“: every location still with old-price units,
 * named, and how many proposals wait for the CEO. null when the migration has not run.
 */
export async function loadOldPrices(db: Db): Promise<{ summary: OldSummary; waiting: number } | null> {
  const [old, waiting] = await Promise.all([
    db.rpc('old_price_units'),
    db.from('price_changes').select('id', { count: 'exact', head: true }).eq('status', 'waiting'),
  ])
  if (isMissingPriceChanges(old.error) || isMissingPriceChanges(waiting.error)) return null
  if (old.error) throw old.error
  if (waiting.error) throw waiting.error
  const rows = (old.data ?? []) as OldUnitsRow[]
  const names = await readNames(db, rows.map(r => r.product_id), [])
  const lines: OldLine[] = rows.map(r => ({
    rowId: r.row_id,
    productId: r.product_id,
    name: names.products.get(r.product_id) ?? 'Продукт',
    store: names.stores.get(r.store_id) ?? '—',
    warehouse: r.warehouse,
    mode: (r.mode as Mode | null) ?? null,
    oldPrice: num(r.old_price),
    newPrice: num(r.new_price),
    left: Number(r.units_left),
    wrong: !!r.wrong,
  }))
  return { summary: oldSummary(lines), waiting: waiting.count ?? 0 }
}

export type ProductPriceChange = {
  id: string
  at: string
  by: string | null
  approvedBy: string | null
  oldPrice: number | null
  newPrice: number | null
  mode: Mode | null
  status: ChangeRow['status']
  open: boolean
  stickerSaid: boolean | null
  /** Locations still with old-price units: „Ботев 3 бр.“. */
  left: { store: string; units: number; wrong: boolean }[]
}

/** The product page: its price changes in the last year, newest first (null before the migration). */
export async function loadProductPriceChanges(db: Db, productId: string, now = Date.now()): Promise<ProductPriceChange[] | null> {
  let changes: ChangeRow[]
  try {
    changes = await readRecentChanges(db, 365, now, productId)
  } catch (e) {
    if (isMissingPriceChanges(e as any)) return null
    throw e
  }
  if (!changes.length) return []
  const { data: old, error } = await db.rpc('old_price_units')
  if (error && !isMissingPriceChanges(error)) throw error
  const mine = ((old ?? []) as OldUnitsRow[]).filter(r => r.product_id === productId)
  const names = await readNames(db, [], [...changes.map(c => c.changed_by ?? ''), ...changes.map(c => c.approved_by ?? '')])
  return changes.slice(0, 10).map(c => ({
    id: c.id,
    at: c.changed_at,
    by: c.changed_by ? names.users.get(c.changed_by) ?? null : null,
    approvedBy: c.approved_by && c.approved_by !== c.changed_by ? names.users.get(c.approved_by) ?? null : null,
    oldPrice: num(c.old_price),
    newPrice: num(c.new_price),
    mode: c.mode,
    status: c.status,
    open: !c.closed_at,
    stickerSaid: c.sticker_said ?? null,
    left: mine.filter(r => r.change_id === c.id).map(r => ({ store: names.stores.get(r.store_id) ?? '—', units: Number(r.units_left), wrong: !!r.wrong })),
  }))
}
