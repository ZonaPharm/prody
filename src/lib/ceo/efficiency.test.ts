import { describe, expect, it } from 'vitest'
import {
  buckets, buildEfficiency, formatDuration, fromManual, labelPace, labelSplit, limitFor, usualTimes, weekOf, weeklyMedians,
  type EffRow, type LabelEvent,
} from './efficiency'
import { drillKind, drillPerson } from './efficiency-drill'

const NOW = new Date('2026-12-11T12:00:00Z').getTime()
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * 3600000).toISOString()
let n = 0
const row = (p: Partial<EffRow>): EffRow => ({
  kind: 'pack', ref_id: `r${++n}`, ref_number: n, link_id: null, store_id: null,
  started_at: at(10), done_at: null, done_by: null, owner_id: null, ...p,
})
/** A finished task: took `took` hours, finished `ago` hours before now. */
const done = (kind: EffRow['kind'], took: number, ago: number, by: string, extra: Partial<EffRow> = {}) =>
  row({ kind, started_at: at(ago + took), done_at: at(ago), done_by: by, ...extra })

const RANGE = { from: '2026-12-08', to: '2026-12-11' }
const PREV = { from: '2026-12-04', to: '2026-12-07' }
const base = { labelEvents: [] as LabelEvent[], range: RANGE, prev: PREV, today: '2026-12-11', now: NOW }

describe('usual time', () => {
  it('is 3 of 4 of the tasks finished in the last 90 days, only with enough of them', () => {
    const rows = [1, 2, 3, 4, 5].map(t => done('pack', t, 24 * 20, 'ana'))
    const u = usualTimes([...rows, done('label', 1, 5, 'ana'), done('pack', 100, 24 * 120, 'ana')], NOW)
    expect(u.pack).toMatchObject({ p75: 4, n: 5, median: 3 })
    expect(u.label).toBeUndefined()
  })

  it('the CEO deadline wins over the usual time; a manual task has its own date', () => {
    const usual = { pack: { p75: 4, median: 3, n: 9 } }
    expect(limitFor({ kind: 'pack' }, { pack: 24 }, usual)).toEqual({ hours: 24, source: 'ceo' })
    expect(limitFor({ kind: 'pack' }, {}, usual)).toEqual({ hours: 4, source: 'usual' })
    expect(limitFor({ kind: 'send' }, {}, usual)).toBeNull()
    expect(limitFor({ kind: 'manual', due_at: '2026-12-10T21:59:00Z' }, {}, usual)).toEqual({ at: '2026-12-10T21:59:00Z', source: 'due' })
    expect(limitFor({ kind: 'manual', due_at: null }, {}, usual)).toBeNull()
  })
})

