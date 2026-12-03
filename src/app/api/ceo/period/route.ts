import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { addDays, previousRange, rangeError, type Range } from '@/lib/ceo/period'
import { mergeRows, sumPeriod, type SumRow } from '@/lib/ceo/period-sums'
import { buildTaskReport, type TimelineRow } from '@/lib/ceo/tasks-report'
import { readDeadlines } from '@/lib/ceo/deadlines-db'
import { buildPlan, monthOf, monthsIn, type Target } from '@/lib/ceo/plan'

export const dynamic = 'force-dynamic'

// Sofia calendar day of a timestamp, YYYY-MM-DD.
const sofiaDay = (ts: string) => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })

/**
 * GET /api/ceo/period?from=YYYY-MM-DD&to=YYYY-MM-DD — CEO only.
 * For the chosen period: turnover and profit per store and per employee
 * against the period before, and the tasks: what is late now, what each
 * person finished (in time or late) and what was given to whom.
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const today = sofiaToday()
  const range: Range = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  const bad = rangeError(range, today)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })
  const prev = previousRange(range)
  const admin = createAdminClient() as any

  const rpcAll = (fn: string, r: Range) => fetchAll<SumRow>(() => admin
    .rpc(fn, { p_from: r.from, p_to: r.to })
    .order('sale_date').order('store_id').order('sold_by'))

  let cur: SumRow[]
  let before: SumRow[]
  try {
    const [units, costs, prevUnits] = await Promise.all([
      rpcAll('sales_turnover_by_day', range),
      rpcAll('sales_profit_by_day', range),
      rpcAll('sales_turnover_by_day', prev),
    ])
    cur = mergeRows(units, costs)
    before = prevUnits
  } catch (e) {
    return NextResponse.json({
      error: isMissingDbObject(e) ? 'Справките още не са в базата: пуснете миграцията 20261202_ceo_role_turnover.sql' : (e as any)?.message,
    }, { status: 500 })
  }

  // Tasks: missing migration = no task report yet, the rest still shows.
  let tasks: ReturnType<typeof buildTaskReport> | null = null
  let tasksError: string | null = null
  let deadlines = {}
  try {
    deadlines = await readDeadlines(admin)
    const rows = await fetchAll<TimelineRow>(() => admin
      .rpc('task_timeline', { p_since: `${addDays(range.from, -1)}T00:00:00Z` })
      .order('kind').order('ref_id'))
    const withDays = rows.map(r => ({
      ...r,
      done_day: r.done_at ? sofiaDay(r.done_at) : null,
      started_day: r.started_at ? sofiaDay(r.started_at) : null,
    }))
    tasks = buildTaskReport(withDays, deadlines, range, Date.now())
  } catch (e) {
    tasksError = isMissingDbObject(e) ? 'Сроковете още не са в базата: пуснете миграцията 20261207_ceo_task_deadlines.sql' : ((e as any)?.message || 'Грешка')
  }

  // The plan: missing migration = no plan yet.
  let plan: ReturnType<typeof buildPlan> | null = null
  let planError: string | null = null
  const byStore = sumPeriod(cur, before, 'store_id')
  try {
    const months = [...new Set([...monthsIn(range).map(m => m.month), monthOf(today)])]
    const { data: targets, error } = await admin.from('store_targets').select('store_id, month, revenue').in('month', months)
    if (error) throw error
    let monthToDate: Record<string, number> = {}
    if (range.to === today) {
      const mtd: Range = { from: monthOf(today), to: today }
      const rows = mtd.from === range.from ? cur : await rpcAll('sales_turnover_by_day', mtd)
      monthToDate = Object.fromEntries(Object.entries(sumPeriod(rows, [], 'store_id').rows).map(([id, x]) => [id, x.revenue]))
    }
    const ids = [...new Set([...(targets || []).map((t: Target) => t.store_id), ...Object.keys(byStore.rows)])]
    plan = buildPlan(targets || [], range, Object.fromEntries(Object.entries(byStore.rows).map(([id, x]) => [id, x.revenue])), ids, today, monthToDate)
  } catch (e) {
    planError = isMissingDbObject(e) ? 'Планът още не е в базата: пуснете миграцията 20261208_ceo_store_targets.sql' : ((e as any)?.message || 'Грешка')
  }

  const [{ data: users }, { data: stores }] = await Promise.all([
    admin.from('users').select('id, display_name, email, roles, store_id, is_active'),
    admin.from('stores').select('id, name, is_warehouse').order('name'),
  ])

  return NextResponse.json({
    range, prev, today,
    stores: (stores || []).map((s: any, slot: number) => ({ id: s.id, name: s.name, slot, warehouse: !!s.is_warehouse })),
    people: (users || []).map((u: any) => ({
      id: u.id, name: u.display_name || u.email || '—', roles: u.roles || [], store_id: u.store_id, active: u.is_active !== false,
    })),
    byStore,
    bySeller: sumPeriod(cur, before, 'sold_by'),
    deadlines,
    tasks,
    tasksError,
    plan,
    planError,
  })
}
