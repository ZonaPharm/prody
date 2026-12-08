import { fetchAll } from '@/lib/fetch-all'
import { staleByStore, type StaleRow } from '@/lib/reports/ceo-insights'
import { readOpenTasks, readPeople, readStoreNames } from './reminders-db'
import { withStoreOwnersDb } from './store-owner-db'
import { lastReminders, mayTake, sofiaDay, taskLink, taskTitle, waitsFor, type OpenTask, type Person } from './reminders'
import { actTotals, freePeople, whoDidWhat, type Act, type ActKind } from './brief'
import { GROUP_LABEL, groupOf, type WorkGroup } from './workload'
import { estimateOf, isOverdue, type ManualTask } from './manual-tasks'
import { readOpenManual } from './manual-tasks-db'
import type { TaskKind } from './tasks-report'

/**
 * Reads behind the CEO's morning brief on „Развитие“ (service-role client, the
 * page checks the CEO role first). Each part fails on its own: a missing
 * migration empties that part, the rest still shows.
 */

type Admin = any

export const BRIEF_STALE_DAYS = 60
/** A store's request with no answer for this long is „застоява“. */
export const REQUEST_STALE_HOURS = 24

export type BriefTask = {
  key: string
  kind: TaskKind
  ref: string
  title: string
  waitsFor: string
  ownerId: string | null
  /** On someone's name only by the store rule (store-owner.ts), not taken. */
  auto?: OpenTask['auto']
  waited: number
  over: number | null
  deadline: number | null
  reminded: { at: string; auto: boolean; count: number } | null
  /** Who „Възложи“ may give it to; empty for sending (that is the trip's driver). */
  candidates: { id: string; name: string }[]
  href: string
}

export type BriefData = {
  late: BriefTask[]
  unowned: BriefTask[]
  noDriver: BriefTask[]
  tasksError: string | null
  stale: { storeId: string; name: string; count: number; value: number }[]
  staleDays: number
  requests: { storeId: string; name: string; count: number; oldest: string }[]
  acts: { userId: string; name: string; text: string }[]
  actTotals: Partial<Record<ActKind, number>>
  /** Tasks the CEO gave directly, still open (migration 20261212_manual_tasks). */
  manual: BriefManual[]
  manualError: string | null
  /** Nothing on their name now, by group. */
  free: BriefPerson[]
  /** Everyone a task can be given to (active accounts, not the CEO), by group. */
  people: BriefPerson[]
  /** „Табло по хора“: every open task from the work, owned or not. */
  board: BriefTask[]
  /** Sofia days: today and yesterday (the start of „Вчера и днес“). */
  today: string
  since: string
}

export type BriefPerson = { id: string; name: string; group: WorkGroup; place: string }

export type BriefManual = {
  id: string
  title: string
  note: string | null
  assigneeId: string
  assignee: string
  estimate: number | null
  dueAt: string | null
  overdue: boolean
  reminded: { at: string; auto: boolean; count: number } | null
}

const CEO_VIEW: Person = { id: '', name: '', roles: ['admin'], active: true }

function briefTask(t: OpenTask, people: Person[], stores: Record<string, string>, reminded: ReturnType<typeof lastReminders>): BriefTask {
  const name = (id: string) => people.find(p => p.id === id)?.name ?? null
  return {
    key: t.key,
    kind: t.kind,
    ref: t.ref,
    title: taskTitle(t, id => stores[id] ?? 'магазин'),
    waitsFor: waitsFor(t, name),
    ownerId: t.ownerId,
    ...(t.auto ? { auto: t.auto } : {}),
    waited: t.waited,
    over: t.over,
    deadline: t.deadline,
    reminded: reminded[t.key] ?? null,
    candidates: t.kind === 'send' ? [] : people
      .filter(p => mayTake(p, t.kind, t.storeIds) && p.id !== t.ownerId)
      .map(p => ({ id: p.id, name: p.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'bg')),
    href: taskLink(t, CEO_VIEW),
  }
}

const err = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  if (code === 'PGRST202' || code === '42883' || code === '42P01' || code === 'PGRST205') return 'Задачите още не са в базата: пуснете миграциите 20261209_task_claims.sql и 20261211_task_reminders.sql'
  return (e as any)?.message || 'Грешка'
}

