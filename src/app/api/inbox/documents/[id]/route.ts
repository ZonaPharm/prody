import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid, parseBody } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'
import { evaluate, rereadDocument } from '@/lib/inbox/service'
import { closeMessageIfDone } from '@/lib/inbox/to-delivery'
import { DOC_KINDS } from '@/lib/inbox/types'
import { doneSummary } from '@/lib/inbox/summary'
import { withoutPayment } from '@/lib/inbox/payment'
import { isCeo } from '@/lib/roles'

export const maxDuration = 300

const schema = z.discriminatedUnion('action', [
  // Read again (also a document that failed); as_image: send the PDF pages as pictures.
  z.object({ action: z.literal('reread'), as_image: z.boolean().optional() }),
  // Match again with the supplier and/or order a person picked.
  z.object({ action: z.literal('match'), supplier_id: z.guid().nullable(), order_id: z.guid().nullable() }),
  // Nothing to do in Prody (a protocol for the file, a credit note): done without a delivery.
  z.object({ action: z.literal('done') }),
  // Which way the goods go, set by a person (Prody found it wrong or could not tell).
  z.object({ action: z.literal('direction'), value: z.enum(['in', 'out', 'internal']) }),
  // The kind of document, set by a person: it decides what Prody does with it.
  z.object({ action: z.literal('kind'), value: z.enum(DOC_KINDS) }),
  z.object({ action: z.literal('reopen') }),
  // Paid (Prody does not see the bank), or back to not paid.
  z.object({ action: z.literal('paid'), value: z.boolean() }),
])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const db = createAdminClient()
  const { data: row } = await (db.from('inbox_documents') as any)
    .select('id, status, result, message_id, doc_number, message:inbox_messages(from_email)').eq('id', id).maybeSingle()
  if (!row) return NextResponse.json({ error: 'Документът не е намерен' }, { status: 404 })
  const a = body.data
  // Paid or not is the CEO's only; others get the result without it.
  const { data: me } = await (db.from('users') as any).select('role, roles').eq('id', gate.user.id).maybeSingle()
  const ceo = isCeo(me)
  const shown = (r: any) => (ceo ? r : withoutPayment(r))

  if (a.action === 'reread') {
    const r = await rereadDocument(db, id, { asImage: a.as_image })
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 })
  }

  if (a.action === 'match') {
    if (row.status !== 'read' || !row.result) return NextResponse.json({ error: 'Документът още не е прочетен' }, { status: 409 })
    const message = Array.isArray(row.message) ? row.message[0] : row.message
    const person = row.result.direction?.by === 'person' ? row.result.direction.value : null
    const result = await evaluate(db, row.result.doc, { documentId: id, senderEmail: message?.from_email ?? null, supplierId: a.supplier_id, orderId: a.order_id, direction: person, keep: row.result })
    await (db.from('inbox_documents') as any).update({
      result, supplier_id: result.match.supplier?.id ?? null, supplier_order_id: result.match.order?.id ?? null,
    }).eq('id', id)
    return NextResponse.json({ ok: true, result: shown(result) })
  }

  if (a.action === 'direction') {
    if (row.status !== 'read' || !row.result) return NextResponse.json({ error: 'Документът още не е прочетен' }, { status: 409 })
    const message = Array.isArray(row.message) ? row.message[0] : row.message
    const result = await evaluate(db, row.result.doc, { documentId: id, senderEmail: message?.from_email ?? null, direction: a.value, keep: row.result })
    await (db.from('inbox_documents') as any).update({
      result, supplier_id: result.match.supplier?.id ?? null, supplier_order_id: result.match.order?.id ?? null,
    }).eq('id', id)
    await logAction({ action: 'inbox_direction_set', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_document', entityId: id, details: `${row.doc_number ?? ''} → ${a.value}` })
    return NextResponse.json({ ok: true, result: shown(result) })
  }

  if (a.action === 'kind') {
    if (row.status !== 'read' || !row.result) return NextResponse.json({ error: 'Документът още не е прочетен' }, { status: 409 })
    const message = Array.isArray(row.message) ? row.message[0] : row.message
    const person = row.result.direction?.by === 'person' ? row.result.direction.value : null
    const result = await evaluate(db, { ...row.result.doc, kind: a.value }, {
      documentId: id, senderEmail: message?.from_email ?? null,
      supplierId: row.result.match?.supplier?.id ?? null, orderId: row.result.match?.order?.id ?? null, direction: person,
      keep: { source: row.result.source, kind_by: 'person' },
    })
    await (db.from('inbox_documents') as any).update({
      result, doc_kind: a.value, supplier_id: result.match.supplier?.id ?? null, supplier_order_id: result.match.order?.id ?? null,
    }).eq('id', id)
    await logAction({ action: 'inbox_kind_set', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_document', entityId: id, details: `${row.doc_number ?? ''} → ${a.value}` })
    return NextResponse.json({ ok: true, result: shown(result) })
  }

  if (a.action === 'done') {
    if (row.status === 'done') return NextResponse.json({ ok: true })
    if (row.status === 'reading') return NextResponse.json({ error: 'Документът се чете в момента' }, { status: 409 })
    await (db.from('inbox_documents') as any).update({ status: 'done', done_by: gate.user.id, done_at: new Date().toISOString() }).eq('id', id)
    await closeMessageIfDone(db, row.message_id, gate.user.id)
    const summary = row.result?.doc ? doneSummary(row.result.doc.kind, row.result.direction?.value ?? 'unknown') : ['Документът не е разчетен.', 'Наличностите и продажбите не се променят.']
    await logAction({
      action: 'inbox_document_done', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_document', entityId: id,
      details: `${row.doc_number ?? ''} ${summary.join(' ')}`.trim().slice(0, 2000), metadata: { summary },
    })
    return NextResponse.json({ ok: true, summary })
  }

  if (a.action === 'paid') {
    if (!ceo) return NextResponse.json({ error: 'Плащането отбелязва само CEO.' }, { status: 403 })
    const { error } = await (db.from('inbox_documents') as any)
      .update(a.value ? { paid_at: new Date().toISOString(), paid_by: gate.user.id } : { paid_at: null, paid_by: null }).eq('id', id)
    if (error) return NextResponse.json({ error: 'Плащането не можа да се запише (миграция 20261227_inbox_payment?)' }, { status: 409 })
    await logAction({ action: 'inbox_paid_set', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_document', entityId: id, details: row.doc_number ?? '', metadata: { paid: a.value } })
    return NextResponse.json({ ok: true })
  }

  // reopen: a document marked done by mistake (not one made into a delivery).
  const { data } = await (db.from('inbox_documents') as any)
    .update({ status: row.result ? 'read' : 'waiting', done_by: null, done_at: null })
    .eq('id', id).eq('status', 'done').is('delivery_id', null).select('id')
  if (!data?.length) return NextResponse.json({ error: 'От този документ вече е направена доставка' }, { status: 409 })
  await (db.from('inbox_messages') as any).update({ status: 'new', handled_by: null, handled_at: null }).eq('id', row.message_id).eq('status', 'done')
  return NextResponse.json({ ok: true })
}
