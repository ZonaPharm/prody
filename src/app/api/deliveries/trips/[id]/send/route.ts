import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { tripSendSchema } from '@/lib/deliveries/schemas'
import { verifyDriverPassword } from '@/lib/deliveries/driver'
import { notifyTripSent } from '@/lib/deliveries/notify'
import { carrierName, isCarrier } from '@/lib/deliveries/carriers'
import { acceptExternalStorageShipments } from '@/lib/deliveries/external-storage'

/**
 * The driver signs that they took the boxes: their own account and password,
 * typed on the screen in Офис. Then the whole trip leaves Офис in one
 * transaction (send_trip): stock moves to the stores and sells there at once.
 * The admin who opened the screen is kept in the audit log.
 *
 * A courier trip (trips.carrier): the person in Офис hands the boxes to the
 * courier and sends it; the stock waits "при куриера" until it arrives.
 *
 * With our own driver, a shipment to a външен склад (Телекомплект) is accepted in
 * full right away by the person in Офис: nobody works there to count it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Курсът не е намерен' }, { status: 404 })

  const body = await parseBody(request, tripSendSchema)
  if (!body.ok) return body.response
  const { driver_id, password } = body.data

  const admin = createAdminClient()
  const { data: trip } = await (admin.from('trips') as any)
    .select('id, carrier')
    .eq('id', id)
    .maybeSingle()
  if (!trip) return NextResponse.json({ error: 'Курсът не е намерен' }, { status: 404 })

  // A courier: the person in Офис hands the boxes over and sends it; no driver of ours signs.
  let senderId = gate.user.id
  let driverName: string | null = null
  if (!isCarrier(trip.carrier)) {
    if (!driver_id || !password) {
      return NextResponse.json({ error: 'Изберете шофьора; той въвежда паролата си' }, { status: 400 })
    }
    const { data: driver } = await (admin.from('users') as any)
      .select('*')
      .eq('id', driver_id)
      .maybeSingle()
    if (!driver || driver.is_active === false) {
      return NextResponse.json({ error: 'Шофьорът не е намерен или акаунтът му е спрян' }, { status: 400 })
    }
    if (!(await verifyDriverPassword(driver.id, driver.email, password))) {
      return NextResponse.json({ error: `Грешна парола за ${driver.display_name}` }, { status: 400 })
    }
    senderId = driver.id
    driverName = driver.display_name
  }

  const { data, error } = await (admin as any).rpc('send_trip', { p_trip_id: id, p_driver: senderId })
  if (error) return rpcFailure('send_trip', error, 'Курсът не тръгна')
  await notifyTripSent(admin, id, driverName)
  // The trip has left whatever happens here: a failure only leaves the shipment to accept by hand.
  const accepted = isCarrier(trip.carrier) ? 0 : await acceptExternalStorageShipments(admin, id, gate.user).catch((e: unknown) => {
    console.error('Външен склад: пратките не се приеха при изпращане', e instanceof Error ? e.message : e)
    return 0
  })

  await logAction({
    action: 'trip_sent',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'trip',
    entityId: id,
    details: `${isCarrier(trip.carrier) ? `Куриер ${carrierName(trip.carrier)}, предаде ${gate.user.display_name}` : `Шофьор ${driverName}`}: ` +
      `${data?.shipments ?? 0} пратки, ${data?.units ?? 0} бр.`,
  })
  return NextResponse.json({ success: true, ...data, external_accepted: accepted })
}
