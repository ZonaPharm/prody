/**
 * Outgoing document → „Изписване към клиент“ (Владимир 11.12). Only after a person's
 * button (his choice: one button after „Какво ще стане“). The goods leave Офис or an
 * external storage (Телекомплект); a shortfall there is first brought from Офис, all in
 * one transaction (inbox_dispatch). Not a sale: the till, turnover and plans stay.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAction } from '@/lib/audit'
import { fetchByIds } from '@/lib/fetch-all'
import { rpcText, type Actor } from './to-delivery'
import { DELIVERY_KINDS, type StoredResult } from './types'

type Db = SupabaseClient<any, any, any>

export const dispatchSchema = z.object({
  store_id: z.guid('Изберете склада, от който излиза стоката'),
  client: z.string().trim().min(1, 'Напишете клиента').max(200),
  invoice: z.string().trim().max(100).nullable().optional(),
  topup: z.boolean().optional().default(true),
  lines: z.array(z.object({
    index: z.number().int().min(0).max(1000),
    product_id: z.guid('Всеки ред трябва да има продукт'),
    quantity: z.number().int('Бройката е цяло число').min(1, 'Бройката е поне 1').max(1_000_000),
    unit_price: z.number().min(0).max(1_000_000).nullable(),
  })).min(1, 'Няма нито един ред за изписване').max(500),
})
export type DispatchInput = z.infer<typeof dispatchSchema>

export { dispatchPlan, dispatchSummary, type DispatchStore, type PlanLine } from './dispatch-plan'
import { dispatchPlan, dispatchSummary, type DispatchStore } from './dispatch-plan'

/** Office (is_warehouse) and external storages: where a client dispatch can come from. */
export async function dispatchStores(db: Db): Promise<DispatchStore[]> {
  const { data, error } = await (db.from('stores') as any).select('*').eq('is_active', true).order('name')
  if (error) return []
  return (data ?? [])
    .filter((s: any) => s.is_warehouse || s.is_external_storage)
    .map((s: any) => ({ id: s.id, name: s.name, office: !!s.is_warehouse }))
    .sort((a: DispatchStore, b: DispatchStore) => Number(b.office) - Number(a.office) || a.name.localeCompare(b.name, 'bg'))
}

/** Units per product per store, for these stores. */
export async function stockAt(db: Db, productIds: string[], storeIds: string[]): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {}
  if (!productIds.length || !storeIds.length) return out
  const rows = await fetchByIds<{ product_id: string; store_id: string; quantity_remaining: number }>(
    c => (db.from('stock_batches') as any).select('product_id, store_id, quantity_remaining').in('product_id', c).in('store_id', storeIds).gt('quantity_remaining', 0),
    [...new Set(productIds)],
  )
  for (const r of rows) {
    const p = (out[r.product_id] ??= {})
    p[r.store_id] = (p[r.store_id] ?? 0) + r.quantity_remaining
  }
  return out
}

/**
 * Is „Изписване към клиент“ from documents switched on in this database? It needs
 * client_dispatches (PR #89, 20261226) and inbox_dispatch (20261228). Production
 * got the documents before them, so until then the form says so instead of failing.
 */
export async function dispatchReady(db: Db): Promise<boolean> {
  const [a, b] = await Promise.all([
    (db.from('client_dispatches') as any).select('id').limit(1),
    (db.from('inbox_documents') as any).select('client_dispatch_id').limit(1),
  ])
  return !a.error && !b.error
}

/** The store this client took from last time (remembered by name). */
export async function rememberedStore(db: Db, client: string | null): Promise<string | null> {
  if (!client?.trim()) return null
  const { data, error } = await (db.from('client_dispatches') as any)
    .select('store_id').ilike('client_name', client.trim().replace(/[%_]/g, '')).is('cancelled_at', null)
    .order('created_at', { ascending: false }).limit(1)
  return error ? null : data?.[0]?.store_id ?? null
}

