import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { lotSchema } from '@/lib/deliveries/schemas'

/**
 * „Партида и срок“ of one delivery line, at any time after the delivery was saved:
 * the units may already be in the stores, and the catalogue shows the new values
 * for all of them (their batches point to this line). Empty clears. A draft's
 * values change through its autosave instead.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; itemId: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const { id, itemId } = await params
  if (!isUuid(id) || !isUuid(itemId)) return NextResponse.json({ error: 'Редът не е намерен' }, { status: 404 })

  const body = await parseBody(request, lotSchema)
  if (!body.ok) return body.response

  // The line must belong to the delivery in the URL.
  const { data: item } = await (gate.supabase.from('delivery_items') as any)
    .select('id, delivery:deliveries!delivery_items_delivery_id_fkey(status, number)')
    .eq('id', itemId).eq('delivery_id', id).maybeSingle()
  if (!item) return NextResponse.json({ error: 'Редът не е от тази доставка' }, { status: 404 })
  if (item.delivery?.status === 'draft') {
    return NextResponse.json({ error: 'В чернова партидата се пише на реда на черновата' }, { status: 409 })
  }

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('set_delivery_item_lot', {
    p_item_id: itemId,
    p_user: gate.user.id,
    p_lot_number: body.data.lot_number || null,
    p_expiry_date: body.data.expiry_date ?? null,
  })
  if (error) return rpcFailure('set_delivery_item_lot', error, 'Партидата не можа да се запише')

  await logAction({
    action: 'delivery_item_lot',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'delivery',
    entityId: id,
    details: `Партида ${data?.lot_number ?? '—'}, годен до ${data?.expiry_date ?? '—'}`,
  }, gate.supabase as any)

  return NextResponse.json({ success: true, lot_number: data?.lot_number ?? null, expiry_date: data?.expiry_date ?? null })
}
