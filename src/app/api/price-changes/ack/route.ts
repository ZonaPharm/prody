import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { failed, idList, priceGate } from '@/lib/price-changes/api'
import { readChange, readRowsById } from '@/lib/price-changes/data'
import { mayOnRow } from '@/lib/price-changes/model'

/** „Разбрах“ on new prices in the person's store: one row per person and location. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  const ids = idList(body.row_ids)
  if (!ids) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  let rows
  try {
    rows = await readRowsById(gate.admin, ids)
  } catch (e) {
    return failed('price-changes/ack read', e as { code?: string })
  }
  if (rows.length !== ids.length) return NextResponse.json({ error: 'Някой ред липсва. Опреснете страницата.' }, { status: 404 })
  if (rows.some(r => r.warehouse || !mayOnRow(gate.person, r, 'ack'))) {
    return NextResponse.json({ error: 'Нямате достъп до този обект' }, { status: 403 })
  }
  const { error } = await gate.admin.from('price_change_acks')
    .upsert(ids.map(id => ({ store_row_id: id, user_id: gate.person.id })), { onConflict: 'store_row_id,user_id', ignoreDuplicates: true })
  if (error) return failed('price-changes/ack', error)

  const changes = await Promise.all([...new Set(rows.map(r => r.change_id))].map(id => readChange(gate.admin, id).catch(() => null)))
  const productIds = changes.flatMap(c => (c ? [c.product_id] : []))
  const { data: prods } = productIds.length
    ? await gate.admin.from('products').select('id, name').in('id', productIds)
    : { data: [] }
  await logAction({
    action: 'price_change_ack', userId: gate.person.id, userName: gate.person.name ?? undefined,
    entityType: 'product', entityId: productIds[0],
    details: `Разбрах за новата цена: ${(prods ?? []).map((p: { name: string }) => p.name).join(', ') || 'продукт'}`,
  })
  return NextResponse.json({ success: true })
}
