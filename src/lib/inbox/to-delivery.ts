/**
 * „Направи доставка“: a draft delivery from a read document, only when a person
 * presses the button (Prody rule: AI never writes without a human confirm).
 *
 * With an order (ПР) the draft is the order's own (supplier_order_to_delivery,
 * so the order's distribution to the stores comes along), then its lines take
 * the document's quantities and prices; ordered products not on the document
 * are left out. Without an order it is a new draft. Either way it is a DRAFT:
 * the person still checks it and presses „Запиши и приеми“ in Доставки.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAction } from '@/lib/audit'
import { formatDeliveryNumber } from '@/lib/deliveries/format'
import { docKey, cleanEik, DELIVERY_KINDS, DOC_KIND_LABEL, type DocKind, type StoredResult } from './types'
import { deliverySummary } from './summary'

type Db = SupabaseClient<any, any, any>

export const toDeliverySchema = z.object({
  supplier_id: z.guid('Изберете доставчик'),
  order_id: z.guid().nullable().optional(),
  document_number: z.string().trim().max(100).nullable().optional(),
  remember_sender: z.boolean().optional().default(false),
  lines: z.array(z.object({
    index: z.number().int().min(0).max(1000),
    product_id: z.guid('Всеки ред трябва да има продукт'),
    quantity: z.number().int('Бройката е цяло число').min(1, 'Бройката е поне 1').max(1_000_000),
    unit_cost: z.number().min(0, 'Цената не може да е отрицателна').max(1_000_000),
  })).min(1, 'Няма нито един ред за доставката').max(500),
})
export type ToDeliveryInput = z.infer<typeof toDeliverySchema>

export type Actor = { id: string; name: string }

function dateOrNull(v: string | null | undefined): string | null {
  const t = String(v ?? '').trim()
  return /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(t) && !Number.isNaN(Date.parse(t)) ? t : null
}

export function rpcText(error: any, fallback: string): string {
  const msg = error?.message as string | undefined
  return msg && /[а-яА-Я]/.test(msg) ? msg : fallback
}

type Item = {
  id: string | null
  product_id: string
  supplier_id: string | null
  doc_number: string | null
  pack_size: number
  quantity: number
  unit_cost: number
  lot_number?: string | null
  expiry_date?: string | null
  needs_label: null
  plan: { store_id: string; planned_qty: number }[]
}

/**
 * Merges the document's lines into the order's draft lines: same product → the
 * document's quantity and price (plan kept); ordered but not on the document →
 * out; on the document but not ordered → a new line.
 */
export function mergeLines(base: Item[], lines: { product_id: string; quantity: number; unit_cost: number; lot?: string | null; expiry?: string | null }[], supplierId: string, docNumber: string | null): Item[] {
  const pool = [...base]
  const out: Item[] = []
  for (const l of lines) {
    const at = pool.findIndex(b => b.product_id === l.product_id)
    const extra = {
      ...(l.lot ? { lot_number: l.lot.slice(0, 60) } : {}),
      ...(dateOrNull(l.expiry) ? { expiry_date: dateOrNull(l.expiry) } : {}),
    }
    if (at >= 0) {
      const b = pool.splice(at, 1)[0]
      out.push({ ...b, supplier_id: supplierId, doc_number: docNumber, quantity: l.quantity, unit_cost: l.unit_cost, needs_label: null, ...extra })
    } else {
      out.push({ id: null, product_id: l.product_id, supplier_id: supplierId, doc_number: docNumber, pack_size: 1, quantity: l.quantity, unit_cost: l.unit_cost, needs_label: null, plan: [], ...extra })
    }
  }
  return out
}

