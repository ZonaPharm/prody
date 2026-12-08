/**
 * The CEO's morning brief and the reminders (Владимир, 2026-12-04): „Изоставащите
 * задачи да се напомнят и бутат напред“, „ceo да има най-малко работа, но да е
 * напълно наясно с картината“. He chose: automatic reminders once a day, plus
 * „Напомни“ and „Възложи“ in the brief.
 *
 * Pure logic over task_timeline rows (migration 20261209_task_claims.sql):
 * one task the way people see it (packing and sending go per trip), who is
 * reminded, and the words. reminders-db.ts reads and writes.
 */

import { TASK_LABEL, TASK_TEAM, formatHours, isTaskKind, type Deadlines, type TaskKind, type TimelineRow } from './tasks-report'
import { formatDeliveryNumber, formatShipmentNumber } from '@/lib/deliveries/format'
import { hasRole } from '@/lib/roles'

/** Kinds that can be given to a person with „Възложи“ (task_claims). Sending is the trip's driver. */
export type AssignKind = 'label' | 'pack' | 'store' | 'problem'
export const ASSIGN_KINDS: AssignKind[] = ['label', 'pack', 'store', 'problem']
export const isAssignKind = (v: unknown): v is AssignKind => typeof v === 'string' && (ASSIGN_KINDS as string[]).includes(v)

