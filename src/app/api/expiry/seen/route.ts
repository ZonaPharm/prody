import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { canMarkSeen, daysLeft } from '@/lib/expiry/expiry'
import { expiryGate, isIsoDate } from '@/lib/expiry/api'
import { isMissingExpiry } from '@/lib/expiry/expiry-data'
import { sofiaToday } from '@/lib/date-utils'

/**
 * „Видях“ on a product whose date is 60 or 30 days away: the warning goes away
 * for this store until the next level. Only at the level the date is at today.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await expiryGate(body.store_id)
  if (!gate.ok) return gate.response
  const { product_id, expiry_date, level } = body
  if (!isUuid(product_id) || !isIsoDate(expiry_date) || ![60, 30].includes(level)) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  if (!canMarkSeen(level, daysLeft(expiry_date, sofiaToday()))) {
    return NextResponse.json({ error: 'Срокът вече е на друго ниво. Опреснете страницата.' }, { status: 409 })
  }
  const { error } = await gate.admin.from('expiry_checks').insert({
    store_id: body.store_id, product_id, expiry_date, level, action: 'seen', created_by: gate.user.id,
  })
  // Already marked (second click, a colleague): fine.
  if (error && error.code !== '23505') {
    if (isMissingExpiry(error)) return NextResponse.json({ error: 'Функцията още не е включена' }, { status: 503 })
    console.error('expiry/seen', JSON.stringify(error))
    return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
  }
  if (!error) {
    const { data: p } = await gate.admin.from('products').select('name').eq('id', product_id).maybeSingle()
    await logAction({
      action: 'expiry_seen', userId: gate.user.id, userName: gate.user.display_name ?? undefined,
      entityType: 'product', entityId: product_id,
      details: `${p?.name ?? 'Продукт'} @ ${gate.storeName}: годен до ${expiry_date}, предупреждение ${level} дни`,
    })
  }
  return NextResponse.json({ success: true })
}