function log<T>(what: string, empty: T) {
  return (e: unknown): T => {
    console.error(`brief: ${what} failed:`, e instanceof Error ? e.message : JSON.stringify(e))
    return empty
  }
}

/** Everything done since yesterday 00:00 Sofia: who filed and did what. */
async function readActs(admin: Admin, now: number, sinceDay: string): Promise<Act[]> {
  // A little more than two days back, then cut to the Sofia day in JS.
  const from = new Date(now - 50 * 3600000).toISOString()
  const keep = (at: string | null | undefined) => !!at && sofiaDay(at) >= sinceDay
  const rows = <T,>(what: string, q: () => any) => fetchAll<T>(q).catch(log<T[]>(what, []))

  const [requests, signals, leaves, events, packed, sent, accepted] = await Promise.all([
    rows<any>('requests', () => admin.from('stock_requests').select('id, requested_by, created_at').gte('created_at', from).order('id')),
    rows<any>('signals', () => admin.from('delivery_signals').select('id, created_by, created_at').gte('created_at', from).order('id')),
    // Отпуски come with migration 20261214_employee_leave.sql (it may not be there).
    fetchAll<any>(() => admin.from('leave_requests').select('id, user_id, created_at').gte('created_at', from).order('id')).catch(() => []),
    rows<any>('events', () => admin.from('delivery_events').select('id, type, qty, delivery_id, created_by, created_at')
      .in('type', ['received', 'labelled']).gte('created_at', from).order('id')),
    rows<any>('packed', () => admin.from('shipments').select('id, packed_by, packed_at').gte('packed_at', from).order('id')),
    rows<any>('sent', () => admin.from('shipments').select('id, sent_by, sent_at').gte('sent_at', from).order('id')),
    rows<any>('accepted', () => admin.from('shipments').select('id, received_by, received_at').gte('received_at', from).order('id')),
  ])

  const acts: Act[] = []
  for (const r of requests) if (keep(r.created_at)) acts.push({ user_id: r.requested_by, kind: 'request' })
  for (const r of signals) if (keep(r.created_at)) acts.push({ user_id: r.created_by, kind: 'signal' })
  for (const r of leaves) if (keep(r.created_at)) acts.push({ user_id: r.user_id, kind: 'leave' })
  // A delivery is received line by line: one per person and delivery.
  const received = new Set<string>()
  for (const e of events) {
    if (!keep(e.created_at)) continue
    if (e.type === 'labelled') acts.push({ user_id: e.created_by, kind: 'labelled', n: Math.max(0, Number(e.qty) || 0) })
    else if (!received.has(`${e.created_by}:${e.delivery_id}`)) {
      received.add(`${e.created_by}:${e.delivery_id}`)
      acts.push({ user_id: e.created_by, kind: 'received' })
    }
  }
  for (const s of packed) if (keep(s.packed_at)) acts.push({ user_id: s.packed_by, kind: 'packed' })
  for (const s of sent) if (keep(s.sent_at)) acts.push({ user_id: s.sent_by, kind: 'sent' })
  for (const s of accepted) if (keep(s.received_at)) acts.push({ user_id: s.received_by, kind: 'accepted' })
  return acts.filter(a => a.kind !== 'labelled' || (a.n ?? 0) > 0)
}

