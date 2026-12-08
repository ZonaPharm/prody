import { fetchAll } from '@/lib/fetch-all'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { readDeadlines } from './deadlines-db'
import type { TimelineRow } from './tasks-report'
import {
  assignedText,
  dueToday,
  lateText,
  openTasks,
  recipients,
  taskLink,
  taskTitle,
  type AssignKind,
  type NoteText,
  sofiaDay,
  worksInAdminArea,
  type OpenTask,
  type Person,
} from './reminders'
import { isOverdue, manualLateText, type ManualTask } from './manual-tasks'
import { tasksHref } from '@/lib/deliveries/notify'
import { withStoreOwnersDb } from './store-owner-db'

/**
 * Reads and writes behind the reminders (service-role client, server only):
 * the morning run from the daily cron, „Напомни“ and „Възложи“ from the brief.
 * Migrations: 20261209_task_claims.sql (timeline, claims) and
 * 20261211_task_reminders.sql (the log and the two kinds of notification).
 */

type Admin = any

export async function readPeople(admin: Admin): Promise<Person[]> {
  // '*': roles may be missing on an old database.
  const { data, error } = await admin.from('users').select('*').limit(1000)
  if (error) throw error
  return (data ?? []).map((u: any) => ({
    id: u.id,
    name: u.display_name || u.email || '—',
    email: u.email ?? null,
    role: u.role ?? null,
    roles: u.roles ?? null,
    store_id: u.store_id ?? null,
    active: u.is_active !== false,
  }))
}

export async function readStoreNames(admin: Admin): Promise<Record<string, string>> {
  const { data, error } = await admin.from('stores').select('id, name')
  if (error) throw error
  return Object.fromEntries((data ?? []).map((s: any) => [s.id, s.name]))
}

/** Every open task now, with whoever has it (one call to task_timeline). */
export async function readOpenTasks(admin: Admin, now: number): Promise<OpenTask[]> {
  const [deadlines, rows] = await Promise.all([
    readDeadlines(admin),
    fetchAll<TimelineRow>(() => admin
      .rpc('task_timeline', { p_since: new Date(now).toISOString() })
      .order('kind').order('ref_id')),
  ])
  return openTasks(rows, deadlines, now)
}

type NoteRow = NoteText & { user_id: string; link: string; trip_id: string | null; shipment_id: string | null }

function noteRow(t: OpenTask, p: Person, text: NoteText): NoteRow {
  return {
    ...text,
    user_id: p.id,
    link: taskLink(t, p),
    trip_id: t.kind === 'pack' || t.kind === 'send' ? t.ref : null,
    shipment_id: t.kind === 'store' ? t.ref : null,
  }
}

const deliveriesOn = (p: Person) => deliveriesEnabledFor(p.email)

export type RemindResult = { tasks: number; notified: number; names: string[] }

/** Open manual tasks (migration 20261212_manual_tasks); none before it runs. */
async function openManual(admin: Admin): Promise<ManualTask[]> {
  const { data, error } = await admin.from('manual_tasks')
    .select('id, title, note, assignee_id, created_by, created_at, estimate_hours, due_at, status, done_at, done_by, done_note')
    .eq('status', 'open').limit(1000)
  if (error) {
    if (isMissing(error)) return []
    throw error
  }
  return data ?? []
}

const isMissing = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || code === '42883'
}

/**
 * Reminds about late tasks: whoever has each one, else its team.
 *  - the morning run (no `only`): every late task not reminded yet today,
 *    and every manual task past its deadline (to whom it was given);
 *  - „Напомни“ (`only`, `by` = the CEO): that one open task, now, late or not.
 */
