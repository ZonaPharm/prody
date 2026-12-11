import { isShop } from '@/lib/stores/kind'
import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { isCeo } from '@/lib/roles'
import { canSeeFigures } from '@/lib/reports/figures-access'
import { buildTurnover, isGrain, rangeStart, sumSalesByDay, type DayRow } from '@/lib/reports/turnover'

export const dynamic = 'force-dynamic'

// The database function is not there yet (migration 20261202 not run).
const isMissingFunction = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'PGRST202' || code === '42883'
}

/**
 * GET /api/reports/turnover?grain=day|week|month[&profit=1]
 *
 * Turnover per store and in total over the last periods (Табло): the CEO, and
 * admins only while the CEO lets them (lib/reports/figures-access).
 * With profit=1 also profit and margin: CEO only (Владимир, 2026-12-02: admins
 * see the turnover, only the CEO sees profit, margin and people).
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('role, roles').eq('id', user.id).single()
  if (profile?.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await canSeeFigures(profile))) return NextResponse.json({ error: 'Само за CEO' }, { status: 403 })

  const { searchParams } = new URL(request.url)
  const grain = searchParams.get('grain') || 'week'
  if (!isGrain(grain)) return NextResponse.json({ error: 'Непознат период' }, { status: 400 })
  const wantProfit = searchParams.get('profit') === '1'
  if (wantProfit && !isCeo(profile)) return NextResponse.json({ error: 'Само за CEO' }, { status: 403 })

  const today = sofiaToday()
  const from = rangeStart(grain, today)
  const admin = createAdminClient()

  // The sums come back one row per day, store and seller: past PostgREST's
  // 1000-row cap for a year, so page through them.
  const rpcAll = (fn: string) => fetchAll<DayRow>(() => (admin as any)
    .rpc(fn, { p_from: from, p_to: today })
    .order('sale_date').order('store_id').order('sold_by'))

  let rows: DayRow[]
  if (wantProfit) {
    try {
      rows = await rpcAll('sales_profit_by_day')
    } catch (error) {
      return NextResponse.json({
        error: isMissingFunction(error) ? 'Печалбата още не е в базата: пуснете миграцията 20261202_ceo_role_turnover.sql' : (error as any)?.message,
      }, { status: 500 })
    }
  } else {
    try {
      rows = await rpcAll('sales_turnover_by_day')
    } catch (error) {
      if (!isMissingFunction(error)) return NextResponse.json({ error: (error as any)?.message }, { status: 500 })
      // Before the migration: sum the sales rows here (slower, same result).
      const sales = await fetchAll<any>(() => (admin.from('sales') as any)
        .select('sale_date, store_id, quantity, sale_price')
        .gte('sale_date', from)
        .lte('sale_date', today)
        .eq('voided', false)
        .order('id'))
      rows = sumSalesByDay(sales)
    }
  }

  // Every active store that sells, plus any other store that sold in the
  // period (Офис when someone sells there, a store closed since).
  // '*': is_external_storage (20261225) may not be there yet; a външен склад never sells.
  const { data: storeRows } = await (admin.from('stores') as any).select('*').order('name')
  const sold = new Set(rows.filter(r => Number(r.revenue) !== 0).map(r => r.store_id))
  // slot: a store's place among all stores by name, so it keeps its colour
  // whichever stores a view shows (colour follows the store, not its rank).
  const stores = ((storeRows || []) as { id: string; name: string; is_warehouse: boolean | null; is_active: boolean | null; is_external_storage?: boolean | null }[])
    .map((s, slot) => ({ ...s, slot }))
    .filter(s => (s.is_active !== false && isShop(s)) || sold.has(s.id))
    .map(s => ({ id: s.id, name: s.name, slot: s.slot }))

  // CEO: per seller too, with names (only the CEO's view carries people).
  const view = buildTurnover(rows, grain, today, stores.map(s => s.id), wantProfit, wantProfit)
  let sellers: { id: string; name: string; store_id: string | null }[] | undefined
  if (wantProfit) {
    const ids = Object.keys(view.bySeller || {})
    const people = ids.length
      ? await fetchByIds<any>(chunk => (admin.from('users') as any).select('id, display_name, email, store_id').in('id', chunk), ids)
      : []
    sellers = people.map((u: any) => ({ id: u.id, name: u.display_name || u.email || '—', store_id: u.store_id ?? null }))
  }
  return NextResponse.json({ ...view, stores, sellers })
}
