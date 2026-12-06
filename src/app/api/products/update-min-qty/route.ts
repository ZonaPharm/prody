import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { logAction } from '@/lib/audit'

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id, min_quantity } = await request.json()
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })

  const qty = Number(min_quantity)
  if (!Number.isInteger(qty) || qty < 0) return NextResponse.json({ error: 'Цяло число, 0 или повече' }, { status: 400 })

  const { data: product, error } = await (supabase.from('products') as any)
    .update({ min_quantity: qty })
    .eq('id', id)
    .select('name')
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logAction({
    action: 'product_min_qty', userId: user.id, entityType: 'product', entityId: id,
    details: `${product?.name ?? ''}: мин. ${qty}`.trim(),
  })

  return NextResponse.json({ success: true })
}
