import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid, parseBody } from '@/lib/deliveries/api'
import { documentToDelivery, toDeliverySchema } from '@/lib/inbox/to-delivery'

/** „Направи доставка“: a draft delivery from the document, as the person checked it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await parseBody(request, toDeliverySchema)
  if (!body.ok) return body.response
  const res = await documentToDelivery(createAdminClient(), { id: gate.user.id, name: gate.user.display_name }, id, body.data)
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status ?? 500 })
  return NextResponse.json({ ok: true, delivery_id: res.deliveryId, order_number: res.orderNumber, made_order: res.madeOrder, text: res.text })
}
