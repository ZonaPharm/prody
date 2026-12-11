import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid, rpcFailure } from '@/lib/deliveries/api'
import { expiryGate, isIsoDate } from '@/lib/expiry/api'

/**
 * „Извади от продажба“: N units of one expiry date leave the store's stock in one
 * transaction (SQL write_off_expired: from the batches with that date, a
 * correction movement with reason „Изтекъл срок“). Only past dates, or a line
 * received today without a date.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await expiryGate(body.store_id)
  if (!gate.ok) return gate.response
  const { product_id, expiry_date, quantity } = body
  if (!isUuid(product_id) || !isIsoDate(expiry_date) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 100000) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  const { data, error } = await gate.admin.rpc('write_off_expired', {
    p_product: product_id, p_store: body.store_id, p_expiry: expiry_date, p_qty: quantity, p_user: gate.user.id, p_notes: null,
  })
  if (error) return rpcFailure('write_off_expired', error, 'Не можа да се извади')

  const { data: p } = await gate.admin.from('products').select('name').eq('id', product_id).maybeSingle()
  await logAction({
    action: 'expiry_write_off', userId: gate.user.id, userName: gate.user.display_name ?? undefined,
    entityType: 'product', entityId: product_id,
    details: `${p?.name ?? 'Продукт'} @ ${gate.storeName}: ${quantity} бр., срок ${expiry_date} (${data?.before ?? '?'} → ${data?.after ?? '?'})`,
  })
  return NextResponse.json({ success: true, after: data?.after ?? null })
}