/** One open task as the brief shows it: packing and sending per trip, the rest per row. */
export type OpenTask = {
  key: string
  kind: TaskKind
  /** delivery (label), trip (pack, send), shipment (store), signal (problem) */
  ref: string
  numbers: number[]
  storeIds: string[]
  ownerId: string | null
  /**
   * A store acceptance nobody took: on the name of whoever works in the store
   * (store-owner.ts), not taken. today | only | last, as StoreOwner.why says.
   */
  auto?: 'today' | 'only' | 'last'
  /** Hours since it could be done, the longest of the group. */
  waited: number
  deadline: number | null
  /** Hours past the deadline; null when not late or no deadline. */
  over: number | null
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** The ref a task is taken, reminded and given by. */
export function taskRef(r: Pick<TimelineRow, 'kind' | 'ref_id' | 'link_id'>): string {
  return (r.kind === 'pack' || r.kind === 'send') && r.link_id ? r.link_id : r.ref_id
}

/** Open tasks now, most late first, then longest waiting. */
export function openTasks(rows: TimelineRow[], deadlines: Deadlines, now: number): OpenTask[] {
  const by = new Map<string, OpenTask>()
  for (const r of rows) {
    if (!isTaskKind(r.kind) || r.done_at || !r.started_at) continue
    const ref = taskRef(r)
    const key = `${r.kind}:${ref}`
    const waited = (now - new Date(r.started_at).getTime()) / 3600000
    const t = by.get(key) ?? {
      key, kind: r.kind, ref, numbers: [], storeIds: [], ownerId: null, waited: 0, deadline: deadlines[r.kind] ?? null, over: null,
    }
    if (r.ref_number != null && !t.numbers.includes(r.ref_number)) t.numbers.push(r.ref_number)
    if (r.store_id && !t.storeIds.includes(r.store_id)) t.storeIds.push(r.store_id)
    t.ownerId = t.ownerId ?? r.owner_id ?? null
    t.waited = Math.max(t.waited, waited)
    by.set(key, t)
  }
  const out = [...by.values()].map(t => {
    const over = t.deadline != null && t.waited > t.deadline ? round1(t.waited - t.deadline) : null
    return { ...t, waited: round1(t.waited), numbers: [...t.numbers].sort((a, b) => a - b), over }
  })
  return out.sort((a, b) => (b.over ?? -1) - (a.over ?? -1) || b.waited - a.waited)
}

export type Person = {
  id: string
  name: string
  email?: string | null
  role?: string | null
  roles?: string[] | null
  store_id?: string | null
  active: boolean
}

/** Who may take this kind of task (the same rules as claim_task in the database). */
export function mayTake(p: Person, kind: TaskKind, storeIds: string[]): boolean {
  if (!p.active) return false
  const admin = hasRole(p, 'admin')
  if (kind === 'label' || kind === 'pack') return admin || hasRole(p, 'office')
  if (kind === 'problem') return admin
  if (kind === 'store') return admin || (!!p.store_id && storeIds.includes(p.store_id))
  return false
}

/** Opens the admin area (Администратор, Офис) or the seller's. */
export const worksInAdminArea = (p: Person) => hasRole(p, 'admin') || hasRole(p, 'office')

/**
 * Who is reminded: whoever has it, else the team — Офис for labelling, packing
 * and sending (admins if there is no Офис), the store's people for accepting,
 * the admins for „Не е наред“. `deliveries` says who has the Доставки switch on.
 * A store acceptance only on someone's name by the store rule (`auto`) still
 * reaches the whole store: in the morning the one on shift is not known yet.
 * The CEO is never reminded as part of a team (Мира has every role on purpose,
 * and the point is that the CEO has the least work): only what is on her name.
 */
export function recipients(t: OpenTask, people: Person[], deliveries: (p: Person) => boolean = () => true): Person[] {
  const owner = t.ownerId ? people.find(p => p.active && p.id === t.ownerId) : undefined
  if (owner && !t.auto) return [owner]
  const active = people.filter(p => p.active && !hasRole(p, 'ceo'))
  const admins = active.filter(p => hasRole(p, 'admin') && deliveries(p))
  if (t.kind === 'store') {
    // Not taken, only on the name of who works there (auto): the whole store, and that person.
    const team = active.filter(p => !!p.store_id && t.storeIds.includes(p.store_id) && !worksInAdminArea(p))
    return owner && !team.some(p => p.id === owner.id) ? [owner, ...team] : team
  }
  if (t.kind === 'problem') return admins
  const office = active.filter(p => hasRole(p, 'office') && deliveries(p))
  return office.length ? office : admins
}

const list = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} и ${xs[xs.length - 1]}`

/** „Етикетиране на Д-000012“, „Опаковане за Бургас и Варна“. */
export function taskTitle(t: Pick<OpenTask, 'kind' | 'numbers' | 'storeIds'>, storeName: (id: string) => string): string {
  const stores = list(t.storeIds.map(storeName))
  switch (t.kind) {
    case 'label': return `Етикетиране на ${t.numbers.map(formatDeliveryNumber).join(', ') || 'доставка'}`
    case 'pack': return stores ? `Опаковане за ${stores}` : 'Опаковане на курс'
    case 'send': return stores ? `Изпращане към ${stores}` : 'Изпращане на курс'
    case 'store': return `Приемане на ${t.numbers.map(formatShipmentNumber).join(', ') || 'пратка'}${stores ? ` в ${stores}` : ''}`
    case 'problem': return `„Не е наред“${t.numbers.length ? ` по ${t.numbers.map(formatDeliveryNumber).join(', ')}` : ''}${stores ? ` (${stores})` : ''}`
  }
}

/** Who it waits for, in words: „Мария“, „Офис (никой не я е поел)“, „Офис, няма шофьор“. */
export function waitsFor(t: Pick<OpenTask, 'kind' | 'ownerId'>, name: (id: string) => string | null): string {
  const n = t.ownerId ? name(t.ownerId) : null
  if (n) return n
  if (t.kind === 'send') return 'Офис, няма шофьор'
  return `${TASK_TEAM[t.kind]} (никой не я е поел)`
}

export type NoteText = { kind: 'task_late' | 'task_assigned'; title: string; body: string }

export function lateText(t: OpenTask, title: string): NoteText {
  const over = t.over != null ? `с ${formatHours(t.over)} след срока` : `чака от ${formatHours(t.waited)}`
  return {
    kind: 'task_late',
    title: `Закъснява: ${title}`.slice(0, 300),
    body: `${TASK_LABEL[t.kind]} ${over}${t.deadline != null ? ` (срок ${formatHours(t.deadline)})` : ''}. Моля, свършете я или я поемете.`,
  }
}

export function assignedText(t: Pick<OpenTask, 'kind' | 'deadline' | 'over'>, title: string, by: string | null): NoteText {
  const late = t.over != null ? ` Вече е с ${formatHours(t.over)} след срока.` : ''
  return {
    kind: 'task_assigned',
    title: `Възложена Ви е: ${title}`.slice(0, 300),
    body: `${by ? `От ${by}. ` : ''}${TASK_LABEL[t.kind]} е на Ваше име.${late}`,
  }
}

/** Where the reminder opens, for this person. */
export function taskLink(t: Pick<OpenTask, 'kind' | 'ref'>, p: Person): string {
  const admin = worksInAdminArea(p)
  switch (t.kind) {
    case 'label': return `/deliveries/labels?delivery=${t.ref}`
    case 'pack':
    case 'send': return admin ? `/deliveries/trips/${t.ref}` : '/my-tasks'
    case 'store': return admin ? '/tasks' : `/my-shipments/${t.ref}`
    case 'problem': return '/deliveries/problems'
  }
}

/** Sofia calendar day of a moment. */
export const sofiaDay = (at: string | number | Date) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })

/** The morning run: the late tasks not reminded yet today (Sofia). */
export function dueToday(tasks: OpenTask[], reminded: { kind: string; ref_id: string; reminded_at: string }[], now: number): OpenTask[] {
  const today = sofiaDay(now)
  const done = new Set(reminded.filter(r => sofiaDay(r.reminded_at) === today).map(r => `${r.kind}:${r.ref_id}`))
  return tasks.filter(t => t.over != null && !done.has(t.key))
}

/** The last reminder of each task, and how many there were. */
export function lastReminders(rows: { kind: string; ref_id: string; reminded_at: string; by_user: string | null }[]) {
  const out: Record<string, { at: string; auto: boolean; count: number }> = {}
  for (const r of rows) {
    const key = `${r.kind}:${r.ref_id}`
    const cur = out[key]
    if (!cur) out[key] = { at: r.reminded_at, auto: !r.by_user, count: 1 }
    else {
      cur.count++
      if (r.reminded_at > cur.at) { cur.at = r.reminded_at; cur.auto = !r.by_user }
    }
  }
  return out
}
