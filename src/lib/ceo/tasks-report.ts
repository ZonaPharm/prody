/**
 * Who does the work on time (Владимир, 2026-12-02/03): the CEO sets a deadline
 * per kind of task, counted from the moment the task can be done, and sees
 * quietly, with no alerts to anybody, what is late now, who did what and how
 * much of it in time, and what was given to whom. Pure logic over the rows of
 * task_timeline (see migration 20261207_ceo_task_deadlines.sql).
 */

export type TaskKind = 'label' | 'pack' | 'send' | 'store' | 'problem'
export const TASK_KINDS: TaskKind[] = ['label', 'pack', 'send', 'store', 'problem']

export const TASK_LABEL: Record<TaskKind, string> = {
  label: 'Етикетиране',
  pack: 'Опаковане',
  send: 'Изпращане',
  store: 'Приемане в магазина',
  problem: '„Не е наред“',
}

/** From when the clock runs, for the settings. */
export const TASK_FROM: Record<TaskKind, string> = {
  label: 'от получаването в Офис до последния етикет',
  pack: 'от слагането в курс до „Опакована“',
  send: 'от „Опакована“ до тръгването на курса',
  store: 'от тръгването до приемането в магазина',
  problem: 'от сигнала до решението',
}

/** Who does it when no one person is named. */
export const TASK_TEAM: Record<TaskKind, string> = {
  label: 'Офис',
  pack: 'Офис',
  send: 'Офис',
  store: 'магазинът',
  problem: 'админите',
}

export type TimelineRow = {
  kind: TaskKind
  ref_id: string
  ref_number: number | null
  link_id: string | null
  store_id: string | null
  started_at: string
  done_at: string | null
  done_by: string | null
  owner_id: string | null
  /** Sofia calendar day of done_at (the route adds it), for the period. */
  done_day?: string | null
  started_day?: string | null
}

export type Deadlines = Partial<Record<TaskKind, number>>

export function isTaskKind(v: unknown): v is TaskKind {
  return typeof v === 'string' && (TASK_KINDS as string[]).includes(v)
}

const hours = (from: string, to: string | number) =>
  ((typeof to === 'number' ? to : new Date(to).getTime()) - new Date(from).getTime()) / 3600000
const round1 = (n: number) => Math.round(n * 10) / 10

export type LateTask = TimelineRow & { waited: number; over: number; deadline: number }

export type PersonStats = {
  /** Tasks this person finished in the period. */
  done: number
  onTime: number
  late: number
  /** Finished, of a kind with no deadline set. */
  noDeadline: number
  byKind: Partial<Record<TaskKind, number>>
  /**
   * On this person's name: taken with „Поемам“ (labelling, packing, accepting,
   * problems) or given by name (driver, handover to the courier). Started in the
   * period or still open.
   */
  assigned: number
  assignedOpen: number
  /** Of those: open and past the deadline now, or finished in the period after it. */
  assignedLate: number
}

export type KindStats = {
  open: number
  late: number
  done: number
  doneLate: number
  /** Median hours from start to done, for the period. */
  median: number | null
}

export type TaskReport = {
  late: LateTask[]
  byKind: Record<TaskKind, KindStats>
  people: Record<string, PersonStats>
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return round1(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2)
}

/**
 * @param range the period, Sofia days: what was finished then, and what was given then
 * @param now   for what is late right now
 */
export function buildTaskReport(rows: TimelineRow[], deadlines: Deadlines, range: { from: string; to: string }, now: number): TaskReport {
  const byKind = Object.fromEntries(TASK_KINDS.map(k => [k, { open: 0, late: 0, done: 0, doneLate: 0, median: null }])) as Record<TaskKind, KindStats>
  const durations = Object.fromEntries(TASK_KINDS.map(k => [k, [] as number[]])) as Record<TaskKind, number[]>
  const people: Record<string, PersonStats> = {}
  const person = (id: string) => (people[id] ||= {
    done: 0, onTime: 0, late: 0, noDeadline: 0, byKind: {}, assigned: 0, assignedOpen: 0, assignedLate: 0,
  })
  const late: LateTask[] = []
  const inRange = (day: string | null | undefined) => !!day && day >= range.from && day <= range.to

  for (const r of rows) {
    if (!isTaskKind(r.kind) || !r.started_at) continue
    const limit = deadlines[r.kind]
    const k = byKind[r.kind]

    if (!r.done_at) {
      const waited = hours(r.started_at, now)
      const isLate = limit !== undefined && waited > limit
      k.open++
      if (isLate) {
        k.late++
        late.push({ ...r, waited: round1(waited), over: round1(waited - limit!), deadline: limit! })
      }
      if (r.owner_id) {
        const p = person(r.owner_id)
        p.assigned++
        p.assignedOpen++
        if (isLate) p.assignedLate++
      }
      continue
    }

    const took = hours(r.started_at, r.done_at)
    const wasLate = limit !== undefined && took > limit
    if (inRange(r.done_day)) {
      k.done++
      if (wasLate) k.doneLate++
      durations[r.kind].push(Math.max(0, took))
      if (r.done_by) {
        const p = person(r.done_by)
        p.done++
        p.byKind[r.kind] = (p.byKind[r.kind] || 0) + 1
        if (limit === undefined) p.noDeadline++
        else if (wasLate) p.late++
        else p.onTime++
      }
    }
    if (r.owner_id && inRange(r.started_day ?? r.done_day)) person(r.owner_id).assigned++
    if (r.owner_id && wasLate && inRange(r.done_day)) person(r.owner_id).assignedLate++
  }

  for (const kind of TASK_KINDS) byKind[kind].median = median(durations[kind])
  late.sort((a, b) => b.over - a.over)
  return { late, byKind, people }
}

/** „3 ч.“, „1 д. 4 ч.“ */
export function formatHours(h: number): string {
  const total = Math.max(0, Math.round(h))
  if (total < 24) return `${total} ч.`
  const d = Math.floor(total / 24)
  const rest = total % 24
  return rest ? `${d} д. ${rest} ч.` : `${d} д.`
}

/** Hours from the settings form: a number over 0 and at most 2000, or null for „без срок“. */
export function parseDeadline(v: unknown): number | null | undefined {
  if (v === null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0 || n > 2000) return undefined
  return Math.round(n * 10) / 10
}