export async function documentToDelivery(db: Db, actor: Actor, documentId: string, input: ToDeliveryInput):
  Promise<{ ok: true; deliveryId: string; orderNumber: number | null; madeOrder: boolean; text: string; summary: string[] } | { ok: false; error: string; status?: number }> {
  const { data: row } = await (db.from('inbox_documents') as any)
    .select('*, message:inbox_messages(id, from_email)').eq('id', documentId).maybeSingle()
  if (!row) return { ok: false, error: 'Документът не е намерен.', status: 404 }
  if (row.status === 'done') return { ok: false, error: 'От този документ вече е направена доставка или е отбелязан като готов.', status: 409 }
  if (row.status !== 'read' || !row.result) return { ok: false, error: 'Документът още не е прочетен.', status: 409 }
  const result = row.result as StoredResult
  // Only a document where we receive the goods becomes a delivery.
  const dir = result.direction?.value
  if (dir === 'out' || dir === 'internal') return { ok: false, error: 'Този документ не е за получена стока (изходящ или между нашите фирми): от него не се прави доставка.', status: 409 }
  if (dir === 'unknown') return { ok: false, error: 'Първо изберете посоката: получаваме ли стоката, или ние я продаваме.', status: 409 }
  if (!(DELIVERY_KINDS as readonly string[]).includes(result.doc.kind)) return { ok: false, error: 'От този вид документ не се прави доставка (само от фактура, стокова разписка или приемо-предавателен протокол). Сменете вида, ако е разчетен грешно.', status: 409 }
  const docLines = result.doc.lines
  if (input.lines.some(l => l.index >= docLines.length)) return { ok: false, error: 'Ред, който го няма в документа.', status: 400 }

  const { data: supplier } = await (db.from('suppliers') as any).select('id, name, eik').eq('id', input.supplier_id).maybeSingle()
  if (!supplier) return { ok: false, error: 'Доставчикът не е намерен.', status: 400 }

  const docNumber = (input.document_number ?? result.doc.number ?? '').trim() || null
  const lines = input.lines.map(l => ({ ...l, lot: docLines[l.index]?.lot ?? null, expiry: docLines[l.index]?.expiry ?? null }))

  let deliveryId: string
  let orderNumber: number | null = null
  // No order (ПР) for this document: Prody makes one with the document's products
  // (Владимир 11.12), marked as ordered by phone, so the delivery comes from it.
  let orderId: string | null = input.order_id ?? null
  let madeOrder = false
  if (!orderId) {
    const made = await makeOrderFromDocument(db, actor, supplier.id, lines, `От ${DOC_KIND_LABEL[result.doc.kind as DocKind] ?? 'документ'}${docNumber ? ' № ' + docNumber : ''} (входящ документ по пощата)`)
    if (!made.ok) return made
    orderId = made.id
    madeOrder = true
  }
  {
    const { data: order } = await (db.from('supplier_orders') as any)
      .select('id, number, status, supplier_id, delivery_id').eq('id', orderId).maybeSingle()
    if (!order || order.supplier_id !== supplier.id) return { ok: false, error: 'Поръчката не е на този доставчик.', status: 400 }
    orderNumber = order.number
    if (order.delivery_id) {
      const { data: other } = await (db.from('inbox_documents') as any)
        .select('doc_number').eq('delivery_id', order.delivery_id).neq('id', documentId).limit(1)
      if (other?.length) {
        return { ok: false, error: `Доставката по тази поръчка вече е попълнена от документ ${other[0].doc_number ?? ''}. Изберете „няма“ (Prody прави нова поръчка) или поправете доставката в Доставки.`, status: 409 }
      }
    }
    const made = await (db as any).rpc('supplier_order_to_delivery', { p_order_id: order.id, p_user: actor.id })
    if (made.error) {
      if (madeOrder) await (db as any).rpc('cancel_supplier_order', { p_order_id: order.id, p_user: actor.id, p_reason: 'Доставката от входящия документ не стана' })
      return { ok: false, error: rpcText(made.error, 'Доставката от поръчката не можа да се направи.') }
    }
    deliveryId = made.data.delivery_id
    const { data: delivery } = await (db.from('deliveries') as any)
      .select('id, status, number, order_ref, notes, updated_at, items:delivery_items(id, product_id, supplier_id, doc_number, pack_size, quantity, unit_cost, sort_order, plan:delivery_item_plan(store_id, planned_qty))')
      .eq('id', deliveryId).single()
    if (delivery.status !== 'draft') {
      return { ok: false, error: `Поръчката вече е приета като доставка ${formatDeliveryNumber(delivery.number)}. Махнете поръчката и направете нова доставка, или поправете тази в Доставки.`, status: 409 }
    }
    const base: Item[] = (delivery.items ?? []).sort((a: any, b: any) => a.sort_order - b.sort_order).map((i: any) => ({
      id: i.id, product_id: i.product_id, supplier_id: i.supplier_id, doc_number: i.doc_number, pack_size: i.pack_size,
      quantity: i.quantity, unit_cost: Number(i.unit_cost), needs_label: null,
      plan: (i.plan ?? []).map((p: any) => ({ store_id: p.store_id, planned_qty: p.planned_qty })),
    }))
    const { error } = await (db as any).rpc('save_delivery_draft', {
      p_delivery_id: deliveryId, p_user: actor.id, p_expected_updated_at: delivery.updated_at,
      p_draft: { order_ref: delivery.order_ref, notes: delivery.notes, items: mergeLines(base, lines, supplier.id, docNumber) },
    })
    if (error) return { ok: false, error: rpcText(error, 'Черновата на доставката не можа да се попълни от документа.') }
  }

  const now = new Date().toISOString()
  await (db.from('inbox_documents') as any).update({
    status: 'done', delivery_id: deliveryId, supplier_id: supplier.id, supplier_order_id: orderId,
    doc_number: docNumber, done_by: actor.id, done_at: now,
  }).eq('id', documentId)

  // Learn: this supplier's line → this product, for the next document.
  const links = new Map<string, string>()
  for (const l of input.lines) for (const k of docKey(docLines[l.index])) links.set(k, l.product_id)
  if (links.size) {
    await (db.from('inbox_product_links') as any).upsert(
      [...links].map(([doc_key, product_id]) => ({ supplier_id: supplier.id, doc_key: doc_key.slice(0, 300), product_id, updated_by: actor.id, updated_at: now })),
      { onConflict: 'supplier_id,doc_key' },
    )
  }
  // The supplier's ЕИК, if Prody did not have it and no other supplier has it.
  const eik = cleanEik(result.doc.supplier.eik) ?? cleanEik(result.doc.supplier.vat_number)
  if (eik && !supplier.eik) {
    const { data: other } = await (db.from('suppliers') as any).select('id').eq('eik', eik).limit(1)
    if (!other?.length) await (db.from('suppliers') as any).update({ eik }).eq('id', supplier.id)
  }
  // The checked lines become the example for this supplier's next document.
  const example = {
    kind: result.doc.kind,
    lines: input.lines.slice(0, 6).map(l => ({ name: docLines[l.index].name.slice(0, 200), code: docLines[l.index].code, quantity: l.quantity, unit_cost: l.unit_cost })),
  }
  await (db.from('inbox_supplier_hints') as any).upsert({ supplier_id: supplier.id, example, updated_by: actor.id, updated_at: now }, { onConflict: 'supplier_id' })

  const message = Array.isArray(row.message) ? row.message[0] : row.message
  if (input.remember_sender && message?.from_email) {
    await (db.from('inbox_senders') as any).upsert({ email: message.from_email, supplier_id: supplier.id, added_by: actor.id }, { onConflict: 'email' })
  }
  await closeMessageIfDone(db, row.message_id, actor.id)

  // „Какво ще стане“, from the lines as saved, into the Дневник.
  const ids = [...new Set(input.lines.map(l => l.product_id))]
  const { data: prods } = await (db.from('products') as any).select('id, name, cost_price').in('id', ids)
  const byId = new Map<string, any>((prods ?? []).map((p: any) => [p.id, p]))
  const summary = deliverySummary({
    supplierName: supplier.name, orderNumber, madeOrder,
    lines: input.lines.map(l => {
      const p = byId.get(l.product_id)
      return { name: p?.name ?? docLines[l.index].name, quantity: l.quantity, unit_cost: l.unit_cost, last_cost: p?.cost_price != null ? Number(p.cost_price) : null }
    }),
    skipped: Math.max(0, docLines.length - input.lines.length),
  })

  await logAction({
    action: 'delivery_draft_from_inbox', userId: actor.id, userName: actor.name, entityType: 'delivery', entityId: deliveryId,
    details: `${input.lines.length} реда, ${supplier.name}${docNumber ? ', док. ' + docNumber : ''}${orderNumber != null ? `, ПР-${String(orderNumber).padStart(6, '0')}` : ''}. ${summary.join(' ')}`.slice(0, 2000),
    metadata: { via: 'inbox', inbox_document_id: documentId, supplier_order_id: orderId, made_order: madeOrder, summary },
  })
  return { ok: true, deliveryId, orderNumber, madeOrder, text: 'Черновата на доставката е готова. Проверете разпределението и натиснете „Запиши и приеми“.', summary }
}

