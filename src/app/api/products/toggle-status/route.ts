import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { logAction } from '@/lib/audit'
import { isHasStockError } from '@/lib/products/clear-stock'

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { product_id, status } = await request.json()
  if (!product_id || !['active', 'inactive'].includes(status)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { data: product, error } = await (supabase.from('products') as any)
    .update({ status, inactive_reason: status === 'active' ? null : undefined })
    .eq('id', product_id)
    .select('name')
    .maybeSingle()

  if (error) {
    // A product with stock does not go inactive (migration 20270106_product_stock_guard):
    // the screen sends the person to „Първо разчистете наличността“ on the product page.
    if (isHasStockError(error)) {
      return NextResponse.json({ error: error.message, has_stock: true }, { status: 409 })
    }
    return NextResponse.json({ error: 'Грешка при обновяване' }, { status: 500 })
  }
  await logAction({
    action: status === 'active' ? 'product_activated' : 'product_deactivated',
    userId: user.id, entityType: 'product', entityId: product_id, details: product?.name,
  })

  return NextResponse.json({ ok: true, status })
}
