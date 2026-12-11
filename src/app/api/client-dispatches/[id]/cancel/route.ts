import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { cancelDispatchSchema, formatDispatchNumber } from '@/lib/client-dispatch/schema'

/** A dispatch entered by mistake: the same units go back into the same batches. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Изписването не е намерено' }, { status: 404 })
  const body = await parseBody(request, cancelDispatchSchema)
  if (!body.ok) return body.response

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('cancel_client_dispatch', { p_dispatch: id, p_user: gate.user.id, p_reason: body.data.reason })
  if (error) return rpcFailure('cancel_client_dispatch', error, 'Отмяната не мина')

  await logAction({
    action: 'client_dispatch_cancel',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'client_dispatch',
    entityId: id,
    details: `${formatDispatchNumber(data?.number)}: ${data?.units ?? 0} бр. обратно. ${body.data.reason}`,
  })
  return NextResponse.json({ success: true, ...data })
}
