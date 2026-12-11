/**
 * Ефективност на екипа (Владимир, 2026-12-11): the CEO sees who finishes the
 * tasks given to them, how many of them in time and how fast, and how long
 * each step of the work usually takes, to spot where something is stuck. The
 * panel shows one short line per person and per step; the details open only on
 * request (/ceo/efficiency). Pure logic over the rows of task_timeline, the
 * manual tasks and the „labelled“ events; efficiency-db.ts reads them.
 *
 * „Навреме“ (his choice on the card, 2026-12-11): the CEO's deadline for the
 * kind when there is one; until then the team's usual time, i.e. not slower
 * than 3 of 4 such tasks finished in the last 90 days. A task the CEO gave with
 * „Нова задача“ is in time when finished by its own date; without a date it
 * counts as done, not as in time or late.
 */

import { TASK_KINDS, type Deadlines, type TaskKind, type TimelineRow } from './tasks-report'
import type { Range } from './period'

export type EffKind = TaskKind | 'manual'
export const EFF_KINDS: EffKind[] = [...TASK_KINDS, 'manual']

export const USUAL_DAYS = 90
/** Fewer finished tasks than this in 90 days: no „usual time“ for the kind. */
export const USUAL_MIN = 5
/** A person's speed needs at least this many finished tasks in the period. */
export const SPEED_MIN = 3
/** Gaps longer than this between two label submissions are a break, not work. */
export const LABEL_GAP_MIN = 45

export type EffRow = {
  kind: EffKind
  ref_id: string
  ref_number: number | null
  link_id: string | null
  store_id: string | null
  started_at: string
  done_at: string | null
  done_by: string | null
  owner_id: string | null
  /** Manual tasks: their own deadline and title. */
  due_at?: string | null
  title?: string | null
}

export type ManualRow = {
  id: string
  title: string
  assignee_id: string
  created_at: string
  due_at: string | null
  status: string
  done_at: string | null
  done_by: string | null
}

export type LabelEvent = { delivery_id: string; created_by: string | null; created_at: string; qty: number | null }

const HOUR = 3600000
const ms = (iso: string) => new Date(iso).getTime()
const hoursBetween = (a: string, b: string | number) => ((typeof b === 'number' ? b : ms(b)) - ms(a)) / HOUR
const round1 = (n: number) => Math.round(n * 10) / 10
export const sofiaDay = (at: string | number) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })

export function quantile(xs: number[], q: number): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return s[lo] + (s[hi] - s[lo]) * (pos - lo)
}
export const median = (xs: number[]) => quantile(xs, 0.5)

export function fromTimeline(rows: TimelineRow[]): EffRow[] {
  return rows.map(r => ({ ...r }))
}

export function fromManual(rows: ManualRow[]): EffRow[] {
  return rows.filter(m => m.status !== 'cancelled').map(m => ({
    kind: 'manual' as const, ref_id: m.id, ref_number: null, link_id: null, store_id: null,
    started_at: m.created_at, done_at: m.status === 'done' ? m.done_at : null, done_by: m.done_by,
    owner_id: m.assignee_id, due_at: m.due_at, title: m.title,
  }))
}

export type Usual = Partial<Record<TaskKind, { p75: number; median: number; n: number }>>

/** The team's usual time per kind: what was finished in the 90 days up to `end` (ms). */
export function usualTimes(rows: EffRow[], end: number): Usual {
  const since = end - USUAL_DAYS * 24 * HOUR
  const out: Usual = {}
  for (const kind of TASK_KINDS) {
    const xs = rows
      .filter(r => r.kind === kind && r.done_at && ms(r.done_at) >= since && ms(r.done_at) <= end)
      .map(r => Math.max(0, hoursBetween(r.started_at, r.done_at!)))
    if (xs.length < USUAL_MIN) continue
    out[kind] = { p75: round1(quantile(xs, 0.75)!), median: quantile(xs, 0.5)!, n: xs.length }
  }
  return out
}

export type Limit = { hours: number; source: 'ceo' | 'usual' } | { at: string; source: 'due' } | null

