import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid } from '@/lib/deliveries/api'
import { requestPickup } from '@/lib/couriers/service'
import { courierFailure } from '@/lib/couriers/http'

/** "Поръчай куриер": the courier comes to Офис on the trip's handover day and hours. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Курсът не е намерен' }, { status: 404 })
  let out
  try {
    out = await requestPickup(createAdminClient(), id, gate.user.id)
  } catch (e) {
    return courierFailure('pickup request', e, 'Куриерът не беше поръчан')
  }
  await logAction({
    action: 'trip_pickup_requested',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'trip',
    entityId: id,
    details: `Заявка ${out.id ?? '—'}${out.warning ? `: ${out.warning}` : ''}`,
  }, gate.supabase as any)
  return NextResponse.json({ success: true, ...out })
}
