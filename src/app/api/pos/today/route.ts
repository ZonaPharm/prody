import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canSell } from '@/lib/roles'
import { sofiaToday } from '@/lib/date-utils'
import { fetchAll } from '@/lib/fetch-all'
import { sumByPayment, type PayRow } from '@/lib/pos/today-totals'

export const dynamic = 'force-dynamic'

/**
 * „Днес“ in Каса: the signed-in seller's OWN sales today in this store, in cash
 * and by card (Владимир, 11.12.2026: only their own, not the whole store's).
 * Сторно (also a partial one) is left out.
 */
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('is_active, role, roles').eq('id', user.id).single()
  if (!profile || profile.is_active === false || !canSell(profile)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const storeId = request.nextUrl.searchParams.get('store') || ''
  if (!/^[0-9a-f-]{36}$/i.test(storeId)) return NextResponse.json({ error: 'Изберете обект' }, { status: 400 })

  const today = sofiaToday()
  try {
    const admin = createAdminClient()
    const rows = await fetchAll<PayRow>(() => (admin.from('sales') as any)
      .select('id, quantity, sale_price, payment_method, sale_group_id, voided')
      .eq('sold_by', user.id)
      .eq('store_id', storeId)
      .eq('sale_date', today)
      .eq('voided', false)
      .order('id'))
    return NextResponse.json({ day: today, store: storeId, mine: sumByPayment(rows) }, {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    console.error('pos/today', err)
    return NextResponse.json({ error: 'Не можа да се прочете' }, { status: 500 })
  }
}
