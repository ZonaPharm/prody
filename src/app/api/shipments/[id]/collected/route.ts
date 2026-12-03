import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { isUuid, rpcFailure } from '@/lib/deliveries/api'
import { deliveriesActive } from '@/lib/deliveries/feature'

/**
 * "Взех го": the store took from the courier what it was to take. Any active account
 * may call it; the database lets through only a user of the shipment's store or an admin.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!deliveriesActive()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any)
    .select('id, display_name, is_active')
    .eq('id', user.id)
    .single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })

  const { data, error } = await (createAdminClient() as any).rpc('mark_shipment_collected', { p_shipment_id: id, p_user: profile.id })
  if (error) return rpcFailure('mark_shipment_collected', error, 'Не беше отбелязано')
  if (data?.collected) {
    await logAction({
      action: 'shipment_collected',
      userId: profile.id,
      userName: profile.display_name,
      entityType: 'shipment',
      entityId: id,
    }, supabase as any)
  }
  return NextResponse.json({ success: true, ...data })
}