describe('efficiency per person', () => {
  it('is the share finished in time, of everything finished or late on their name', () => {
    const rows = [
      done('pack', 2, 5, 'ana'), done('pack', 3, 6, 'ana'), done('pack', 30, 7, 'ana'), // ana: 2 in time, 1 late (>24)
      row({ kind: 'pack', owner_id: 'ana', started_at: at(40) }), // open on her name, late now
      row({ kind: 'pack', owner_id: 'ana', started_at: at(1) }), // open, still fine
    ]
    const e = buildEfficiency({ ...base, rows, deadlines: { pack: 24 } })
    expect(e.people.ana).toMatchObject({ done: 3, onTime: 2, late: 1, open: 2, openLate: 1, efficiency: 50 })
  })

  it('a late task taken by someone counts on whoever took it, not who finished it', () => {
    const e = buildEfficiency({ ...base, rows: [done('label', 40, 5, 'ana', { owner_id: 'nasi' })], deadlines: { label: 24 } })
    expect(e.people.nasi).toMatchObject({ done: 1, late: 1, efficiency: 0 })
    expect(e.people.ana).toBeUndefined()
  })

  it('without a deadline uses the usual time; without either the task is only counted', () => {
    const history = [1, 1, 2, 2, 2, 2].map((t, i) => done('pack', t, 24 * 30 + i, 'x'))
    const e = buildEfficiency({ ...base, rows: [...history, done('pack', 1, 5, 'ana'), done('pack', 9, 6, 'ana'), done('send', 1, 5, 'ana')], deadlines: {} })
    expect(e.usual.pack?.p75).toBe(2)
    expect(e.people.ana).toMatchObject({ done: 3, onTime: 1, late: 1, noLimit: 1, efficiency: 50 })
  })

  it('open tasks do not count against a past period', () => {
    const rows = [row({ kind: 'pack', owner_id: 'ana', started_at: at(400) })]
    const e = buildEfficiency({ ...base, rows, deadlines: { pack: 24 }, range: { from: '2026-11-01', to: '2026-11-30' } })
    expect(e.people.ana).toBeUndefined()
    expect(e.stages.pack).toMatchObject({ open: 1, openLate: 1 })
  })

  it('manual tasks: in time by their date, no date = only counted', () => {
    const manual = fromManual([
      { id: 'm1', title: 'Опис', assignee_id: 'ivo', created_at: at(50), due_at: at(10), status: 'done', done_at: at(20), done_by: 'ivo' },
      { id: 'm2', title: 'Склад', assignee_id: 'ivo', created_at: at(50), due_at: at(30), status: 'done', done_at: at(5), done_by: 'ivo' },
      { id: 'm3', title: 'Снимки', assignee_id: 'ivo', created_at: at(50), due_at: null, status: 'done', done_at: at(5), done_by: 'ivo' },
      { id: 'm4', title: 'Отказана', assignee_id: 'ivo', created_at: at(50), due_at: at(30), status: 'cancelled', done_at: null, done_by: null },
    ])
    const e = buildEfficiency({ ...base, rows: manual, deadlines: {} })
    expect(e.people.ivo).toMatchObject({ done: 3, onTime: 1, late: 1, noLimit: 1, efficiency: 50 })
    expect(e.people.ivo.byKind.manual).toMatchObject({ done: 3 })
  })

  it('speed: their time against the team usual, from 3 tasks up', () => {
    const history = Array.from({ length: 8 }, (_, i) => done('pack', 4, 24 * 30 + i, 'x'))
    const fast = buildEfficiency({ ...base, rows: [...history, ...[1, 2, 2].map((t, i) => done('pack', t, 5 + i, 'ana'))], deadlines: {} })
    expect(fast.people.ana.speed).toBe(0.5)
    const few = buildEfficiency({ ...base, rows: [...history, done('pack', 1, 5, 'ana')], deadlines: {} })
    expect(few.people.ana.speed).toBeNull()
  })
})

describe('steps', () => {
  it('median time now and before, the change, and what is late', () => {
    const rows = [
      done('pack', 2, 5, 'a'), done('pack', 4, 6, 'a'), done('pack', 30, 7, 'a'),
      done('pack', 1, 24 * 5, 'a'), done('pack', 3, 24 * 5 + 1, 'a'),
      row({ kind: 'pack', started_at: at(30) }),
    ]
    const e = buildEfficiency({ ...base, rows, deadlines: { pack: 24 } })
    expect(e.stages.pack).toMatchObject({ done: 3, late: 1, median: 4, prevMedian: 2, changePct: 100, open: 1, openLate: 1 })
    expect(e.stages.pack.limit).toEqual({ hours: 24, source: 'ceo' })
  })

  it('labelling: the wait for the first label and the labelling itself', () => {
    const r = done('label', 10, 2, 'ana', { link_id: 'd1', ref_id: 'd1' })
    const events: LabelEvent[] = [
      { delivery_id: 'd1', created_by: 'ana', created_at: at(6), qty: 5 },
      { delivery_id: 'd1', created_by: 'ana', created_at: at(2), qty: 5 },
    ]
    expect(labelSplit([r], events, RANGE)).toMatchObject({ wait: 6, work: 4, labels: 10 })
  })

  it('label pace from the time between submissions, breaks left out', () => {
    const t0 = new Date('2026-12-10T08:00:00Z').getTime()
    const ev = (min: number, qty: number, who = 'ana'): LabelEvent => ({ delivery_id: 'd', created_by: who, created_at: new Date(t0 + min * 60000).toISOString(), qty })
    const p = labelPace([
      ev(0, 4), ev(0, 6), // one submission of 10, the first: its work is unknown
      ev(10, 20), // 10 min for 20
      ev(15, 5), // 5 min for 5
      ev(200, 30), // after a break: not counted as work
      ev(5, -3), // label kind change, not work
    ], RANGE)
    expect(p.labels).toBe(65)
    expect(p.per10).toBe(6) // 15 min / 25 labels × 10
    expect(p.byPerson.ana).toEqual({ labels: 65, per10: 6 })
  })
})

