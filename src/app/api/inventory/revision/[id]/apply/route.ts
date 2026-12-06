import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { isUuid } from '@/lib/deliveries/api'
import { revisionGate } from '@/lib/revision/server'

/**
 * POST: „Потвърди“. Every counted difference becomes a correction, in one
 * transaction (stock_count_apply). Products not counted stay as they are.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })

  const admin = createAdminClient()
  const { data: count } = await (admin.from('stock_counts') as any)
    .select('store_id, store:stores(name)').eq('id', id).maybeSingle()
  const { data, error } = await (admin as any).rpc('stock_count_apply', { p_count: id, p_user: gate.user.id })
  if (error) {
    if (error.code === '55000' || error.code === 'P0002') return NextResponse.json({ error: error.message }, { status: 409 })
    console.error('stock_count_apply failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Ревизията не можа да се потвърди. Нищо не е променено.' }, { status: 500 })
  }
  await logAction({
    action: 'stock_count_applied',
    userId: gate.user.id,
    userName: gate.user.name,
    entityType: 'stock_count',
    entityId: id,
    details: `Ревизия №${data.number} на ${count?.store?.name ?? ''}: преброени ${data.lines}, променени ${data.changed} (−${data.minus} / +${data.plus} бр.)`,
  })
  return NextResponse.json({ summary: data })
}
