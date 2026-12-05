import { readPeople } from './reminders-db'
import { worksInAdminArea, type Person } from './reminders'
import { manualAssignedText, manualDoneText, type ManualTask } from './manual-tasks'
import { tasksHref } from '@/lib/deliveries/notify'

/**
 * Reads and writes of the manual tasks (service-role client, server only; the
 * routes check who may). Migration 20261212_manual_tasks.sql.
 */

type Admin = any

const COLS = 'id, title, note, assignee_id, created_by, created_at, estimate_hours, due_at, status, done_at, done_by, done_note'

export async function readOpenManual(admin: Admin): Promise<ManualTask[]> {
  const { data, error } = await admin.from('manual_tasks').select(COLS).eq('status', 'open').order('created_at').limit(1000)
  if (error) throw error
  return data ?? []
}

export async function readManualFor(admin: Admin, userId: string): Promise<ManualTask[]> {
  const { data, error } = await admin.from('manual_tasks').select(COLS).eq('status', 'open').eq('assignee_id', userId).order('created_at').limit(200)
  if (error) throw error
  return data ?? []
}

/** Done in a time window (for the workload). */
export async function readDoneManual(admin: Admin, fromIso: string, toIso: string): Promise<ManualTask[]> {
  const { data, error } = await admin.from('manual_tasks').select(COLS)
    .eq('status', 'done').gte('done_at', fromIso).lte('done_at', toIso).order('done_at').limit(5000)
  if (error) throw error
  return data ?? []
}

const linkFor = (p: Person) => tasksHref(worksInAdminArea(p) ? 'admin' : 'seller')

async function notify(admin: Admin, row: Record<string, unknown>) {
  try {
    const { error } = await admin.from('notifications').insert([row])
    if (error) throw error
  } catch (e) {
    console.error('manual task: notification failed:', e instanceof Error ? e.message : JSON.stringify(e))
  }
}

export type NewManual = { title: string; note: string | null; assigneeId: string; estimateHours: number | null; dueAt: string | null }

/** Gives the task and tells the person in „Задачи“. Null when that person is not an active account. */
export async function createManual(admin: Admin, t: NewManual, by: string, now = Date.now()): Promise<{ id: string; name: string } | null> {
  const people = await readPeople(admin)
  const person = people.find(p => p.id === t.assigneeId && p.active)
  if (!person) return null
  const { data, error } = await admin.from('manual_tasks').insert({
    title: t.title, note: t.note, assignee_id: t.assigneeId, created_by: by, estimate_hours: t.estimateHours, due_at: t.dueAt,
  }).select('id').single()
  if (error) throw error
  const byName = people.find(p => p.id === by)?.name ?? null
  await notify(admin, {
    ...manualAssignedText({ title: t.title, due_at: t.dueAt, estimate_hours: t.estimateHours }, byName, now),
    user_id: person.id, link: linkFor(person),
  })
  return { id: data.id, name: person.name }
}

/**
 * „Готово“: by whoever has it (or an admin for them). Tells who gave it.
 * Returns 'ok', 'closed' (already done or taken back) or 'not_yours'.
 */
export async function completeManual(admin: Admin, id: string, userId: string, mayForOthers: boolean, note: string | null): Promise<'ok' | 'closed' | 'not_yours'> {
  const { data: t, error } = await admin.from('manual_tasks').select(COLS).eq('id', id).maybeSingle()
  if (error) throw error
  if (!t || t.status !== 'open') return 'closed'
  if (t.assignee_id !== userId && !mayForOthers) return 'not_yours'
  const { data: done, error: e2 } = await admin.from('manual_tasks')
    .update({ status: 'done', done_at: new Date().toISOString(), done_by: userId, done_note: note })
    .eq('id', id).eq('status', 'open').select('id')
  if (e2) throw e2
  if (!done?.length) return 'closed'
  if (t.created_by && t.created_by !== userId) {
    const people = await readPeople(admin).catch(() => [] as Person[])
    const by = people.find(p => p.id === userId)?.name ?? null
    await notify(admin, { ...manualDoneText(t, by, note), user_id: t.created_by, link: '/ceo' })
  }
  return 'ok'
}

/** Taken back by the CEO: the card goes away. */
export async function cancelManual(admin: Admin, id: string, by: string): Promise<'ok' | 'closed'> {
  const { data, error } = await admin.from('manual_tasks')
    .update({ status: 'cancelled', done_at: new Date().toISOString(), done_by: by })
    .eq('id', id).eq('status', 'open').select('id')
  if (error) throw error
  return data?.length ? 'ok' : 'closed'
}

/**
 * Moved on the board to another person: the task is theirs now and they are
 * told in „Задачи“. Any active account may get a manual task (it is work of
 * another kind, not tied to a role). 'closed' when done or taken back already.
 */
export async function reassignManual(admin: Admin, id: string, userId: string, by: string, now = Date.now()): Promise<'ok' | 'closed' | 'no_person'> {
  const people = await readPeople(admin)
  const person = people.find(p => p.id === userId && p.active)
  if (!person) return 'no_person'
  const { data, error } = await admin.from('manual_tasks')
    .update({ assignee_id: userId }).eq('id', id).eq('status', 'open').select(COLS)
  if (error) throw error
  const t = data?.[0] as ManualTask | undefined
  if (!t) return 'closed'
  const byName = people.find(p => p.id === by)?.name ?? null
  await notify(admin, { ...manualAssignedText(t, byName, now), user_id: person.id, link: linkFor(person) })
  return 'ok'
}
