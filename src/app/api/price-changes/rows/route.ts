import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { failed, idList, priceGate } from '@/lib/price-changes/api'
import { readRowsById } from '@/lib/price-changes/data'
import { mayOnRow, rowStep, type ChangeRow, type StoreRow } from '@/lib/price-changes/model'

type Action = 'printed' | 'sent' | 'done'

const AUDIT: Record<Action, string> = {
  printed: 'price_labels_printed',
  sent: 'price_labels_sent',
  done: 'price_labels_done',
}

/** The step a row must be at for each action; Офис may print and swap its own in one go. */
function fits(action: Action, step: string, row: StoreRow): boolean {
  if (action === 'printed') return step === 'print'
  if (action === 'sent') return step === 'send'
  return step === 'swap' || (row.warehouse && step === 'print')
}

/**
 * A new-labels step on location rows of price changes:
 * - printed (Офис): the new labels are printed;
 * - sent (Офис): put in a shipment to the store (shipment_id) or sent separately;
 * - done: „Сменени“, the store (or Офис for its own) swapped them.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  const action = body.action as Action
  const ids = idList(body.row_ids)
  if (!ids || !['printed', 'sent', 'done'].includes(action)) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  const shipmentId = body.shipment_id ?? null
  if (shipmentId !== null && !isUuid(shipmentId)) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })

  let rows: StoreRow[]
  let changes: ChangeRow[]
  try {
    rows = await readRowsById(gate.admin, ids)
    const { data, error } = await gate.admin.from('price_changes')
      .select('id, product_id, old_price, new_price, label_kind, mode, status, closed_at').in('id', [...new Set(rows.map(r => r.change_id))])
    if (error) throw error
    changes = data ?? []
  } catch (e) {
    return failed('price-changes/rows read', e as { code?: string })
  }
  if (rows.length !== ids.length) return NextResponse.json({ error: 'Някой ред липсва. Опреснете страницата.' }, { status: 404 })
  const byId = new Map(changes.map(c => [c.id, c]))
  const perm = action === 'printed' ? 'print' : action === 'sent' ? 'send' : 'done'
  if (rows.some(r => !mayOnRow(gate.person, r, perm))) return NextResponse.json({ error: 'Нямате достъп' }, { status: 403 })
  if (rows.some(r => { const c = byId.get(r.change_id); return !c || !fits(action, rowStep(c, r), r) })) {
    return NextResponse.json({ error: 'Някой ред вече е на друга стъпка. Опреснете страницата.' }, { status: 409 })
  }
  if (action === 'sent' && shipmentId) {
    const { data: ship } = await gate.admin.from('shipments').select('id, store_id').eq('id', shipmentId).maybeSingle()
    if (!ship || rows.some(r => r.store_id !== ship.store_id)) {
      return NextResponse.json({ error: 'Пратката е за друг магазин' }, { status: 409 })
    }
  }

  const now = new Date().toISOString()
  const me = gate.person.id
  let q
  if (action === 'printed') {
    q = gate.admin.from('price_change_stores').update({ printed_at: now, printed_by: me }).in('id', ids).is('printed_at', null)
  } else if (action === 'sent') {
    q = gate.admin.from('price_change_stores')
      .update({ sent_at: now, sent_by: me, sent_how: shipmentId ? 'shipment' : 'separate', sent_shipment_id: shipmentId })
      .in('id', ids).is('sent_at', null)
  } else {
    // Офис printing and swapping its own in one go: printed too.
    const fresh = rows.filter(r => !r.printed_at).map(r => r.id)
    if (fresh.length) {
      const { error } = await gate.admin.from('price_change_stores').update({ printed_at: now, printed_by: me }).in('id', fresh).is('printed_at', null)
      if (error) return failed('price-changes/rows printed', error)
    }
    q = gate.admin.from('price_change_stores').update({ done_at: now, done_by: me }).in('id', ids).is('done_at', null)
  }
  const { error } = await q
  if (error) return failed(`price-changes/rows ${action}`, error)

  const productIds = [...new Set(changes.map(c => c.product_id))]
  const storeIds = [...new Set(rows.map(r => r.store_id))]
  const [{ data: prods }, { data: stores }] = await Promise.all([
    gate.admin.from('products').select('id, name').in('id', productIds),
    gate.admin.from('stores').select('id, name').in('id', storeIds),
  ])
  const units = rows.reduce((s, r) => s + r.units, 0)
  const storeNames = (stores ?? []).map((s: { name: string }) => s.name)
  await logAction({
    action: AUDIT[action], userId: me, userName: gate.person.name ?? undefined,
    entityType: 'product', entityId: productIds[0],
    details: `${(prods ?? []).map((p: { name: string }) => p.name).join(', ')} · ${storeNames.join(', ')} · ${units} бр.`
      + (action === 'sent' ? (shipmentId ? ' · с пратка' : ' · отделно') : ''),
  })
  return NextResponse.json({ success: true, units, stores: storeNames })
}
