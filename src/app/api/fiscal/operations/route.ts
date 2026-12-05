import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceById, fiscalGate, storeAllowed } from '@/lib/fiscal/server'
import { operationSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'
import { logAction } from '@/lib/audit'

const KIND_TEXT: Record<string, string> = {
  xreport: 'X отчет', zreport: 'Z отчет', deposit: 'Внесени пари', withdraw: 'Изнесени пари', duplicate: 'Дубликат на бон',
}

/** Writes down an X/Z report, money in/out or a duplicate done on a store's device from the till. */
export async function POST(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response

  const parsed = operationSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const op = parsed.data

  const device = await deviceById(op.device_id)
  if (!device) return NextResponse.json({ error: 'Касовият апарат не е намерен' }, { status: 404 })
  if (!(await storeAllowed(gate.supabase, device.store_id))) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }
  if ((op.kind === 'deposit' || op.kind === 'withdraw') && !op.amount) {
    return NextResponse.json({ error: 'Липсва сума' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { error } = await (admin.from('fiscal_operations') as any).insert({
    device_id: device.id,
    store_id: device.store_id,
    kind: op.kind,
    amount: op.amount ?? null,
    ok: op.ok,
    message: op.message ?? null,
    done_at: op.done_at,
    created_by: gate.user.id,
  })
  if (error) {
    console.error('fiscal_operations insert failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
  }
  await logAction({
    action: `fiscal_${op.kind}`,
    userId: gate.user.id,
    userName: gate.user.display_name,
    entityType: 'fiscal_device',
    entityId: device.id,
    details: `${KIND_TEXT[op.kind]}${op.amount ? ` ${op.amount.toFixed(2)} €` : ''}${op.ok ? '' : ` — неуспешно: ${op.message ?? ''}`}`,
  }, admin as any)
  return NextResponse.json({ success: true })
}
