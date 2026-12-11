import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { loadSuggestions } from '@/lib/ceo/suggestions-data'
import { linesText } from '@/lib/ceo/suggestions'
import { createManual } from '@/lib/ceo/manual-tasks-db'
import { readPeople } from '@/lib/ceo/reminders-db'
import { readSaleMarks } from '@/lib/ceo/store-owner-db'
import { storeOwner } from '@/lib/ceo/store-owner'
import { rpcErrorResponse } from '@/lib/rpc-error'
import { logAction } from '@/lib/audit'
import { decisionSchema } from '@/lib/ceo/suggestions-schema'

export const dynamic = 'force-dynamic'

/**
 * „Предложения“ on „Развитие“ (CEO only). GET: what Prody proposes now (computed
 * live). POST: the CEO's decision. Approving an order makes a DRAFT order (ПР)
 * that admins check and send; approving a move transfers the units and gives the
 * people of the store they leave a task to send them. Rejected lines are not
 * proposed again for 14 days. Migration 20261231_ceo_suggestions.
 */

export async function GET() {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  try {
    const admin = createAdminClient()
    const [s, stores] = await Promise.all([
      loadSuggestions(admin),
      admin.from('stores').select('id, name').order('name'),
    ])
    return NextResponse.json({ ...s, stores: stores.data ?? [] })
  } catch (e) {
    console.error('ceo suggestions failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Предложенията не се заредиха. Опитайте пак.' }, { status: 500 })
  }
}

const NO_TABLE = 'Предложенията още не са в базата: пуснете миграцията 20261231_ceo_suggestions.sql'

