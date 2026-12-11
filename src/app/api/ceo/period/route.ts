import { canSellAt } from '@/lib/stores/kind'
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
import { buildWorkload, type WorkKind } from '@/lib/ceo/workload'
import { readDoneManual, readOpenManual } from '@/lib/ceo/manual-tasks-db'
import { estimateOf, isOverdue, type ManualTask } from '@/lib/ceo/manual-tasks'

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

  // Tasks the CEO gave (20261212_manual_tasks); none before the migration.
  const manualOrNone = (p: Promise<ManualTask[]>) => p.catch(() => [] as ManualTask[])
  const [{ data: users }, { data: stores }, events, manualDone, manualOpen] = await Promise.all([
    admin.from('users').select('id, display_name, email, roles, store_id, is_active'),
    // '*' without a външен склад: it has no turnover and no plan (20261225_external_storage).
    admin.from('stores').select('*').order('name')
      .then((r: any) => ({ ...r, data: (r.data as any[] | null)?.filter(canSellAt) ?? null })),
    // Deliveries received and labels stuck, for the workload: one more day each side, cut by the Sofia day.
    fetchAll<{ type: string; qty: number | null; delivery_id: string; created_by: string | null; created_at: string }>(() => admin
      .from('delivery_events').select('id, type, qty, delivery_id, created_by, created_at')
      .in('type', ['received', 'labelled'])
      .gte('created_at', `${addDays(range.from, -1)}T00:00:00Z`).lte('created_at', `${addDays(range.to, 1)}T23:59:59Z`)
      .order('id')).catch(() => []),
    manualOrNone(readDoneManual(admin, `${addDays(range.from, -1)}T00:00:00Z`, `${addDays(range.to, 1)}T23:59:59Z`)),
    manualOrNone(readOpenManual(admin)),
  ])

  // Натоварване: what each did in the period and what is on their name now.
  const done: Record<string, Partial<Record<WorkKind, number>>> = {}
  const add = (id: string | null | undefined, k: WorkKind, n = 1) => {
    if (!id || n <= 0) return
    const d = (done[id] ||= {})
    d[k] = (d[k] || 0) + n
  }
  const bySeller = sumPeriod(cur, before, 'sold_by')
  for (const [id, x] of Object.entries(bySeller.rows)) add(id, 'sold', x.units)
  const seen = new Set<string>()
  for (const e of events) {
    const day = sofiaDay(e.created_at)
    if (day < range.from || day > range.to) continue
    if (e.type === 'labelled') add(e.created_by, 'labels', Number(e.qty) || 0)
    else if (!seen.has(`${e.created_by}:${e.delivery_id}`)) { seen.add(`${e.created_by}:${e.delivery_id}`); add(e.created_by, 'received') }
  }
  const lateNow: Record<string, number> = {}
  for (const x of tasks?.late || []) if (x.owner_id) lateNow[x.owner_id] = (lateNow[x.owner_id] || 0) + 1
  for (const [id, t] of Object.entries(tasks?.people || {})) {
    add(id, 'packed', t.byKind.pack || 0)
    add(id, 'sent', t.byKind.send || 0)
    add(id, 'accepted', t.byKind.store || 0)
    add(id, 'problems', t.byKind.problem || 0)
  }
  const manualHours: Record<string, number> = {}
  const openHours: Record<string, number> = {}
  const openNow: Record<string, number> = Object.fromEntries(Object.entries(tasks?.people || {}).map(([id, t]) => [id, t.assignedOpen]))
  const now = Date.now()
  for (const m of manualDone) {
    const day = sofiaDay(m.done_at!)
    if (day < range.from || day > range.to) continue
    add(m.assignee_id, 'manual')
    manualHours[m.assignee_id] = (manualHours[m.assignee_id] || 0) + (estimateOf(m) || 0)
  }
  for (const m of manualOpen) {
    openNow[m.assignee_id] = (openNow[m.assignee_id] || 0) + 1
    if (isOverdue(m, now)) lateNow[m.assignee_id] = (lateNow[m.assignee_id] || 0) + 1
    openHours[m.assignee_id] = (openHours[m.assignee_id] || 0) + (estimateOf(m) || 0)
  }
  const workload = buildWorkload({
    people: (users || []).filter((u: any) => u.is_active !== false)
      .map((u: any) => ({ id: u.id, roles: u.roles || [], store_id: u.store_id, active: true })),
    warehouseIds: new Set((stores || []).filter((x: any) => x.is_warehouse).map((x: any) => x.id)),
    done,
    saleDays: Object.fromEntries(Object.entries(bySeller.rows).map(([id, x]) => [id, x.days])),
    openNow,
    lateNow,
    manualHours,
    openHours,
  })

  return NextResponse.json({
    range, prev, today,
    stores: (stores || []).map((s: any, slot: number) => ({ id: s.id, name: s.name, slot, warehouse: !!s.is_warehouse })),
    people: (users || []).map((u: any) => ({
      id: u.id, name: u.display_name || u.email || '—', roles: u.roles || [], store_id: u.store_id, active: u.is_active !== false,
    })),
    byStore,
    bySeller,
    workload,
    deadlines,
    tasks,
    tasksError,
    plan,
    planError,
  })
}
