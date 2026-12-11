import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { failed, priceGate } from '@/lib/price-changes/api'
import { MODE_TEXT, priceText, type Mode } from '@/lib/price-changes/model'

/**
 * The choice for the stickers of a change already in effect (a price written outside
 * the form), or a change of mind before Офис printed anything (admins).
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  if (!gate.person.admin) return NextResponse.json({ error: 'Само администратор избира' }, { status: 403 })
  const { change_id, mode } = body
  if (!isUuid(change_id) || !['labels', 'sellout', 'now'].includes(mode)) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  const { error } = await gate.admin.rpc('set_price_change_mode', { p_change: change_id, p_user: gate.person.id, p_mode: mode })
  if (error) {
    if (['22023', 'P0001'].includes(error.code)) return NextResponse.json({ error: error.message }, { status: 409 })
    return failed('price-changes/mode', error)
  }
  const { data: c } = await gate.admin.from('price_changes').select('product_id, old_price, new_price, product:products(name)').eq('id', change_id).maybeSingle()
  await logAction({
    action: 'price_change_mode', userId: gate.person.id, userName: gate.person.name ?? undefined,
    entityType: 'product', entityId: c?.product_id,
    details: `${c?.product?.name ?? 'Продукт'} ${c ? priceText(c) : ''}: ${MODE_TEXT[mode as Mode].title}`,
  })
  return NextResponse.json({ success: true })
}