describe('helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(0.004)).toBe('под минута')
    expect(formatDuration(0.25)).toBe('15 мин.')
    expect(formatDuration(3.4)).toBe('3 ч.')
    expect(formatDuration(50)).toBe('2 д. 2 ч.')
    expect(formatDuration(null)).toBe('—')
  })

  it('spreads times into buckets', () => {
    expect(buckets([0.5, 2, 3, 30, 100, 10]).map(b => b.n)).toEqual([1, 2, 1, 1, 1])
  })

  it('weeks start on Monday; weekly medians oldest first', () => {
    expect(weekOf('2026-12-11')).toBe('2026-12-07')
    expect(weekOf('2026-12-07')).toBe('2026-12-07')
    expect(weekOf('2026-12-06')).toBe('2026-11-30')
    const w = weeklyMedians([done('pack', 2, 5, 'a'), done('pack', 4, 6, 'a'), done('pack', 8, 24 * 7, 'a'), done('label', 1, 5, 'a')], 'pack', '2026-12-11', 3)
    expect(w).toEqual([
      { week: '2026-11-23', median: null, n: 0 },
      { week: '2026-11-30', median: 8, n: 1 },
      { week: '2026-12-07', median: 3, n: 2 },
    ])
  })
})


describe('details', () => {
  const rows = [
    done('pack', 2, 5, 'ana'), done('pack', 30, 6, 'ana', { owner_id: 'ivo' }), done('pack', 4, 7, 'ivo'),
    done('pack', 9, 24 * 30, 'ana'), // before the period
    row({ kind: 'pack', owner_id: 'ivo', started_at: at(50) }),
    row({ kind: 'pack', started_at: at(3) }),
    done('label', 1, 5, 'ana'),
  ]
  const common = { rows, labelEvents: [], deadlines: { pack: 24 }, usual: {}, range: RANGE, now: NOW }

  it('a step: slowest first, longest waiting first, by person', () => {
    const d = drillKind({ ...common, kind: 'pack' })
    expect(d.done.map(t => t.took)).toEqual([30, 4, 2])
    expect(d.done[0]).toMatchObject({ who: 'ivo', late: true })
    expect(d.open.map(t => t.took)).toEqual([50, 3])
    expect(d.people).toEqual([
      { id: 'ivo', done: 2, onTime: 1, late: 1, median: 17, per10: null },
      { id: 'ana', done: 1, onTime: 1, late: 0, median: 2, per10: null },
    ])
    expect(d.spread.map(b => b.n)).toEqual([0, 1, 1, 1, 0])
    expect(d.weeks).toHaveLength(12)
  })

  it('a person: late first, what waits on their name, each kind', () => {
    const d = drillPerson({ ...common, person: 'ivo' })
    expect(d.done.map(t => t.took)).toEqual([30, 4])
    expect(d.open.map(t => t.took)).toEqual([50])
    expect(d.kinds).toEqual([{ kind: 'pack', done: 2, onTime: 1, late: 1, median: 17, usual: null }])
  })
})
