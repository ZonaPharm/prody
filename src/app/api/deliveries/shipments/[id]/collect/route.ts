import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { shipmentCollectSchema } from '@/lib/deliveries/schemas'

/** "Вземи от куриера": what the store takes from the courier at delivery and where it goes. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })
  const body = await parseBody(request, shipmentCollectSchema)
  if (!body.ok) return body.response

  const { error } = await (createAdminClient() as any).rpc('set_shipment_collect', {
    p_shipment_id: id,
    p_user: gate.user.id,
    p_note: body.data.note,
    p_to_store: body.data.note ? body.data.to_store_id : null,
  })
  if (error) return rpcFailure('set_shipment_collect', error, 'Не беше записано')
  await logAction({
    action: 'shipment_collect_set',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'shipment',
    entityId: id,
    details: body.data.note ? `Вземи от куриера: ${body.data.note}` : 'Махнато „Вземи от куриера“',
  }, gate.supabase as any)
  return NextResponse.json({ success: true })
}
