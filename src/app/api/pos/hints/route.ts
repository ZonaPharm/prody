import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canSell } from '@/lib/roles'
import { sofiaToday } from '@/lib/date-utils'
import { dailyHints } from '@/lib/pos/daily-hints-data'
import { loadExpiry } from '@/lib/expiry/expiry-data'
import { expiredByProduct, type ExpiryItem } from '@/lib/expiry/expiry'

export const dynamic = 'force-dynamic'

/**
 * „Днес може да предложите“ in Каса: today's few slow products of a store, with
 * a line on how to offer them. For anyone who may sell. Only names, price, units
 * in the store and the reading texts go out: no purchase price, no sums.
 * `expired`: products with expired units in the store, for the till's note when
 * one goes into the cart (it does not stop the sale).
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
    const db = createAdminClient()
    const expiry = await loadExpiry(db, storeId, today).catch((e): ExpiryItem[] => {
      console.error('pos/hints: expiry', e instanceof Error ? e.message : JSON.stringify(e))
      return []
    })
    const hints = await dailyHints(db, storeId, today, expiry)
    return NextResponse.json({ day: today, hints, expired: expiredByProduct(expiry) })
  } catch (err) {
    console.error('pos/hints', err)
    return NextResponse.json({ error: 'Не можа да се прочете' }, { status: 500 })
  }
}