export async function loadBrief(admin: Admin, now = Date.now()): Promise<BriefData> {
  const today = sofiaDay(now)
  const y = new Date(`${today}T12:00:00Z`)
  y.setUTCDate(y.getUTCDate() - 1)
  const since = y.toISOString().slice(0, 10)

  const [people, stores, warehouses] = await Promise.all([
    readPeople(admin).catch(log<Person[]>('people', [])),
    readStoreNames(admin).catch(log<Record<string, string>>('stores', {})),
    admin.from('stores').select('id').eq('is_warehouse', true)
      .then(({ data }: any) => new Set<string>((data ?? []).map((x: any) => x.id)), () => new Set<string>()),
  ])
  let manualRows: ManualTask[] = []
  let manualError: string | null = null
  try {
    manualRows = await readOpenManual(admin)
  } catch (e) {
    manualError = (e as any)?.code === '42P01' || (e as any)?.code === 'PGRST205'
      ? 'Ръчните задачи още не са в базата: пуснете миграцията 20261212_manual_tasks.sql' : ((e as any)?.message || 'Грешка')
  }

  let tasks: OpenTask[] = []
  let tasksError: string | null = null
  let reminded: ReturnType<typeof lastReminders> = {}
  try {
    tasks = await withStoreOwnersDb(admin, await readOpenTasks(admin, now), people, now)
    const { data, error } = await admin.from('task_reminders')
      .select('kind, ref_id, reminded_at, by_user')
      .gte('reminded_at', new Date(now - 30 * 86400000).toISOString())
      .order('reminded_at', { ascending: false })
      .limit(5000)
    if (error) throw error
    reminded = lastReminders(data ?? [])
  } catch (e) {
    tasksError = err(e)
  }

  const [staleRows, requestRows, acts] = await Promise.all([
    fetchAll<StaleRow>(() => admin.rpc('stale_stock', { p_days: BRIEF_STALE_DAYS }).order('store_id').order('product_id'))
      .catch(log<StaleRow[]>('stale stock', [])),
    fetchAll<any>(() => admin.from('stock_requests').select('id, store_id, created_at')
      .eq('status', 'pending').lte('created_at', new Date(now - REQUEST_STALE_HOURS * 3600000).toISOString()).order('id'))
      .catch(log<any[]>('waiting requests', [])),
    readActs(admin, now, since),
  ])

  const bt = (t: OpenTask) => briefTask(t, people, stores, reminded)
  const stale = Object.entries(staleByStore(staleRows))
    .map(([storeId, s]) => ({ storeId, name: stores[storeId] ?? '—', count: s.count, value: s.value }))
    .sort((a, b) => b.value - a.value)
  const reqBy = new Map<string, { count: number; oldest: string }>()
  for (const r of requestRows) {
    const cur = reqBy.get(r.store_id) ?? { count: 0, oldest: r.created_at }
    cur.count++
    if (r.created_at < cur.oldest) cur.oldest = r.created_at
    reqBy.set(r.store_id, cur)
  }
  const nameOf = (id: string) => people.find(p => p.id === id)?.name ?? '—'
  const place = (p: Person) => (p.store_id && stores[p.store_id]) || GROUP_LABEL[groupOf(p, warehouses)]
  const busy = new Set<string>([
    ...tasks.map(t => t.ownerId).filter(Boolean) as string[],
    ...manualRows.map(m => m.assignee_id),
  ])
  const order: WorkGroup[] = ['office', 'stores', 'admins']
  const person = (p: Person): BriefPerson => ({ id: p.id, name: p.name, group: groupOf(p, warehouses), place: place(p) })
  const byGroup = (a: BriefPerson, b: BriefPerson) => order.indexOf(a.group) - order.indexOf(b.group) || a.name.localeCompare(b.name, 'bg')

  return {
    late: tasks.filter(t => t.over != null).map(bt),
    unowned: tasks.filter(t => t.over == null && !t.ownerId && t.kind !== 'send').map(bt),
    noDriver: tasks.filter(t => t.over == null && !t.ownerId && t.kind === 'send').map(bt),
    tasksError,
    stale,
    staleDays: BRIEF_STALE_DAYS,
    requests: [...reqBy].map(([storeId, v]) => ({ storeId, name: stores[storeId] ?? '—', ...v })).sort((a, b) => b.count - a.count),
    acts: whoDidWhat(acts).map(p => ({ userId: p.userId, name: nameOf(p.userId), text: p.text })),
    actTotals: actTotals(acts),
    manual: manualRows.map(m => ({
      id: m.id, title: m.title, note: m.note, assigneeId: m.assignee_id, assignee: nameOf(m.assignee_id),
      estimate: estimateOf(m), dueAt: m.due_at, overdue: isOverdue(m, now), reminded: reminded[`manual:${m.id}`] ?? null,
    })).sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9')),
    manualError,
    free: tasksError ? [] : freePeople(people, busy).map(person).sort(byGroup),
    // The CEO only when something is on their name.
    people: people.filter(p => p.active && (!(p.roles ?? []).includes('ceo') || busy.has(p.id))).map(person).sort(byGroup),
    board: tasks.map(bt),
    today,
    since,
  }
}
