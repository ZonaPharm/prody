import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { tripCarrierSchema } from '@/lib/deliveries/schemas'
import { carrierName } from '@/lib/deliveries/carriers'
import { notifyTripPlanChanged } from '@/lib/deliveries/notify'

/**
 * "Кой носи" of a trip that has not left: our own driver or a courier company.
 * Choosing a courier takes the planned driver off it, and that driver is told.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Курсът не е намерен' }, { status: 404 })

  const body = await parseBody(request, tripCarrierSchema)
  if (!body.ok) return body.response

  const admin = createAdminClient()
  const { data: before } = await (admin.from('trips') as any)
    .select('planned_driver_id, planned_date, planned_time')
    .eq('id', id)
    .maybeSingle()

  const { error } = await (admin as any).rpc('set_trip_carrier', {
    p_trip_id: id,
    p_user: gate.user.id,
    p_carrier: body.data.carrier,
  })
  if (error) return rpcFailure('set_trip_carrier', error, 'Не беше записано кой носи курса')

  if (before?.planned_driver_id && body.data.carrier) await notifyTripPlanChanged(admin, id, before)

  await logAction({
    action: 'trip_carrier_set',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'trip',
    entityId: id,
    details: `Носи: ${carrierName(body.data.carrier)}`,
  }, gate.supabase as any)
  return NextResponse.json({ success: true })
}
