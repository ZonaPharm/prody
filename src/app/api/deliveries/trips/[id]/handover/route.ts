import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { tripHandoverSchema } from '@/lib/deliveries/schemas'
import { handoverText } from '@/lib/couriers/handover'

/** "Предаване" of a courier trip: we take it to an office, or the courier comes; who, when. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Курсът не е намерен' }, { status: 404 })
  const body = await parseBody(request, tripHandoverSchema)
  if (!body.ok) return body.response
  const b = body.data

  const admin = createAdminClient()
  const { error } = await (admin as any).rpc('set_trip_handover', {
    p_trip_id: id,
    p_user: gate.user.id,
    p_mode: b.mode,
    p_person: b.person_id,
    p_date: b.date,
    p_from: b.from,
    p_to: b.to,
    p_office_code: b.office_code ?? null,
    p_office_name: b.office_name ?? null,
  })
  if (error) return rpcFailure('set_trip_handover', error, 'Предаването не беше записано')

  await logAction({
    action: 'trip_handover_set',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'trip',
    entityId: id,
    details: handoverText({ mode: b.mode, date: b.date, from: b.from, to: b.to, office: b.office_name ?? null }),
  }, gate.supabase as any)
  return NextResponse.json({ success: true })
}
