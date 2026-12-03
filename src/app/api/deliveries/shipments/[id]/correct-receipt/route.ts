import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { correctReceiptSchema } from '@/lib/deliveries/schemas'
import { formatShipmentNumber } from '@/lib/deliveries/format'

/**
 * "Поправи приемането": an admin sets how many units of each line of an accepted
 * shipment really arrived, with a reason (correct_store_receipt). Units come back
 * into the store or leave it; the line's signal follows; the log keeps who and why.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })

  const body = await parseBody(request, correctReceiptSchema)
  if (!body.ok) return body.response

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('correct_store_receipt', {
    p_shipment_id: id,
    p_user: gate.user.id,
    p_lines: body.data.lines,
    p_note: body.data.note,
  })
  if (error) return rpcFailure('correct_store_receipt', error, 'Поправката не мина')

  const { data: ship } = await (admin.from('shipments') as any).select('number').eq('id', id).maybeSingle()
  await logAction({
    action: 'shipment_receipt_corrected',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'shipment',
    entityId: id,
    details: `${formatShipmentNumber(ship?.number)}: ${data?.changed ?? 0} реда, върнати ${data?.returned ?? 0} бр., извадени ${data?.removed ?? 0} бр. ${body.data.note}`,
  }, gate.supabase as any)
  return NextResponse.json({ success: true, ...data })
}
