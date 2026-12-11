import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { isCeo } from '@/lib/roles'
import { failed, priceGate } from '@/lib/price-changes/api'
import { MODE_TEXT, priceText, type Mode } from '@/lib/price-changes/model'

/** The CEO approves or rejects a proposed price. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  const { data: me } = await gate.admin.from('users').select('role, roles').eq('id', gate.person.id).maybeSingle()
  if (!isCeo(me ?? {})) return NextResponse.json({ error: 'Само CEO одобрява цени' }, { status: 403 })
  const { change_id, decision } = body
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null
  if (!isUuid(change_id) || !['approve', 'reject'].includes(decision)) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  const { error } = decision === 'approve'
    ? await gate.admin.rpc('approve_price_change', { p_change: change_id, p_user: gate.person.id })
    : await gate.admin.rpc('reject_price_change', { p_change: change_id, p_user: gate.person.id, p_note: note })
  if (error) {
    if (error.code === 'P0001') return NextResponse.json({ error: error.message }, { status: 409 })
    return failed('price-changes/decide', error)
  }
  const { data: c } = await gate.admin.from('price_changes').select('product_id, old_price, new_price, mode, product:products(name)').eq('id', change_id).maybeSingle()
  await logAction({
    action: decision === 'approve' ? 'price_change_approved' : 'price_change_rejected', userId: gate.person.id, userName: gate.person.name ?? undefined,
    entityType: 'product', entityId: c?.product_id,
    details: `${c?.product?.name ?? 'Продукт'} ${c ? priceText(c) : ''}${c?.mode ? ` · ${MODE_TEXT[c.mode as Mode].title}` : ''}${note ? ` · ${note}` : ''}`,
  })
  return NextResponse.json({ success: true })
}