/**
 * A supplier order (ПР) from the document's lines: one line per product (same
 * product twice → added up), sent „по телефона“ so a delivery can come from it.
 */
export async function makeOrderFromDocument(db: Db, actor: Actor, supplierId: string, lines: { product_id: string; quantity: number }[], note: string):
  Promise<{ ok: true; id: string; number: number } | { ok: false; error: string; status?: number }> {
  const qty = new Map<string, number>()
  for (const l of lines) qty.set(l.product_id, (qty.get(l.product_id) ?? 0) + l.quantity)
  const saved = await (db as any).rpc('save_supplier_order', {
    p_order_id: null, p_user: actor.id, p_expected_updated_at: null,
    p_order: { supplier_id: supplierId, notes: note.slice(0, 2000), share_plan: false, items: [...qty].map(([product_id, quantity]) => ({ product_id, quantity, plan: [] })) },
  })
  if (saved.error) return { ok: false, error: rpcText(saved.error, 'Поръчката от документа не можа да се направи.') }
  const sent = await (db as any).rpc('send_supplier_order', { p_order_id: saved.data.id, p_user: actor.id, p_via: 'manual', p_to: null })
  if (sent.error) {
    await (db as any).rpc('cancel_supplier_order', { p_order_id: saved.data.id, p_user: actor.id, p_reason: 'Поръчката от входящия документ не стана' })
    return { ok: false, error: rpcText(sent.error, 'Поръчката от документа не можа да се отбележи като направена.') }
  }
  return { ok: true, id: saved.data.id, number: saved.data.number }
}

/** A message whose documents are all done or skipped is done. */
export async function closeMessageIfDone(db: Db, messageId: string, userId: string) {
  const { data: docs } = await (db.from('inbox_documents') as any).select('status').eq('message_id', messageId)
  if ((docs ?? []).every((d: any) => d.status === 'done' || d.status === 'skipped')) {
    await (db.from('inbox_messages') as any).update({ status: 'done', handled_by: userId, handled_at: new Date().toISOString() }).eq('id', messageId).in('status', ['new', 'held'])
  }
}
