/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { NextResponse } from 'next/server'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { isCeo } from '@/lib/roles'
import { failed, priceGate } from '@/lib/price-changes/api'
import { MODE_TEXT, afterProposal, needsCeo, type Mode } from '@/lib/price-changes/model'
import { formatMoney } from '@/lib/deliveries/format'

const MODES: Mode[] = ['labels', 'sellout', 'now']

/**
 * A new price with the choice for the stickers (admins). In effect at once when the
 * CEO makes it (or the choice needs no approval); else it waits for the CEO and the
 * till keeps the old price.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  if (!gate.person.admin) return NextResponse.json({ error: 'Само администратор сменя цени' }, { status: 403 })
  const { product_id, mode } = body
  const price = Number(body.price)
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null
  // „Готов“ product: is a price stuck on the units by hand? (asked once in the dialog)
  const sticker = typeof body.sticker === 'boolean' ? body.sticker : null
  if (!isUuid(product_id) || !MODES.includes(mode) || !Number.isFinite(price) || price <= 0) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  const { data: me } = await gate.admin.from('users').select('role, roles').eq('id', gate.person.id).maybeSingle()
  const apply = !needsCeo(mode, isCeo(me ?? {}))
  const { data, error } = await gate.admin.rpc('propose_price_change', {
    p_user: gate.person.id, p_product: product_id, p_price: Math.round(price * 100) / 100, p_mode: mode, p_apply: apply, p_note: note, p_sticker: sticker,
  })
  if (error) {
    if (['22023', 'P0001'].includes(error.code)) return NextResponse.json({ error: error.message }, { status: 409 })
    return failed('price-changes/propose', error)
  }
  const changeId = data?.id as string
  const [{ data: p }, { data: rows }] = await Promise.all([
    gate.admin.from('products').select('name').eq('id', product_id).maybeSingle(),
    apply
      ? gate.admin.from('price_change_stores').select('warehouse, store:stores(name)').eq('change_id', changeId)
      : gate.admin.from('stock_batches').select('store_id, store:stores(name, is_warehouse)').eq('product_id', product_id).gt('quantity_remaining', 0),
  ])
  const list = (rows ?? []) as any[]
  const warehouse = list.some(r => r.warehouse || r.store?.is_warehouse)
  const stores = [...new Set(list.filter(r => !(r.warehouse || r.store?.is_warehouse)).map(r => r.store?.name).filter(Boolean))] as string[]
  await logAction({
    action: apply ? 'price_change_applied' : 'price_change_proposed', userId: gate.person.id, userName: gate.person.name ?? undefined,
    entityType: 'product', entityId: product_id,
    details: `${p?.name ?? 'Продукт'}: ${formatMoney(price)} · ${sticker === false ? 'на бройките няма цена' : MODE_TEXT[mode as Mode].title}${sticker ? ' · цената е залепена отделно' : ''}${apply ? '' : ' · чака CEO'}${note ? ` · ${note}` : ''}`,
  })
  return NextResponse.json({
    success: true, id: changeId, status: apply ? 'applied' : 'waiting',
    next: afterProposal({ mode, waiting: !apply, name: p?.name ?? 'Продукт', stores, warehouse, noPrice: sticker === false }),
  })
}
