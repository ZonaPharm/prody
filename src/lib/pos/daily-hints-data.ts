import { fetchAll } from '@/lib/fetch-all'
import {
  HINTS_PER_DAY, SOLD_WINDOW_DAYS, addDays, findSlowProducts, hintTip, pickWithExpiring,
  type HintBatch, type HintSale, type SlowProduct,
} from './daily-hints'
import { loadExpiry } from '@/lib/expiry/expiry-data'
import { soonByProduct, type ExpiryItem } from '@/lib/expiry/expiry'

export type DailyHint = {
  product_id: string
  name: string
  price: number | null
  image_url: string | null
  /** Units in the store now. */
  units: number
  tip: string | null
  /** The tip is the product's own „Как да го предложите“ (not the description). */
  own_tip: boolean
  /** Its soonest expiry date in the store when within 60 days (YYYY-MM-DD): shown first. */
  expiry_date: string | null
}

type Db = any

const isMissing = (error: { code?: string; message?: string } | null | undefined, what: string) =>
  !!error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703' || error.code === 'PGRST204'
    || new RegExp(what).test(error.message ?? ''))

/**
 * Today's few products for a store: those expiring within 60 days first, then the
 * slow ones. The first one to open the till that day picks
 * them and writes them to sales_hints; everyone else in the store reads the same
 * ones. Before migration 20261210_sales_hints runs it still works: nothing is
 * written and the pick rotates by the day.
 */
export async function dailyHints(db: Db, storeId: string, today: string, preloaded?: ExpiryItem[]): Promise<DailyHint[]> {
  const readToday = async (): Promise<{ ids: string[]; logged: boolean }> => {
    const { data, error } = await db.from('sales_hints')
      .select('product_id, slot').eq('store_id', storeId).eq('day', today).order('slot')
    if (error) {
      if (!isMissing(error, 'sales_hints')) console.error('pos/hints: read today', error)
      return { ids: [], logged: false }
    }
    return { ids: [...new Set((data || []).map((r: { product_id: string }) => r.product_id))] as string[], logged: true }
  }

  const [batches, sales, active, first, expiring] = await Promise.all([
    fetchAll<HintBatch>(() => db.from('stock_batches')
      .select('product_id, quantity_remaining, created_at')
      .eq('store_id', storeId).gt('quantity_remaining', 0).order('id')),
    fetchAll<HintSale>(() => db.from('sales')
      .select('product_id, quantity')
      .eq('store_id', storeId).eq('voided', false)
      .gte('sale_date', addDays(today, -SOLD_WINDOW_DAYS)).order('id')),
    fetchAll<{ id: string }>(() => db.from('products').select('id').eq('status', 'active').order('id')),
    readToday(),
    (preloaded ? Promise.resolve(preloaded) : loadExpiry(db, storeId, today)).catch(e => {
      console.error('pos/hints: expiry', e instanceof Error ? e.message : JSON.stringify(e))
      return []
    }),
  ])

  const activeIds = new Set(active.map(p => p.id))
  // Never offer what has expired units in the store (or no date typed yet): that is for „Срок на годност“.
  const expiredIds = new Set(expiring.filter(i => i.level === 'expired').map(i => i.product_id))
  const slow = findSlowProducts({ batches, sales, today, activeIds }).filter(p => !expiredIds.has(p.product_id))
  const soon = soonByProduct(expiring).filter(e => activeIds.has(e.product_id))
  const expiryOf = new Map(soon.map(e => [e.product_id, e.expiry_date]))
  // „в магазина: N бр.“ counts all the product's units in the store, not only the expiring ones.
  const unitsIn = new Map<string, number>()
  for (const b of batches) unitsIn.set(b.product_id, (unitsIn.get(b.product_id) ?? 0) + (Number(b.quantity_remaining) || 0))
  const bySlow = new Map<string, SlowProduct>([
    ...slow.map(p => [p.product_id, p] as const),
    ...soon.map(e => [e.product_id, { product_id: e.product_id, units: unitsIn.get(e.product_id) ?? e.units, days: 0, sold: 0 }] as const),
  ])
  let picked: SlowProduct[]

  // Already picked today: the same ones, as long as they are still in the store.
  const still = first.ids.map(id => bySlow.get(id)).filter((p): p is SlowProduct => !!p)
  if (first.ids.length > 0 && still.length > 0) {
    picked = still
  } else {
    let shown: { product_id: string; day: string }[] = []
    if (first.logged) {
      const { data, error } = await db.from('sales_hints')
        .select('product_id, day').eq('store_id', storeId).gte('day', addDays(today, -90)).lt('day', today)
        .order('day', { ascending: false }).limit(1000)
      if (error) console.error('pos/hints: history', error)
      shown = data || []
    }
    picked = pickWithExpiring({ soon, slow, shown, today })
    if (first.logged && picked.length > 0 && first.ids.length === 0) {
      const rows = picked.slice(0, HINTS_PER_DAY).map((p, i) => ({ store_id: storeId, day: today, slot: i + 1, product_id: p.product_id }))
      const { error } = await db.from('sales_hints').upsert(rows, { onConflict: 'store_id,day,slot', ignoreDuplicates: true })
      if (error) console.error('pos/hints: write', error)
      // Two tills opening at the same moment: whoever wrote first wins, the other
      // shows what was written.
      const again = await readToday()
      const theirs = again.ids.map(id => bySlow.get(id)).filter((p): p is SlowProduct => !!p)
      if (theirs.length > 0) picked = theirs
    }
  }
  if (picked.length === 0) return []

  const ids = picked.map(p => p.product_id)
  const read = (cols: string) => db.from('products').select(cols).in('id', ids)
  let { data: rows, error } = await read('id, name, price, description, wp_short_description, wp_usage, sales_tip')
  if (error) {
    if (!isMissing(error, 'sales_tip')) console.error('pos/hints: products', error)
    ;({ data: rows, error } = await read('id, name, price, description, wp_short_description, wp_usage'))
  }
  if (error) throw error
  const { data: images } = await db.from('product_images').select('product_id, url').in('product_id', ids).eq('is_primary', true)
  const img = new Map<string, string>((images || []).map((i: { product_id: string; url: string }) => [i.product_id, i.url]))
  const byId = new Map<string, any>((rows || []).map((r: any) => [r.id, r]))

  return picked.flatMap(p => {
    const r = byId.get(p.product_id)
    if (!r) return []
    const tip = hintTip(r)
    return [{
      product_id: p.product_id, name: r.name, price: r.price ?? null, image_url: img.get(p.product_id) ?? null,
      units: p.units, tip: tip?.text ?? null, own_tip: !!tip?.own, expiry_date: expiryOf.get(p.product_id) ?? null,
    }]
  })
}
