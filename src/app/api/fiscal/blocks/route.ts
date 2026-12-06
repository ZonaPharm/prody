import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceById, fiscalGate, storeAllowed } from '@/lib/fiscal/server'
import { BLOCK_SIZE } from '@/lib/fiscal/unp'
import { isUuid } from '@/lib/deliveries/api'

/**
 * Hands the seller the next block of sale numbers (УНП) on a store's device, so the
 * till can print receipts without internet. The till asks while it is online and
 * fewer than REFILL_BELOW numbers are left.
 */
export async function POST(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response

  const body = await request.json().catch(() => ({}))
  const deviceId = body?.device_id
  if (!isUuid(deviceId)) return NextResponse.json({ error: 'Невалиден касов апарат' }, { status: 400 })

  const device = await deviceById(deviceId)
  if (!device || !device.is_active) return NextResponse.json({ error: 'Касовият апарат не е включен' }, { status: 404 })
  if (!(await storeAllowed(gate.supabase, device.store_id))) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('fiscal_reserve_block', {
    p_device: device.id,
    p_user: gate.user.id,
    p_count: BLOCK_SIZE,
  })
  if (error || !data) {
    console.error('fiscal_reserve_block failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Номерата за бонове не можаха да се вземат' }, { status: 500 })
  }
  return NextResponse.json({
    device_id: device.id,
    serial: device.serial_number,
    code: data.operator_code,
    seq_from: Number(data.seq_from),
    seq_to: Number(data.seq_to),
  })
}
