import { canSellAt } from '@/lib/stores/kind'
import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaDaysAgo, sofiaToday } from '@/lib/date-utils'
import { isCeo } from '@/lib/roles'
import { dayCount, rangeError } from '@/lib/ceo/period'
import { sellerStrengths, staleByStore, topProductsByStore, type ProductSaleRow, type StaleRow } from '@/lib/reports/ceo-insights'

export const dynamic = 'force-dynamic'

const STALE_DAYS = 60
const isMissingFunction = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'PGRST202' || code === '42883'
}

/**
 * GET /api/reports/ceo-insights?from=&to= (or ?days=30|90) — CEO only.
 * What sells where, what each seller sells more of than the colleagues, and
 * what stagnates in each store (stock there 60+ days, not sold there in 60 days).
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('role, roles').eq('id', user.id).single()
  if (!isCeo(profile)) return NextResponse.json({ error: 'Само за CEO' }, { status: 403 })

  const { searchParams } = new URL(request.url)
  // The period of „Развитие“ (from–to), or the last 30/90 days.
  let days = searchParams.get('days') === '90' ? 90 : 30
  let from = sofiaDaysAgo(days - 1)
  let to = sofiaToday()
  const asked = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  if (asked.from || asked.to) {
    const bad = rangeError(asked, to)
    if (bad) return NextResponse.json({ error: bad }, { status: 400 })
    ;({ from, to } = asked)
    days = dayCount(asked)
  }
  const admin = createAdminClient() as any

  let sales: ProductSaleRow[]
  let stale: StaleRow[]
  try {
    ;[sales, stale] = await Promise.all([
      fetchAll<ProductSaleRow>(() => admin.rpc('sales_by_product', { p_from: from, p_to: to })
        .order('store_id').order('sold_by').order('product_id')),
      fetchAll<StaleRow>(() => admin.rpc('stale_stock', { p_days: STALE_DAYS })
        .order('store_id').order('product_id')),
    ])
  } catch (error) {
    return NextResponse.json({
      error: isMissingFunction(error) ? 'Тези справки още не са в базата: пуснете миграцията 20261202_ceo_role_turnover.sql' : (error as any)?.message,
    }, { status: 500 })
  }

  const top = topProductsByStore(sales)
  const strengths = sellerStrengths(sales)
  const staleSummary = staleByStore(stale)

  const productIds = new Set<string>()
  Object.values(top).forEach(l => l.forEach(p => productIds.add(p.product_id)))
  Object.values(strengths).forEach(l => l.forEach(p => productIds.add(p.product_id)))
  Object.values(staleSummary).forEach(s => s.top.forEach(p => productIds.add(p.product_id)))
  const sellerIds = Object.keys(strengths)

  const [products, people, { data: storeRows }] = await Promise.all([
    productIds.size ? fetchByIds<any>(chunk => admin.from('products').select('id, name').in('id', chunk), [...productIds]) : [],
    sellerIds.length ? fetchByIds<any>(chunk => admin.from('users').select('id, display_name, email').in('id', chunk), sellerIds) : [],
    admin.from('stores').select('*').order('name')
      .then((r: any) => ({ ...r, data: (r.data as any[] | null)?.filter(canSellAt) ?? null })),
  ])

  return NextResponse.json({
    days, from, to, staleDays: STALE_DAYS,
    stores: (storeRows || []).map((s: any, slot: number) => ({ id: s.id, name: s.name, slot })),
    productNames: Object.fromEntries(products.map((p: any) => [p.id, p.name])),
    sellerNames: Object.fromEntries(people.map((u: any) => [u.id, u.display_name || u.email || '—'])),
    top,
    strengths,
    stale: staleSummary,
  })
}
