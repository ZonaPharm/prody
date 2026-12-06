import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { revisionGate } from '@/lib/revision/server'

/**
 * POST {product_id, qty}: what was counted for one product (qty null clears it).
 * Answers with the line as stored: the database keeps next to it what should
 * have been on the shelf at this moment.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  const body = await request.json().catch(() => null)
  const productId = body?.product_id
  const qty = body?.qty
  if (!isUuid(id) || !isUuid(productId)) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })
  if (qty !== null && !(Number.isInteger(qty) && qty >= 0 && qty <= 100000)) {
    return NextResponse.json({ error: 'Невалидна бройка' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('stock_count_set', {
    p_count: id, p_product: productId, p_qty: qty, p_user: gate.user.id,
  })
  if (error) {
    if (error.code === '55000') return NextResponse.json({ error: error.message, closed: true }, { status: 409 })
    if (error.code === 'P0002' || error.code === '22023') return NextResponse.json({ error: error.message }, { status: 400 })
    console.error('stock_count_set failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Бройката не можа да се запише' }, { status: 500 })
  }
  return NextResponse.json({
    line: data ? {
      counted: data.counted_qty,
      expectedAtCount: data.system_qty,
      countedAt: data.counted_at,
      countedBy: gate.user.name,
    } : null,
  })
}