export async function runTaskReminders(
  admin: Admin,
  opts: { now?: number; only?: { kind: string; ref: string }; by?: string | null } = {},
): Promise<RemindResult> {
  const now = opts.now ?? Date.now()
  const onlyManual = opts.only?.kind === 'manual'
  const [tasks, manual, people, stores] = await Promise.all([
    onlyManual ? Promise.resolve([] as OpenTask[]) : readOpenTasks(admin, now),
    opts.only && !onlyManual ? Promise.resolve([] as ManualTask[]) : openManual(admin),
    readPeople(admin),
    readStoreNames(admin),
  ])

  let due: OpenTask[]
  let dueManual: ManualTask[]
  const open = await withStoreOwnersDb(admin, tasks, people, now)
  if (opts.only) {
    due = open.filter(t => t.kind === opts.only!.kind && t.ref === opts.only!.ref)
    dueManual = manual.filter(t => onlyManual && t.id === opts.only!.ref)
  } else {
    const { data, error } = await admin
      .from('task_reminders')
      .select('kind, ref_id, reminded_at')
      .gte('reminded_at', new Date(now - 36 * 3600000).toISOString())
      .limit(5000)
    if (error) throw error
    due = dueToday(open, data ?? [], now)
    const today = sofiaDay(now)
    const done = new Set((data ?? []).filter((r: any) => r.kind === 'manual' && sofiaDay(r.reminded_at) === today).map((r: any) => r.ref_id))
    dueManual = manual.filter(t => isOverdue(t, now) && !done.has(t.id))
  }
  if (due.length === 0 && dueManual.length === 0) return { tasks: 0, notified: 0, names: [] }

  const storeName = (id: string) => stores[id] ?? 'магазин'
  const notes: Record<string, unknown>[] = []
  const log: { kind: string; ref_id: string; by_user: string | null; recipients: number; reminded_at: string }[] = []
  const names = new Set<string>()
  const at = new Date(now).toISOString()
  for (const t of due) {
    const to = recipients(t, people, deliveriesOn)
    const text = lateText(t, taskTitle(t, storeName))
    for (const p of to) {
      notes.push(noteRow(t, p, text))
      names.add(p.name)
    }
    log.push({ kind: t.kind, ref_id: t.ref, by_user: opts.by ?? null, recipients: to.length, reminded_at: at })
  }
  for (const t of dueManual) {
    const p = people.find(x => x.id === t.assignee_id && x.active)
    if (p) {
      notes.push({ ...manualLateText(t, now), user_id: p.id, link: tasksHref(worksInAdminArea(p) ? 'admin' : 'seller') })
      names.add(p.name)
    }
    log.push({ kind: 'manual', ref_id: t.id, by_user: opts.by ?? null, recipients: p ? 1 : 0, reminded_at: at })
  }
  if (notes.length) {
    const { error } = await admin.from('notifications').insert(notes)
    if (error) throw error
  }
  const { error } = await admin.from('task_reminders').insert(log)
  if (error) throw error
  return { tasks: due.length + dueManual.length, notified: notes.length, names: [...names] }
}

export type AssignResult = { result: 'ok' | 'closed'; name: string | null }

/**
 * „Възложи“: puts the task on this person's name (claim_task checks they may do
 * it and raises 42501 if not) and tells them in „Задачи“. The message is best
 * effort: the task is theirs even if it could not be written.
 */
export async function assignTask(
  admin: Admin,
  args: { kind: AssignKind; ref: string; userId: string; by: string; now?: number },
): Promise<AssignResult> {
  const { data, error } = await admin.rpc('claim_task', { p_kind: args.kind, p_ref: args.ref, p_user: args.userId, p_take: true })
  if (error) throw error
  if (data !== 'ok') return { result: 'closed', name: null }

  const people = await readPeople(admin).catch(() => [] as Person[])
  const person = people.find(p => p.id === args.userId)
  try {
    const now = args.now ?? Date.now()
    const [tasks, stores] = await Promise.all([readOpenTasks(admin, now), readStoreNames(admin)])
    const t = tasks.find(x => x.kind === args.kind && x.ref === args.ref)
      ?? { key: `${args.kind}:${args.ref}`, kind: args.kind, ref: args.ref, numbers: [], storeIds: [], ownerId: args.userId, waited: 0, deadline: null, over: null }
    if (person) {
      const by = people.find(p => p.id === args.by)?.name ?? null
      const row = noteRow(t, person, assignedText(t, taskTitle(t, id => stores[id] ?? 'магазин'), by))
      const { error: e2 } = await admin.from('notifications').insert([row])
      if (e2) throw e2
    }
  } catch (e) {
    console.error('assign: notification failed:', e instanceof Error ? e.message : JSON.stringify(e))
  }
  return { result: 'ok', name: person?.name ?? null }
}

/**
 * Moved on the board to „Никой“: the task leaves whoever had it and is free
 * again (claim_task with p_take = false, in the name of who had it).
 */
export async function releaseTask(admin: Admin, args: { kind: AssignKind; ref: string }): Promise<'ok' | 'closed'> {
  const { data, error } = await admin.from('task_claims').select('user_id').eq('kind', args.kind).eq('ref_id', args.ref).maybeSingle()
  if (error) throw error
  if (!data?.user_id) return 'ok'
  const { data: r, error: e2 } = await admin.rpc('claim_task', { p_kind: args.kind, p_ref: args.ref, p_user: data.user_id, p_take: false })
  if (e2) throw e2
  return r === 'closed' ? 'closed' : 'ok'
}
