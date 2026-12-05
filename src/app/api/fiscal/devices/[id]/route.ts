import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceErrorText, fiscalGate } from '@/lib/fiscal/server'
import { deviceUpdateSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'
import { isUuid } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'

/** Change a store's device, or switch it off („Изключи“). Devices are never deleted: receipts point at them. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await fiscalGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const parsed = deviceUpdateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) patch[k] = v === '' ? null : v
  }

  const admin = createAdminClient()
  const { data, error } = await (admin.from('fiscal_devices') as any)
    .update(patch).eq('id', id).select('*').maybeSingle()
  if (error) {
    console.error('fiscal_devices update failed:', JSON.stringify(error))
    return NextResponse.json({ error: deviceErrorText(error) }, { status: error.code === '23505' ? 400 : 500 })
  }
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  await logAction({
    action: 'fiscal_device_changed',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'fiscal_device',
    entityId: id,
    details: `Касов апарат ${data.serial_number}: ${Object.keys(patch).filter(k => k !== 'updated_at' && k !== 'operator_password').join(', ')}${'operator_password' in patch ? ', парола' : ''}`,
  }, admin as any)
  return NextResponse.json(data)
}
