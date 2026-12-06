import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { loadRevision, revisionGate } from '@/lib/revision/server'

/** GET ?store_id=…: the open revision of the store (if any), its rows and the last ones. */
export async function GET(request: NextRequest) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const storeId = new URL(request.url).searchParams.get('store_id')
  if (!isUuid(storeId)) return NextResponse.json({ error: 'Изберете обект' }, { status: 400 })
  try {
    return NextResponse.json(await loadRevision(storeId))
  } catch (err: any) {
    console.error('revision load failed:', err?.message || err)
    return NextResponse.json({ error: 'Ревизията не можа да се зареди' }, { status: 500 })
  }
}

/** POST {store_id}: starts a revision of the store, or returns the one already open. */
export async function POST(request: NextRequest) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const body = await request.json().catch(() => null)
  const storeId = body?.store_id
  if (!isUuid(storeId)) return NextResponse.json({ error: 'Изберете обект' }, { status: 400 })

  const admin = createAdminClient()
  const { data: id, error } = await (admin as any).rpc('stock_count_start', { p_store: storeId, p_user: gate.user.id })
  if (error || !id) {
    console.error('stock_count_start failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Ревизията не можа да започне' }, { status: 500 })
  }
  const { data: store } = await (admin.from('stores') as any).select('name').eq('id', storeId).single()
  await logAction({
    action: 'stock_count_started',
    userId: gate.user.id,
    userName: gate.user.name,
    entityType: 'stock_count',
    entityId: id,
    details: `Започната ревизия на ${store?.name ?? storeId}`,
  })
  return NextResponse.json({ id })
}
