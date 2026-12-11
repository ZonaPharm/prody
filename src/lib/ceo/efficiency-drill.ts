/**
 * The details behind one line of „Ефективност“ or „Колко време отнема
 * работата“ (/ceo/efficiency), read only when the CEO opens them. Pure.
 */

import {
  buckets, labelPace, lateness, limitFor, median, responsible, sofiaDay, tookHours, weeklyMedians,
  type Bucket, type EffKind, type EffRow, type LabelEvent, type Limit, type Usual,
} from './efficiency'
import type { Deadlines } from './tasks-report'
import type { Range } from './period'

export type DrillTask = EffRow & { took: number; limit: Limit; late: boolean | null; who: string | null }

const round1 = (n: number) => Math.round(n * 10) / 10
const inRange = (day: string, r: Range) => day >= r.from && day <= r.to

function decorate(r: EffRow, deadlines: Deadlines, usual: Usual, now: number): DrillTask {
  const limit = limitFor(r, deadlines, usual)
  return { ...r, took: round1(tookHours(r, now)), limit, late: lateness(r, limit, now), who: responsible(r) }
}

export type KindDrill = {
  done: DrillTask[]
  open: DrillTask[]
  weeks: { week: string; median: number | null; n: number }[]
  spread: Bucket[]
  people: { id: string; done: number; onTime: number; late: number; median: number | null; per10: number | null }[]
}

/** One step: the slowest finished, the longest waiting, the weeks, the spread and who. */
export function drillKind(input: {
  rows: EffRow[]; labelEvents: LabelEvent[]; deadlines: Deadlines; usual: Usual; kind: EffKind; range: Range; now: number
}): KindDrill {
  const { rows, deadlines, usual, kind, range, now } = input
  const mine = rows.filter(r => r.kind === kind && r.started_at)
  const done = mine.filter(r => r.done_at && inRange(sofiaDay(r.done_at), range)).map(r => decorate(r, deadlines, usual, now))
  const open = mine.filter(r => !r.done_at).map(r => decorate(r, deadlines, usual, now))
  const pace = kind === 'label' ? labelPace(input.labelEvents, range).byPerson : {}
  const by = new Map<string, DrillTask[]>()
  for (const t of done) if (t.who) by.set(t.who, [...(by.get(t.who) || []), t])
  for (const id of Object.keys(pace)) if (!by.has(id) && pace[id].labels > 0) by.set(id, [])
  const people = [...by.entries()].map(([id, ts]) => ({
    id,
    done: ts.length,
    onTime: ts.filter(t => t.late === false).length,
    late: ts.filter(t => t.late).length,
    median: ts.length ? round1(median(ts.map(t => t.took))!) : null,
    per10: pace[id]?.per10 ?? null,
  })).sort((a, b) => b.done - a.done)
  return {
    done: done.sort((a, b) => b.took - a.took),
    open: open.sort((a, b) => b.took - a.took),
    weeks: weeklyMedians(rows, kind, range.to),
    spread: buckets(done.map(t => t.took)),
    people,
  }
}

export type PersonDrill = {
  done: DrillTask[]
  open: DrillTask[]
  kinds: { kind: EffKind; done: number; onTime: number; late: number; median: number | null; usual: number | null }[]
  per10: number | null
  labels: number
}

/** One person: what they finished, what waits on their name, and each kind against the team. */
export function drillPerson(input: {
  rows: EffRow[]; labelEvents: LabelEvent[]; deadlines: Deadlines; usual: Usual; person: string; range: Range; now: number
}): PersonDrill {
  const { rows, deadlines, usual, person, range, now } = input
  const done = rows
    .filter(r => r.done_at && responsible(r) === person && inRange(sofiaDay(r.done_at), range))
    .map(r => decorate(r, deadlines, usual, now))
  const open = rows.filter(r => !r.done_at && r.owner_id === person).map(r => decorate(r, deadlines, usual, now))
  const kinds = new Map<EffKind, DrillTask[]>()
  for (const t of done) kinds.set(t.kind, [...(kinds.get(t.kind) || []), t])
  const pace = labelPace(input.labelEvents, range).byPerson[person]
  return {
    done: done.sort((a, b) => Number(b.late) - Number(a.late) || b.took - a.took),
    open: open.sort((a, b) => b.took - a.took),
    kinds: [...kinds.entries()].map(([kind, ts]) => ({
      kind,
      done: ts.length,
      onTime: ts.filter(t => t.late === false).length,
      late: ts.filter(t => t.late).length,
      median: round1(median(ts.map(t => t.took))!),
      usual: kind === 'manual' || !usual[kind] ? null : round1(usual[kind]!.median),
    })).sort((a, b) => b.done - a.done),
    per10: pace?.per10 ?? null,
    labels: pace?.labels ?? 0,
  }
}
