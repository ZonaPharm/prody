import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { shipmentWaybillSchema } from '@/lib/deliveries/schemas'

/**
 * The waybill number (and price) of a shipment that goes with a courier, typed from
 * the courier's paper or site. It can be corrected until the shipment reaches the store.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })

  const body = await parseBody(request, shipmentWaybillSchema)
  if (!body.ok) return body.response

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('set_shipment_waybill', {
    p_shipment_id: id,
    p_user: gate.user.id,
    p_number: body.data.number,
    p_price: body.data.price ?? null,
  })
  if (error) return rpcFailure('set_shipment_waybill', error, 'Товарителницата не беше записана')

  await logAction({
    action: 'shipment_waybill_set',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'shipment',
    entityId: id,
    details: `Товарителница ${body.data.number || '—'}${body.data.price != null ? `, ${body.data.price.toFixed(2)} €` : ''}`,
  }, gate.supabase as any)
  return NextResponse.json({ success: true, ...data })
}