export function limitFor(r: Pick<EffRow, 'kind' | 'due_at'>, deadlines: Deadlines, usual: Usual): Limit {
  if (r.kind === 'manual') return r.due_at ? { at: r.due_at, source: 'due' } : null
  const ceo = deadlines[r.kind]
  if (ceo != null) return { hours: ceo, source: 'ceo' }
  const u = usual[r.kind]
  // Under a quarter of an hour is not a sensible limit (the step is usually done at once).
  return u ? { hours: Math.max(0.25, u.p75), source: 'usual' } : null
}

/** Late when finished (or, when open, by `now`) after the limit; null without a limit. */
export function lateness(r: EffRow, limit: Limit, now: number): boolean | null {
  if (!limit) return null
  const end = r.done_at ? ms(r.done_at) : now
  if ('at' in limit) return end > ms(limit.at)
  return hoursBetween(r.started_at, end) > limit.hours
}

/** Who answers for the task: who took it (or was given it), else who finished it. */
export const responsible = (r: EffRow) => r.owner_id ?? r.done_by

export type PersonEff = {
  /** Finished in the period, on their name or by them. */
  done: number
  onTime: number
  late: number
  /** Finished, with no limit to compare to. */
  noLimit: number
  /** On their name, open now and already past the limit (only when the period reaches today). */
  openLate: number
  /** On their name, open now. */
  open: number
  /** onTime ÷ (onTime + late + openLate), 0–100; null when nothing can be judged. */
  efficiency: number | null
  /** Median of (their time ÷ the team's usual median), for the kinds with a usual time; null below SPEED_MIN tasks. */
  speed: number | null
  speedN: number
  byKind: Partial<Record<EffKind, { done: number; onTime: number; late: number; median: number | null }>>
}

export type StageEff = {
  done: number
  late: number
  median: number | null
  prevMedian: number | null
  /** + slower, − faster than the period before, %. */
  changePct: number | null
  open: number
  openLate: number
  limit: Limit
}

export type LabelSplit = {
  /** From the receipt to the first label, median hours. */
  wait: number | null
  /** From the first to the last label, median hours. */
  work: number | null
  labels: number
  /** Minutes per 10 labels, from the time between label submissions of the same person. */
  per10: number | null
}

export type Efficiency = {
  people: Record<string, PersonEff>
  stages: Record<EffKind, StageEff>
  label: LabelSplit
  usual: Usual
}

const inRange = (day: string, r: Range) => day >= r.from && day <= r.to

export function speedWord(speed: number | null): { text: string; tone: 'good' | 'bad' | 'normal' } | null {
  if (speed == null) return null
  if (speed <= 0.8) return { text: 'по-бързо от обичайното', tone: 'good' }
  if (speed >= 1.25) return { text: 'по-бавно от обичайното', tone: 'bad' }
  return { text: 'колкото обичайното', tone: 'normal' }
}

export function effTone(e: number | null): 'good' | 'warn' | 'bad' | null {
  if (e == null) return null
  return e >= 85 ? 'good' : e >= 65 ? 'warn' : 'bad'
}

/**
 * Minutes a label takes, from the label submissions: each person's submissions
 * in time order; the time since their previous one (if under LABEL_GAP_MIN) is
 * the work on the labels of this one. Submissions of the same second are one.
 */
export function labelPace(events: LabelEvent[], range: Range): { labels: number; per10: number | null; byPerson: Record<string, { labels: number; per10: number | null }> } {
  type Sub = { at: number; qty: number }
  const subs = new Map<string, Map<number, Sub>>()
  let labels = 0
  for (const e of events) {
    const qty = Number(e.qty) || 0
    if (qty <= 0 || !e.created_by) continue
    const at = Math.floor(ms(e.created_at) / 1000) * 1000
    if (inRange(sofiaDay(at), range)) labels += qty
    const m = subs.get(e.created_by) ?? new Map<number, Sub>()
    subs.set(e.created_by, m)
    const s = m.get(at) ?? { at, qty: 0 }
    s.qty += qty
    m.set(at, s)
  }
  let minutes = 0
  let counted = 0
  const byPerson: Record<string, { labels: number; per10: number | null }> = {}
  for (const [who, m] of subs) {
    const list = [...m.values()].sort((a, b) => a.at - b.at)
    let pm = 0
    let pc = 0
    let pl = 0
    for (let i = 0; i < list.length; i++) {
      if (!inRange(sofiaDay(list[i].at), range)) continue
      pl += list[i].qty
      if (i === 0) continue
      const gap = (list[i].at - list[i - 1].at) / 60000
      if (gap <= 0 || gap > LABEL_GAP_MIN) continue
      pm += gap
      pc += list[i].qty
    }
    minutes += pm
    counted += pc
    byPerson[who] = { labels: pl, per10: pc >= 10 ? round1((pm / pc) * 10) : null }
  }
  return { labels, per10: counted >= 10 ? round1((minutes / counted) * 10) : null, byPerson }
}

