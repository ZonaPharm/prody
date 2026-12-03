import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody } from '@/lib/deliveries/api'
import { waybillCreateSchema } from '@/lib/deliveries/schemas'
import { createWaybill } from '@/lib/couriers/service'
import { courierFailure } from '@/lib/couriers/http'

/** "Създай товарителница": the courier makes the waybill of a packed shipment through its API. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })
  const body = await parseBody(request, waybillCreateSchema)
  if (!body.ok) return body.response

  let made
  try {
    made = await createWaybill(createAdminClient(), id, gate.user.id, body.data.weight_kg ?? null)
  } catch (e) {
    return courierFailure('waybill create', e, 'Товарителницата не беше създадена')
  }
  await logAction({
    action: 'shipment_waybill_created',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'shipment',
    entityId: id,
    details: `Товарителница ${made.number}${made.price != null ? `, ${made.price.toFixed(2)} ${made.currency ?? '€'}` : ''}`,
  }, gate.supabase as any)
  return NextResponse.json({ success: true, ...made })
}
