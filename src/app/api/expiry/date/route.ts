import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid, rpcFailure } from '@/lib/deliveries/api'
import { parseExpiry } from '@/lib/products/lots'
import { expiryGate } from '@/lib/expiry/api'

/**
 * „Въведи срока“ for a delivery line received without one (it counts as expired
 * from the day of receipt): the date from the pack goes on the line, for all its
 * units in every store. Only while the line has no date and has units in this
 * store; a typed date is changed by an admin on the product page.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await expiryGate(body.store_id)
  if (!gate.ok) return gate.response
  const { delivery_item_id } = body
  if (!isUuid(delivery_item_id) || typeof body.expiry !== 'string') {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  const parsed = parseExpiry(body.expiry)
  if (!parsed.ok || !parsed.iso) {
    return NextResponse.json({ error: 'Напишете срока като 05.2027 или 31.05.2027' }, { status: 400 })
  }

  const [{ data: item }, { count }] = await Promise.all([
    gate.admin.from('delivery_items').select('id, delivery_id, product_id, lot_number, expiry_date').eq('id', delivery_item_id).maybeSingle(),
    gate.admin.from('stock_batches').select('id', { count: 'exact', head: true })
      .eq('delivery_item_id', delivery_item_id).eq('store_id', body.store_id).gt('quantity_remaining', 0),
  ])
  if (!item || !count) return NextResponse.json({ error: 'Редът не е в този обект' }, { status: 404 })
  if (item.expiry_date) return NextResponse.json({ error: 'Срокът вече е въведен. Опреснете страницата.' }, { status: 409 })

  const { error } = await gate.admin.rpc('set_delivery_item_lot', {
    p_item_id: delivery_item_id, p_user: gate.user.id, p_lot_number: item.lot_number ?? null, p_expiry_date: parsed.iso,
  })
  if (error) return rpcFailure('set_delivery_item_lot', error, 'Срокът не можа да се запише')

  const { data: p } = await gate.admin.from('products').select('name').eq('id', item.product_id).maybeSingle()
  await logAction({
    action: 'expiry_date_set', userId: gate.user.id, userName: gate.user.display_name ?? undefined,
    entityType: 'delivery', entityId: item.delivery_id,
    details: `${p?.name ?? 'Продукт'}: годен до ${parsed.iso} (въведен от ${gate.storeName})`,
  })
  return NextResponse.json({ success: true, expiry_date: parsed.iso })
}
