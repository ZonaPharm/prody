import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { loadSuggestions } from '@/lib/ceo/suggestions-data'
import { linesText } from '@/lib/ceo/suggestions'
import { formatPickupNumber, proposePickupTrip } from '@/lib/pickups/pickups'
import { readDrivers, readOpenTrips, readRecentPickups } from '@/lib/pickups/pickups-data'
import { sofiaToday } from '@/lib/date-utils'
import { rpcErrorResponse } from '@/lib/rpc-error'
import { logAction } from '@/lib/audit'
import { decisionSchema } from '@/lib/ceo/suggestions-schema'

export const dynamic = 'force-dynamic'

/**
 * „Предложения“ on „Развитие“ (CEO only). GET: what Prody proposes now (computed
 * live). POST: the CEO's decision. Approving an order makes a DRAFT order (ПР)
 * that admins check and send; approving a move starts a „Вземане“ (store A sets aside, the
 * driver takes to Офис, Офис puts it in a shipment for B), each step a task. Rejected lines are not
 * proposed again for 14 days. Migration 20261231_ceo_suggestions.
 */

export async function GET() {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  try {
    const admin = createAdminClient() as any
    const [s, stores, trips, drivers, pickups] = await Promise.all([
      loadSuggestions(admin),
      admin.from('stores').select('id, name').order('name'),
      readOpenTrips(admin).catch(() => []),
      readDrivers(admin).catch(() => []),
      readRecentPickups(admin).catch(() => []),
    ])
    const today = sofiaToday()
    // Who takes the goods from A: a trip of ours that goes there anyway.
    const moves = s.moves.map(m => {
      const t = proposePickupTrip(trips, m.from_store_id, today)
      return { ...m, proposal: t ? { trip_id: t.id, trip_number: t.number, driver_id: t.driver_id, driver_name: t.driver_name, date: t.planned_date } : null }
    })
    return NextResponse.json({ ...s, moves, stores: stores.data ?? [], drivers, pickups, today })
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
  const admin = createAdminClient() as any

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

  // Move between stores: nothing moves yet. A „Вземане“ starts: store A sets the
  // goods aside, the driver takes them to Офис, Офис puts them in a shipment for B,
  // each a task (migration 20270104_store_pickups).
  const { data: stores } = await admin.from('stores').select('id, name').in('id', [b.from_store_id, b.to_store_id])
  const nameOf = (sid: string) => (stores ?? []).find((s: any) => s.id === sid)?.name ?? '—'
  const suggestionId = crypto.randomUUID()
  const { data, error } = await admin.rpc('create_store_pickup', {
    p_user: gate.userId,
    p_from: b.from_store_id,
    p_to: b.to_store_id,
    p_lines: b.lines.map(l => ({ product_id: l.product_id, qty: l.qty })),
    p_driver: b.driver_id ?? null,
    p_date: b.planned_date ?? null,
    p_trip: b.trip_id ?? null,
    p_suggestion: suggestionId,
  })
  if (error) {
    if (isMissingDbObject(error)) return NextResponse.json({ error: 'Вземането още не е в базата: пуснете миграцията 20270104_store_pickups.sql' }, { status: 503 })
    const r = rpcErrorResponse(error, 'Вземането не можа да се направи')
    if (r.status === 500) console.error('create_store_pickup failed:', JSON.stringify(error))
    return NextResponse.json({ error: r.error }, { status: r.status })
  }
  await record({
    id: suggestionId, kind: 'transfer', decision: 'approved', from_store_id: b.from_store_id, to_store_id: b.to_store_id,
    lines: b.lines.map(l => ({ product_id: l.product_id, qty: l.qty })),
  })
  await logAction({
    action: 'ceo_suggestion_transfer', userId: gate.userId, entityType: 'store_pickup', entityId: data?.id,
    details: `${formatPickupNumber(data?.number)} ${nameOf(b.from_store_id)} → ${nameOf(b.to_store_id)}: ${linesText(b.lines.length, units)}`,
  })
  return NextResponse.json({ success: true, pickup_id: data?.id ?? null, number: data?.number ?? null })
}
