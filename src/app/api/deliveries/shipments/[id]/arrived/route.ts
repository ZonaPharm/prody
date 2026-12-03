import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { deliveriesGate, isUuid, rpcFailure } from '@/lib/deliveries/api'

/**
 * "Куриерът я достави": a shipment that was "при куриера" is now in the store and
 * sells there. Typed by hand from the courier's tracking until their API reports it.
 * The store still ticks its checklist afterwards, as with our own driver.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('mark_shipment_arrived', {
    p_shipment_id: id,
    p_user: gate.user.id,
    p_source: 'admin',
  })
  if (error) return rpcFailure('mark_shipment_arrived', error, 'Пратката не беше отбелязана като получена')

  if (data?.arrived) {
    await logAction({
      action: 'shipment_arrived',
      userId: gate.user.id,
      userName: gate.user.display_name,
      entityType: 'shipment',
      entityId: id,
      details: `Получена от куриера: ${data.units ?? 0} бр.`,
    }, gate.supabase as any)
  }
  return NextResponse.json({ success: true, ...data })
}