/**
 * @param rows    tasks (task_timeline + manual), finished since well before the period and all open ones
 * @param range   the period (Sofia days); prev = the period before, for the change
 * @param now     for what is open and late now
 */
export function buildEfficiency(input: {
  rows: EffRow[]
  labelEvents: LabelEvent[]
  deadlines: Deadlines
  range: Range
  prev: Range
  today: string
  now: number
}): Efficiency {
  const { rows, labelEvents, deadlines, range, prev, today, now } = input
  const usual = usualTimes(rows, Math.min(now, ms(`${range.to}T23:59:59Z`)))
  const reachesToday = range.to >= today

  const people: Record<string, PersonEff> = {}
  const person = (id: string) => (people[id] ||= {
    done: 0, onTime: 0, late: 0, noLimit: 0, openLate: 0, open: 0, efficiency: null, speed: null, speedN: 0, byKind: {},
  })
  const ratios: Record<string, number[]> = {}
  const kindTimes: Record<string, Partial<Record<EffKind, number[]>>> = {}

  const cur = Object.fromEntries(EFF_KINDS.map(k => [k, [] as number[]])) as Record<EffKind, number[]>
  const before = Object.fromEntries(EFF_KINDS.map(k => [k, [] as number[]])) as Record<EffKind, number[]>
  const stages = Object.fromEntries(EFF_KINDS.map(k => [k, {
    done: 0, late: 0, median: null, prevMedian: null, changePct: null, open: 0, openLate: 0,
    limit: limitFor({ kind: k, due_at: null }, deadlines, usual),
  } as StageEff])) as Record<EffKind, StageEff>

  for (const r of rows) {
    if (!r.started_at || !(EFF_KINDS as string[]).includes(r.kind)) continue
    const limit = limitFor(r, deadlines, usual)
    const late = lateness(r, limit, now)
    const st = stages[r.kind]
    const who = responsible(r)

    if (!r.done_at) {
      st.open++
      if (late) st.openLate++
      if (r.owner_id && reachesToday) {
        const p = person(r.owner_id)
        p.open++
        if (late) p.openLate++
      }
      continue
    }

    const took = Math.max(0, hoursBetween(r.started_at, r.done_at))
    const day = sofiaDay(r.done_at)
    if (inRange(day, prev)) before[r.kind].push(took)
    if (!inRange(day, range)) continue

    st.done++
    if (late) st.late++
    cur[r.kind].push(took)
    if (!who) continue
    const p = person(who)
    const bk = (p.byKind[r.kind] ||= { done: 0, onTime: 0, late: 0, median: null })
    p.done++
    bk.done++
    if (late === null) p.noLimit++
    else if (late) { p.late++; bk.late++ }
    else { p.onTime++; bk.onTime++ }
    ;((kindTimes[who] ||= {})[r.kind] ||= []).push(took)
    const u = r.kind === 'manual' ? undefined : usual[r.kind]
    if (u && u.median >= 0.05) (ratios[who] ||= []).push(took / u.median)
  }

  for (const k of EFF_KINDS) {
    const st = stages[k]
    st.median = cur[k].length ? round1(median(cur[k])!) : null
    st.prevMedian = before[k].length ? round1(median(before[k])!) : null
    const m = median(cur[k])
    const pm = median(before[k])
    st.changePct = m != null && pm != null && pm >= 0.05 ? Math.round(((m - pm) / pm) * 100) : null
  }
  for (const [id, p] of Object.entries(people)) {
    const judged = p.onTime + p.late + p.openLate
    p.efficiency = judged ? Math.round((p.onTime / judged) * 100) : null
    const rs = ratios[id] || []
    p.speedN = rs.length
    p.speed = rs.length >= SPEED_MIN ? Math.round(median(rs)! * 100) / 100 : null
    for (const [k, xs] of Object.entries(kindTimes[id] || {})) {
      const bk = p.byKind[k as EffKind]
      if (bk && xs) bk.median = round1(median(xs)!)
    }
  }

  return { people, stages, label: labelSplit(rows, labelEvents, range), usual }
}

