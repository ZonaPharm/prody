import { fetchAll } from '@/lib/fetch-all'
import { logAction } from '@/lib/audit'
import { batchSetStockStatus, isWooConfigured, listShopStock } from '@/lib/woocommerce'
import { DEFAULT_RESERVE, planShopStock, summaryText, type LinkedProduct, type ShopStockPlan } from './plan'

/**
 * The glue behind „Наличности към сайта“: read Prody and the shop, build the
 * plan (plan.ts), and — only when asked — send the changes.
 *
 * Two callers send: the „Изпрати“ button (kind 'manual') and the cron route
 * (kind 'auto', only while auto_enabled). Both go through runShopStockPush, so
 * the log line and the „последно“ record are the same either way.
 */

export type ShopStockSettings = {
  auto_enabled: boolean
  reserve: number
  last_run_at: string | null
  last_run_kind: 'manual' | 'auto' | null
  last_result: RunResult | null
}

export type RunResult = {
  to_instock: number
  to_outofstock: number
  failed: number
  errors: { id: number; name: string; error: string }[]
}

/** null before the migration (the table does not exist yet). */
export async function loadShopStockSettings(admin: any): Promise<ShopStockSettings | null> {
  const { data, error } = await (admin.from('shop_stock_settings') as any)
    .select('auto_enabled, reserve, last_run_at, last_run_kind, last_result')
    .eq('id', 1)
    .maybeSingle()
  if (error || !data) return null
  return {
    auto_enabled: !!data.auto_enabled,
    reserve: typeof data.reserve === 'number' ? data.reserve : DEFAULT_RESERVE,
    last_run_at: data.last_run_at ?? null,
    last_run_kind: data.last_run_kind ?? null,
    last_result: data.last_result ?? null,
  }
}

/** Prody products on the shop, with what the Office has free for each. */
export async function loadLinkedProducts(admin: any): Promise<LinkedProduct[]> {
  const products = await fetchAll<any>(() => (admin.from('products') as any)
    .select('id, name, wp_product_id')
    .not('wp_product_id', 'is', null)
    .order('id'))
  if (products.length === 0) return []

  // The ids go in the RPC's POST body, not the URL, and there are as many rows
  // back as products on the shop (well under PostgREST's 1000).
  const { data: free, error } = await admin.rpc('office_free_stock', { p_product_ids: products.map((p: any) => p.id) })
  if (error) throw new Error(`office_free_stock: ${error.message || JSON.stringify(error)}`)
  const freeById = new Map<string, number>((free || []).map((f: any) => [f.product_id, Number(f.free) || 0]))

  return products.map((p: any) => ({
    id: p.id,
    name: p.name,
    wp_product_id: Number(p.wp_product_id),
    free: freeById.get(p.id) ?? 0,
  }))
}

export async function buildShopStockPlan(admin: any, reserve: number): Promise<ShopStockPlan> {
  const [linked, shop] = await Promise.all([loadLinkedProducts(admin), listShopStock()])
  return planShopStock(linked, shop, reserve)
}

export type PushOutcome =
  | { ok: false; reason: 'not_configured' | 'not_ready' | 'auto_off' }
  | { ok: true; plan: ShopStockPlan; result: RunResult; summary: string }

/**
 * Builds a fresh plan and sends its changes. Fresh on purpose: the preview the
 * person looked at may be minutes old, and sending an old status would undo a
 * sale or a delivery since. The outcome says what was actually sent.
 */
export async function runShopStockPush(
  admin: any,
  opts: { kind: 'manual' | 'auto'; userId?: string; userName?: string },
): Promise<PushOutcome> {
  if (!isWooConfigured()) return { ok: false, reason: 'not_configured' }
  const settings = await loadShopStockSettings(admin)
  if (!settings) return { ok: false, reason: 'not_ready' }
  if (opts.kind === 'auto' && !settings.auto_enabled) return { ok: false, reason: 'auto_off' }

  const plan = await buildShopStockPlan(admin, settings.reserve)
  const batch = plan.changes.length > 0 ? await batchSetStockStatus(plan.changes) : { ok: [], failed: [] }

  const okIds = new Set(batch.ok)
  const nameOf = new Map(plan.rows.map(r => [r.wp_product_id, r.name]))
  const result: RunResult = {
    to_instock: plan.changes.filter(c => okIds.has(c.id) && c.stock_status === 'instock').length,
    to_outofstock: plan.changes.filter(c => okIds.has(c.id) && c.stock_status === 'outofstock').length,
    failed: batch.failed.length,
    errors: batch.failed.slice(0, 20).map(f => ({ id: f.id, name: nameOf.get(f.id) || `#${f.id}`, error: f.error.slice(0, 200) })),
  }
  const summary = summaryText(result)

  const { error: saveErr } = await (admin.from('shop_stock_settings') as any)
    .update({ last_run_at: new Date().toISOString(), last_run_kind: opts.kind, last_result: result })
    .eq('id', 1)
  if (saveErr) console.error('shop stock: last run not saved:', JSON.stringify(saveErr))

  // A run with nothing to send writes no log line: the automatic one runs every
  // half hour and would bury everything else in „Логове“.
  if (opts.kind === 'manual' || plan.changes.length > 0) {
    const changed = plan.changes.filter(c => okIds.has(c.id))
    const names = changed.slice(0, 15).map(c => `${nameOf.get(c.id)} → ${c.stock_status === 'instock' ? 'Наличен' : 'Изчерпан'}`)
    await logAction({
      action: 'shop_stock_push',
      userId: opts.userId,
      userName: opts.userName || (opts.kind === 'auto' ? 'Автоматично' : undefined),
      details: `Наличности към сайта (${opts.kind === 'auto' ? 'автоматично' : 'ръчно'}): ${summary}`
        + (names.length ? `. ${names.join('; ')}${changed.length > names.length ? ` и още ${changed.length - names.length}` : ''}` : ''),
      metadata: { kind: opts.kind, reserve: plan.reserve, changes: plan.changes, failed: batch.failed },
      status: batch.failed.length ? 'failed' : 'success',
    })
  }

  return { ok: true, plan, result, summary }
}
