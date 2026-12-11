import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { dispatchSchema, formatDispatchNumber } from '@/lib/client-dispatch/schema'

/**
 * Изписване към клиент: the units leave Офис or a външен склад in one transaction
 * (dispatch_to_client). Admin or Офис; the database checks it again.
 */
export async function POST(request: Request) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const body = await parseBody(request, dispatchSchema)
  if (!body.ok) return body.response
  const d = body.data

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('dispatch_to_client', {
    p_user: gate.user.id,
    p_store: d.store_id,
    p_client: d.client_name,
    p_invoice: d.invoice_ref ?? null,
    p_note: d.note ?? null,
    p_lines: d.lines.map(l => ({ product_id: l.product_id, qty: l.qty, unit_price: l.unit_price ?? null })),
  })
  if (error) return rpcFailure('dispatch_to_client', error, 'Изписването не мина')

  await logAction({
    action: 'client_dispatch',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'client_dispatch',
    entityId: data?.id,
    details: `${formatDispatchNumber(data?.number)} към ${d.client_name}${d.invoice_ref ? `, ф-ра ${d.invoice_ref}` : ''}: ${data?.units ?? 0} бр.`,
  })
  return NextResponse.json({ success: true, ...data })
}