/** Labelling: the wait before the first label and the labelling itself, for deliveries finished in the period. */
export function labelSplit(rows: EffRow[], events: LabelEvent[], range: Range): LabelSplit {
  const first = new Map<string, number>()
  for (const e of events) {
    if ((Number(e.qty) || 0) <= 0) continue
    const at = ms(e.created_at)
    const was = first.get(e.delivery_id)
    if (was === undefined || at < was) first.set(e.delivery_id, at)
  }
  const wait: number[] = []
  const work: number[] = []
  for (const r of rows) {
    if (r.kind !== 'label' || !r.done_at || !inRange(sofiaDay(r.done_at), range)) continue
    const f = first.get(r.link_id ?? r.ref_id)
    if (f === undefined) continue
    wait.push(Math.max(0, (f - ms(r.started_at)) / HOUR))
    work.push(Math.max(0, (ms(r.done_at) - f) / HOUR))
  }
  const pace = labelPace(events, range)
  return {
    wait: wait.length ? round1(median(wait)!) : null,
    work: work.length ? round1(median(work)!) : null,
    labels: pace.labels,
    per10: pace.per10,
  }
}

/** „5 мин.“, „3 ч.“, „1 д. 4 ч.“ — minutes under an hour. */
export function formatDuration(h: number | null | undefined): string {
  if (h == null) return '—'
  if (h < 1) {
    const m = Math.round(h * 60)
    return m < 1 ? 'под минута' : `${m} мин.`
  }
  const total = Math.round(h)
  if (total < 24) return `${total} ч.`
  const d = Math.floor(total / 24)
  const rest = total % 24
  return rest ? `${d} д. ${rest} ч.` : `${d} д.`
}

/** How long a task took, for the detail lists. */
export const tookHours = (r: Pick<EffRow, 'started_at' | 'done_at'>, now: number) =>
  Math.max(0, hoursBetween(r.started_at, r.done_at ?? now))

export type Bucket = { label: string; max: number; n: number }

/** How the times spread: under 1 h, 1–4 h, 4–24 h, 1–3 days, over 3 days. */
export function buckets(times: number[]): Bucket[] {
  const out: Bucket[] = [
    { label: 'под 1 ч.', max: 1, n: 0 },
    { label: '1–4 ч.', max: 4, n: 0 },
    { label: '4–24 ч.', max: 24, n: 0 },
    { label: '1–3 дни', max: 72, n: 0 },
    { label: 'над 3 дни', max: Infinity, n: 0 },
  ]
  for (const t of times) out.find(b => t < b.max)!.n++
  return out
}

/** Monday (YYYY-MM-DD) of the week of a Sofia day. */
export function weekOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`)
  const back = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - back)
  return d.toISOString().slice(0, 10)
}

/** Median time per week, the last `weeks` weeks up to `to` (Sofia day), oldest first. */
export function weeklyMedians(rows: EffRow[], kind: EffKind | null, to: string, weeks = 12, who?: string): { week: string; median: number | null; n: number }[] {
  const last = weekOf(to)
  const keys: string[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(`${last}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() - i * 7)
    keys.push(d.toISOString().slice(0, 10))
  }
  const by = new Map<string, number[]>(keys.map(k => [k, []]))
  for (const r of rows) {
    if (!r.done_at || (kind && r.kind !== kind) || (who && responsible(r) !== who)) continue
    const day = sofiaDay(r.done_at)
    if (day > to) continue
    const xs = by.get(weekOf(day))
    if (xs) xs.push(Math.max(0, hoursBetween(r.started_at, r.done_at)))
  }
  return keys.map(week => {
    const xs = by.get(week)!
    return { week, median: xs.length ? round1(median(xs)!) : null, n: xs.length }
  })
}

/** The current time, for server pages (kept out of the render body). */
export const nowMs = () => Date.now()
