import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { canWorkDeliveries } from '@/lib/roles'
import { rpcErrorResponse } from '@/lib/rpc-error'
import { logAction } from '@/lib/audit'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { notifyTripCreated } from '@/lib/deliveries/notify'
import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { formatPickupNumber, mayDo, units, type PickupAction } from '@/lib/pickups/pickups'
import { readPickup } from '@/lib/pickups/pickups-data'

/**
 * One step of a „Вземане“ (migration 20270101_store_pickups): store A „Отделих ги“,
 * Офис chooses the driver, the driver „Взех ги“ (stock A → Офис), Офис puts it in
 * a shipment for B, or cancels before it is taken. Who may: lib/pickups mayDo.
 */

const id = z.guid('Невалиден идентификатор')
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set_aside') }),
  z.object({
    action: z.literal('plan'),
    driver_id: id.nullable(),
    planned_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Невалидна дата').nullable(),
    trip_id: id.nullable().optional(),
  }),
  z.object({
    action: z.literal('picked'),
    lines: z.array(z.object({ product_id: id, qty: z.number().int().min(0).max(1_000_000) })).max(200).default([]),
  }),
  z.object({ action: z.literal('ship'), trip_id: id.nullable() }),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(3, 'Напишете причина (поне 3 знака)').max(500) }),
])

const LOG: Record<PickupAction, string> = {
  set_aside: 'pickup_set_aside',
  plan: 'pickup_planned',
  picked: 'pickup_picked',
  ship: 'pickup_shipped',
  cancel: 'pickup_cancelled',
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: pickupId } = await params
  if (!z.guid().safeParse(pickupId).success) return NextResponse.json({ error: 'Невалиден идентификатор' }, { status: 400 })

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const b = body.data

  const admin = createAdminClient() as any
  const p = await readPickup(admin, pickupId).catch(() => null)
  if (!p) return NextResponse.json({ error: 'Вземането не е намерено' }, { status: 404 })
  const who = { userId: profile.id, storeId: profile.store_id ?? null, office: canWorkDeliveries(profile) }
  if (!mayDo(b.action, p, who)) {
    return NextResponse.json({ error: 'Тази стъпка не е за Вас или вече е направена' }, { status: 403 })
  }

  let res: { data: any; error: any }
  let details = `${formatPickupNumber(p.number)} ${p.from_name} → ${p.to_name}`
  switch (b.action) {
    case 'set_aside':
      res = await admin.rpc('mark_store_pickup_set_aside', { p_id: p.id, p_user: profile.id })
      details += ': отделено'
      break
    case 'plan':
      res = await admin.rpc('set_store_pickup_plan', {
        p_id: p.id, p_user: profile.id, p_driver: b.driver_id, p_date: b.planned_date, p_trip: b.trip_id ?? null,
      })
      details += `: шофьор ${b.driver_id ? 'избран' : 'няма'}${b.planned_date ? `, ${b.planned_date}` : ''}`
      break
    case 'picked':
      res = await admin.rpc('mark_store_pickup_picked', { p_id: p.id, p_user: profile.id, p_lines: b.lines })
      details += `: взето ${res.data?.units ?? units(p)} бр., в Офис`
      break
    case 'ship':
      res = await admin.rpc('ship_store_pickup', { p_id: p.id, p_user: profile.id, p_trip: b.trip_id })
      if (!res.error) {
        details += `: в ${formatTripNumber(res.data?.trip_number)}${res.data?.new_trip ? ' (нов)' : ''}, ${formatShipmentNumber(res.data?.shipment_number)}`
        if (res.data?.trip_id) {
          await notifyTripCreated(admin, res.data.trip_id, res.data.new_trip ? {} : { shipmentIds: res.data.shipment_id ? [res.data.shipment_id] : [] })
        }
      }
      break
    case 'cancel':
      res = await admin.rpc('cancel_store_pickup', { p_id: p.id, p_user: profile.id, p_reason: b.reason })
      details += `: отказано · ${b.reason}`
      break
  }

  if (res.error) {
    if (isMissingDbObject(res.error)) {
      return NextResponse.json({ error: 'Вземането още не е в базата: пуснете миграцията 20270101_store_pickups.sql' }, { status: 503 })
    }
    const r = rpcErrorResponse(res.error, 'Не мина. Опитайте пак.')
    if (r.status === 500) console.error(`pickup ${b.action} failed:`, JSON.stringify(res.error))
    return NextResponse.json({ error: r.error }, { status: r.status })
  }
  await logAction({ action: LOG[b.action], userId: profile.id, userName: profile.display_name, entityType: 'store_pickup', entityId: p.id, details })
  return NextResponse.json({ success: true, ...(res.data ?? {}) })
}