export async function documentToDispatch(db: Db, actor: Actor, documentId: string, input: DispatchInput):
  Promise<{ ok: true; dispatchId: string; number: number; summary: string[] } | { ok: false; error: string; status?: number }> {
  const { data: row } = await (db.from('inbox_documents') as any).select('id, status, result, doc_number').eq('id', documentId).maybeSingle()
  if (!row) return { ok: false, error: 'Документът не е намерен.', status: 404 }
  if (row.status === 'done') return { ok: false, error: 'Документът вече е обработен.', status: 409 }
  if (row.status !== 'read' || !row.result) return { ok: false, error: 'Документът още не е прочетен.', status: 409 }
  const result = row.result as StoredResult
  if (result.direction?.value !== 'out') return { ok: false, error: 'Изписване към клиент се прави само от изходящ документ (ние продаваме).', status: 409 }
  if (!(DELIVERY_KINDS as readonly string[]).includes(result.doc.kind)) return { ok: false, error: 'От този вид документ стока не излиза (само фактура, стокова разписка или протокол).', status: 409 }
  if (input.lines.some(l => l.index >= result.doc.lines.length)) return { ok: false, error: 'Ред, който го няма в документа.', status: 400 }

  const stores = await dispatchStores(db)
  const store = stores.find(s => s.id === input.store_id)
  if (!store) return { ok: false, error: 'Изписване става само от Офиса или от външен склад.', status: 400 }
  const office = stores.find(s => s.office) ?? null
  const topupFrom = input.topup && office && office.id !== store.id ? office.id : null

  // The plan before: for the summary in the Дневник (the database checks it again).
  const ids = input.lines.map(l => l.product_id)
  const { data: prods } = await (db.from('products') as any).select('id, name').in('id', [...new Set(ids)])
  const names = new Map<string, string>((prods ?? []).map((p: any) => [p.id, p.name]))
  const stock = await stockAt(db, ids, [store.id, ...(office ? [office.id] : [])])
  const plan = dispatchPlan(input.lines.map(l => ({ product_id: l.product_id, name: names.get(l.product_id) ?? result.doc.lines[l.index].name, quantity: l.quantity })), stock, store.id, office?.id ?? null, !!topupFrom)
  const missing = plan.filter(p => p.missing > 0)
  if (missing.length) return { ok: false, error: `Не стига: ${missing.map(p => `${p.name} (липсват ${p.missing} бр.)`).join('; ')}.`, status: 409 }

  const { data, error } = await (db as any).rpc('inbox_dispatch', {
    p_user: actor.id, p_document: documentId, p_store: store.id, p_client: input.client, p_invoice: input.invoice ?? result.doc.number ?? null,
    p_lines: input.lines.map(l => ({ product_id: l.product_id, qty: l.quantity, unit_price: l.unit_price })), p_topup_from: topupFrom,
  })
  if (error) return { ok: false, error: rpcText(error, 'Изписването не стана. Нищо не е променено.') }

  const summary = dispatchSummary({ client: input.client, storeName: store.name, officeName: office?.name ?? null, plan })
  const number = data.number as number
  await logAction({
    action: 'inbox_client_dispatch', userId: actor.id, userName: actor.name, entityType: 'client_dispatch', entityId: data.dispatch_id,
    details: `И-${String(number).padStart(6, '0')} към ${input.client}${row.doc_number ? ', док. ' + row.doc_number : ''}. ${summary.join(' ')}`.slice(0, 2000),
    metadata: { via: 'inbox', inbox_document_id: documentId, store_id: store.id, topups: data.topups, summary },
  })
  const { data: doc } = await (db.from('inbox_documents') as any).select('message_id').eq('id', documentId).maybeSingle()
  if (doc?.message_id) {
    const { closeMessageIfDone } = await import('./to-delivery')
    await closeMessageIfDone(db, doc.message_id, actor.id)
  }
  return { ok: true, dispatchId: data.dispatch_id, number, summary }
}
