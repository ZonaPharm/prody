import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { hasRole } from '@/lib/roles'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { notifyTripCreated } from '@/lib/deliveries/notify'
import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { rpcFailure } from '@/lib/deliveries/api'
import { parseApproveBody, type ApproveResult } from '@/lib/requests/approve'

const MISSING_FUNCTION = new Set(['PGRST202', '42883'])

/**
 * „Одобри“ (mode auto) and „Добави в курс“ (mode trip) on one store's requests.
 * approve_requests (migration 20261222_request_auto_trip.sql) accepts them and,
 * when every product is free in Офис and no number was changed, puts them into
 * the store's shipment at once — no separate step to make the trip.
 *
 * Before that migration runs, or while Доставки is off for this admin, „Одобри“
 * only accepts the requests, as the old „Приеми“ did.
 */
export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || !hasRole(profile, 'admin') || profile.is_active === false) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = parseApproveBody(await request.json().catch(() => null))
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: 400 })

  const admin = createAdminClient()
  const trips = deliveriesEnabledFor(profile.email)

  if (trips) {
    const { data, error } = await (admin as any).rpc('approve_requests', {
      p_ids: body.ids, p_user: user.id, p_qty: body.qty, p_mode: body.mode,
    })
    if (!error) {
      const r = data as ApproveResult
      await logAction({
        action: 'request_accept',
        userId: user.id,
        userName: profile.display_name,
        entityType: 'stock_request',
        entityId: body.ids[0],
        details: `${r.accepted} продукта${r.rejected ? `, отказани ${r.rejected}` : ''}`
          + (r.trip_made ? ` → ${formatTripNumber(r.trip_number)}, ${formatShipmentNumber(r.shipment_number)}` : ''),
      })
      if (r.trip_made && r.trip_id) {
        await logAction({
          action: 'trip_changed',
          userId: user.id,
          userName: profile.display_name,
          entityType: 'trip',
          entityId: r.trip_id,
          details: `${formatTripNumber(r.trip_number)}${r.new_trip ? ' (нов)' : ''}, ${formatShipmentNumber(r.shipment_number)}: `
            + `по заявка ${r.units ?? 0} бр.${r.reopened ? ', пратката е отворена за ново опаковане' : ''}`,
        })
        // The store hears what comes to it. Best effort: never fails the approval.
        await notifyTripCreated(admin, r.trip_id, r.new_trip ? {} : { shipmentIds: r.shipment_id ? [r.shipment_id] : [] })
      }
      return NextResponse.json({ success: true, ...r })
    }
    if (!MISSING_FUNCTION.has(String((error as any)?.code))) {
      return rpcFailure('approve_requests', error, 'Заявката не беше одобрена')
    }
    console.warn('approve_requests is missing: the requests are only accepted')
  }

  if (body.mode === 'trip') {
    return NextResponse.json({ error: 'Курс от заявка още не може да се прави тук. Ползвайте „Прехвърли и изпрати“.' }, { status: 409 })
  }

  // Only accept, as the old „Приеми“ did (numbers stay as requested).
  const now = new Date().toISOString()
  const { data: rows, error: updErr } = await (admin.from('stock_requests') as any)
    .update({ status: 'accepted', accepted_at: now, updated_at: now })
    .in('id', body.ids)
    .eq('status', 'pending')
    .select('id')
  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })
  const accepted = (rows ?? []).map((r: any) => r.id as string)
  if (accepted.length > 0) {
    await (admin.from('request_events') as any).insert(accepted.map((id: string) => ({
      request_id: id, status: 'accepted', user_id: user.id, notes: 'Заявката е приета', created_at: now,
    })))
  }
  await logAction({ action: 'request_accept', userId: user.id, userName: profile.display_name, entityType: 'stock_request', entityId: body.ids[0], details: `${accepted.length} продукта` })
  const result: ApproveResult = { accepted: accepted.length, rejected: 0, changed: false, trip_made: false, reason: null }
  return NextResponse.json({ success: true, ...result })
}
