import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid } from '@/lib/deliveries/api'
import { cancelWaybill } from '@/lib/couriers/service'
import { courierFailure } from '@/lib/couriers/http'

/** "Откажи товарителницата": cancelled at the courier and cleared here, before the trip leaves. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })
  try {
    await cancelWaybill(createAdminClient(), id, gate.user.id)
  } catch (e) {
    return courierFailure('waybill cancel', e, 'Товарителницата не беше отказана')
  }
  await logAction({
    action: 'shipment_waybill_cancelled',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'shipment',
    entityId: id,
  }, gate.supabase as any)
  return NextResponse.json({ success: true })
}