export async function POST(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await parseBody(request, decisionSchema)
  if (!body.ok) return body.response
  const b = body.data
  const admin = createAdminClient()

  // The decision must be kept (a rejection hides the lines for 14 days): no table, nothing done.
  const probe = await admin.from('ceo_suggestions').select('id').limit(1)
  if (probe.error) {
    if (isMissingDbObject(probe.error)) return NextResponse.json({ error: NO_TABLE }, { status: 503 })
    console.error('ceo suggestions probe failed:', JSON.stringify(probe.error))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }

  const record = async (row: Record<string, unknown>) => {
    const { error } = await admin.from('ceo_suggestions').insert({ ...row, decided_by: gate.userId })
    if (error) console.error('ceo suggestion not recorded:', JSON.stringify(error))
  }
  const units = b.lines.reduce((s, l) => s + l.qty, 0)

  if (b.decision === 'reject') {
    const lines = b.lines.map(l => ({ product_id: l.product_id, qty: l.qty }))
    const { error } = await admin.from('ceo_suggestions').insert(b.kind === 'order'
      ? { kind: 'order', decision: 'rejected', supplier_id: b.supplier_id, lines, reason: b.reason || null, decided_by: gate.userId }
      : { kind: 'transfer', decision: 'rejected', from_store_id: b.from_store_id, to_store_id: b.to_store_id, lines, reason: b.reason || null, decided_by: gate.userId })
    if (error) {
      console.error('ceo suggestion reject failed:', JSON.stringify(error))
      return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
    }
    await logAction({
      action: 'ceo_suggestion_rejected', userId: gate.userId, entityType: b.kind === 'order' ? 'supplier' : 'store',
      entityId: b.kind === 'order' ? b.supplier_id : b.from_store_id,
      details: `${b.kind === 'order' ? 'Поръчка' : 'Прехвърляне'}: ${linesText(b.lines.length, units)}${b.reason ? ` · ${b.reason}` : ''}`,
    })
    return NextResponse.json({ success: true })
  }

  if (b.kind === 'order') {
    const { data: supplier } = await admin.from('suppliers').select('id, name, is_active').eq('id', b.supplier_id).maybeSingle()
    if (!supplier || supplier.is_active === false) return NextResponse.json({ error: 'Доставчикът не е активен' }, { status: 409 })
    const { data, error } = await admin.rpc('save_supplier_order', {
      p_order_id: null,
      p_user: gate.userId,
      p_expected_updated_at: null,
      p_order: {
        supplier_id: b.supplier_id,
        notes: null,
        share_plan: false,
        items: b.lines.map(l => ({ product_id: l.product_id, quantity: l.qty, note: null, plan: l.plan.filter(p => p.planned_qty > 0) })),
      },
    })
    if (error) {
      const r = rpcErrorResponse(error, 'Черновата не можа да се направи')
      if (r.status === 500) console.error('save_supplier_order from suggestion failed:', JSON.stringify(error))
      return NextResponse.json({ error: r.error }, { status: r.status })
    }
    await record({
      kind: 'order', decision: 'approved', supplier_id: b.supplier_id, order_id: data?.id ?? null,
      lines: b.lines.map(l => ({ product_id: l.product_id, qty: l.qty, plan: l.plan })),
    })
    await logAction({
      action: 'ceo_suggestion_order', userId: gate.userId, entityType: 'supplier_order', entityId: data?.id,
      details: `${data?.number ? `ПР-${data.number}` : 'Чернова'} · ${supplier.name}: ${linesText(b.lines.length, units)}`,
    })
    return NextResponse.json({ success: true, order_id: data?.id ?? null, number: data?.number ?? null })
  }

  // Move between stores: the same transfer as „Прехвърли“, line by line.
  if (b.from_store_id === b.to_store_id) return NextResponse.json({ error: 'Същият обект' }, { status: 400 })
  const { data: stores } = await admin.from('stores').select('id, name').in('id', [b.from_store_id, b.to_store_id])
  const nameOf = (sid: string) => (stores ?? []).find((s: any) => s.id === sid)?.name ?? '—'
  const done: { product_id: string; qty: number; name?: string }[] = []
  const failed: { product_id: string; qty: number; name?: string; error: string }[] = []
  for (const l of b.lines) {
    const { error } = await admin.rpc('transfer_stock', {
      p_product_id: l.product_id, p_from_store: b.from_store_id, p_to_store: b.to_store_id,
      p_quantity: l.qty, p_user: gate.userId, p_notes: 'Предложение на Prody, одобрено от CEO',
    })
    if (error) {
      const r = rpcErrorResponse(error, 'Не мина')
      if (r.status === 500) console.error('transfer_stock from suggestion failed:', JSON.stringify(error))
      failed.push({ ...l, error: r.error })
    } else done.push(l)
  }
  if (done.length === 0) {
    return NextResponse.json({ error: failed[0]?.error ?? 'Нищо не се прехвърли', failed }, { status: 409 })
  }

  // A task for whoever works in the store the goods leave.
  let task: { id: string; name: string } | null = null
  try {
    const now = Date.now()
    const [people, sales] = await Promise.all([readPeople(admin), readSaleMarks(admin, [b.from_store_id], now)])
    const owner = storeOwner(b.from_store_id, people, sales, now)
    if (owner) {
      const doneUnits = done.reduce((s, l) => s + l.qty, 0)
      task = await createManual(admin, {
        title: `Изпратете към ${nameOf(b.to_store_id)}: ${linesText(done.length, doneUnits)}`,
        note: done.map(l => `${l.name ?? 'Продукт'} — ${l.qty} бр.`).join('\n').slice(0, 2000),
        assigneeId: owner.id, estimateHours: null, dueAt: null,
      }, gate.userId, now)
    }
  } catch (e) {
    console.error('suggestion transfer task failed:', e instanceof Error ? e.message : JSON.stringify(e))
  }

  await record({
    kind: 'transfer', decision: 'approved', from_store_id: b.from_store_id, to_store_id: b.to_store_id,
    lines: done.map(l => ({ product_id: l.product_id, qty: l.qty })), task_id: task?.id ?? null,
    failed: failed.length ? failed.map(f => ({ product_id: f.product_id, qty: f.qty, error: f.error })) : null,
  })
  await logAction({
    action: 'ceo_suggestion_transfer', userId: gate.userId, entityType: 'store', entityId: b.from_store_id,
    details: `${nameOf(b.from_store_id)} → ${nameOf(b.to_store_id)}: ${linesText(done.length, done.reduce((s, l) => s + l.qty, 0))}`
      + (failed.length ? ` · не минаха ${failed.length}` : '') + (task ? ` · задача за ${task.name}` : ''),
  })
  return NextResponse.json({ success: true, moved: done.length, failed, task_for: task?.name ?? null })
}
