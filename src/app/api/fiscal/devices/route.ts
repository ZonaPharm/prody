import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceErrorText, fiscalGate, readDevices } from '@/lib/fiscal/server'
import { deviceSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'
import { logAction } from '@/lib/audit'

/** Настройки → Касови апарати: every store's device (admins). */
export async function GET() {
  const gate = await fiscalGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const admin = createAdminClient()
  const { data, error } = await readDevices(columns => (admin.from('fiscal_devices') as any)
    .select(columns)
    .order('created_at'), 'id, store_id, printer_id, serial_number, bridge_url, operator, operator_password, model, card_terminal, is_active, next_sale_seq, created_at, updated_at')
  if (error) return NextResponse.json({ error: 'Касовите апарати не са включени в базата (миграцията не е пусната)' }, { status: 500 })
  return NextResponse.json(data ?? [])
}

export async function POST(request: Request) {
  const gate = await fiscalGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const parsed = deviceSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const d = parsed.data

  const admin = createAdminClient()
  const { data, error } = await (admin.from('fiscal_devices') as any)
    .insert({
      store_id: d.store_id,
      printer_id: d.printer_id,
      serial_number: d.serial_number,
      bridge_url: d.bridge_url,
      operator: d.operator || null,
      operator_password: d.operator_password || null,
      model: d.model || null,
      card_terminal: d.card_terminal,
      ...(d.card_manual ? { card_manual: true } : {}),
      is_active: d.is_active,
      created_by: gate.user.id,
    })
    .select('*')
    .single()
  if (error) {
    console.error('fiscal_devices insert failed:', JSON.stringify(error))
    return NextResponse.json({ error: deviceErrorText(error) }, { status: error.code === '23505' ? 400 : 500 })
  }
  await logAction({
    action: 'fiscal_device_added',
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'fiscal_device',
    entityId: data.id,
    details: `Касов апарат ${data.serial_number} (${data.printer_id})`,
  })
  return NextResponse.json(data)
}
