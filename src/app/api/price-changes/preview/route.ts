/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/deliveries/api'
import { isCeo } from '@/lib/roles'
import { priceGate } from '@/lib/price-changes/api'
import { needsCeo, type Mode } from '@/lib/price-changes/model'

export const dynamic = 'force-dynamic'

/**
 * Before a new price is saved from the product form (admins): the units with a
 * price sticker in each location now, the product's label kind, a proposal already waiting, and which
 * choices would wait for the CEO. No units anywhere: nothing to ask, the form
 * saves the price as before.
 */
export async function GET(request: Request) {
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  if (!gate.person.admin) return NextResponse.json({ error: 'Само администратор сменя цени' }, { status: 403 })
  const product = new URL(request.url).searchParams.get('product')
  if (!product || !isUuid(product)) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  const db = gate.admin
  const [{ data: p }, { data: units, error: unitsError }, { data: me }] = await Promise.all([
    db.from('products').select('id, name, price, label_kind').eq('id', product).maybeSingle(),
    // The same rule as the database uses for the locations of a change: Офис without
    // its units still waiting for a label (they get the price of the day they are labelled).
    db.rpc('price_change_units', { p_product: product }),
    db.from('users').select('role, roles').eq('id', gate.person.id).maybeSingle(),
  ])
  if (!p) return NextResponse.json({ error: 'Продуктът не е намерен' }, { status: 404 })
  if (unitsError) throw unitsError
  const ids = ((units ?? []) as any[]).map(u => u.store_id)
  const { data: storeRows } = ids.length
    ? await db.from('stores').select('id, name').in('id', ids)
    : { data: [] as any[] }
  const names = new Map(((storeRows ?? []) as any[]).map(s => [s.id, s.name as string]))
  const stores = ((units ?? []) as any[])
    .map(u => ({ name: names.get(u.store_id) ?? '—', units: Number(u.units), warehouse: !!u.warehouse }))
    .sort((a, b) => Number(b.warehouse) - Number(a.warehouse) || a.name.localeCompare(b.name, 'bg'))
  const { data: waiting } = await db.from('price_changes').select('id, new_price, mode, changed_at')
    .eq('product_id', product).eq('status', 'waiting').maybeSingle()
  const ceo = isCeo(me ?? {})
  const modes: Mode[] = ['labels', 'sellout', 'now']
  return NextResponse.json({
    name: p.name,
    price: p.price == null ? null : Number(p.price),
    labelKind: p.label_kind ?? 'full',
    stores,
    units: stores.reduce((s, x) => s + x.units, 0),
    waiting: waiting ? { newPrice: Number(waiting.new_price), mode: waiting.mode, at: waiting.changed_at } : null,
    ceoFor: Object.fromEntries(modes.map(m => [m, needsCeo(m, ceo)])),
  })
}
