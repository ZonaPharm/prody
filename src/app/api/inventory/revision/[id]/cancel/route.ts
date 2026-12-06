import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { revisionGate } from '@/lib/revision/server'

/** POST: drops an open revision. Nothing in the stock changes. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })

  const admin = createAdminClient()
  const { error } = await (admin as any).rpc('stock_count_cancel', { p_count: id, p_user: gate.user.id })
  if (error) {
    if (error.code === '55000') return NextResponse.json({ error: error.message }, { status: 409 })
    console.error('stock_count_cancel failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Ревизията не можа да се откаже' }, { status: 500 })
  }
  await logAction({
    action: 'stock_count_cancelled',
    userId: gate.user.id,
    userName: gate.user.name,
    entityType: 'stock_count',
    entityId: id,
    details: 'Отказана ревизия (наличностите не са променени)',
  })
  return NextResponse.json({ ok: true })
}
