import { describe, expect, it } from 'vitest'
import {
  dueToday,
  lastReminders,
  lateText,
  mayTake,
  openTasks,
  recipients,
  taskLink,
  taskRef,
  taskTitle,
  waitsFor,
  type Person,
} from './reminders'
import type { TimelineRow } from './tasks-report'
import { withOverdue, type Task } from '@/lib/deliveries/tasks'

const NOW = Date.parse('2026-12-05T05:00:00Z') // 07:00 in Sofia
const hoursAgo = (h: number) => new Date(NOW - h * 3600000).toISOString()

const row = (r: Partial<TimelineRow>): TimelineRow => ({
  kind: 'label', ref_id: 'd1', ref_number: 12, link_id: 'd1', store_id: null,
  started_at: hoursAgo(10), done_at: null, done_by: null, owner_id: null, ...r,
})

const P = (id: string, roles: string[], extra: Partial<Person> = {}): Person =>
  ({ id, name: id.toUpperCase(), roles, active: true, store_id: null, ...extra })

const people: Person[] = [
  P('ceo', ['ceo', 'admin']),
  P('adm', ['admin']),
  P('off', ['office']),
  P('off2', ['office'], { active: false }),
  P('sel', ['seller'], { store_id: 's1' }),
  P('sel2', ['seller'], { store_id: 's2' }),
]

describe('open tasks for the brief', () => {
  it('packing and sending go per trip; the rest per row', () => {
    expect(taskRef({ kind: 'pack', ref_id: 'sh1', link_id: 't1' })).toBe('t1')
    expect(taskRef({ kind: 'send', ref_id: 'sh1', link_id: 't1' })).toBe('t1')
    expect(taskRef({ kind: 'store', ref_id: 'sh1', link_id: 't1' })).toBe('sh1')
  })

  it('groups a trip, keeps the longest wait and says how late', () => {
    const t = openTasks([
      row({ kind: 'pack', ref_id: 'a', ref_number: 2, link_id: 't1', store_id: 's1', started_at: hoursAgo(5), owner_id: 'off' }),
      row({ kind: 'pack', ref_id: 'b', ref_number: 1, link_id: 't1', store_id: 's2', started_at: hoursAgo(30), owner_id: 'off' }),
      row({ kind: 'label', ref_id: 'd1', started_at: hoursAgo(3) }),
      row({ kind: 'label', ref_id: 'd2', started_at: hoursAgo(50), done_at: hoursAgo(1) }),
    ], { pack: 24, label: 48 }, NOW)
    expect(t).toHaveLength(2)
    expect(t[0]).toMatchObject({ key: 'pack:t1', ref: 't1', numbers: [1, 2], storeIds: ['s1', 's2'], ownerId: 'off', waited: 30, over: 6 })
    expect(t[1]).toMatchObject({ key: 'label:d1', over: null, waited: 3 })
  })

  it('a kind with no deadline is never late', () => {
    expect(openTasks([row({ started_at: hoursAgo(500) })], {}, NOW)[0].over).toBeNull()
  })
})

describe('who is reminded', () => {
  const late = (r: Partial<TimelineRow>, d = 1) => openTasks([row(r)], { label: d, pack: d, send: d, store: d, problem: d }, NOW)[0]

  it('whoever has it, alone', () => {
    expect(recipients(late({ owner_id: 'off' }), people).map(p => p.id)).toEqual(['off'])
  })
  it('nobody has it: Офис for labelling (not the inactive one), admins if there is no Офис; never the CEO', () => {
    expect(recipients(late({}), people).map(p => p.id)).toEqual(['off'])
    expect(recipients(late({}), people.filter(p => p.id !== 'off')).map(p => p.id)).toEqual(['adm'])
    expect(recipients(late({}), [P('mira', ['ceo', 'admin', 'office'])])).toEqual([])
    expect(recipients(late({ owner_id: 'ceo' }), people).map(p => p.id)).toEqual(['ceo'])
  })
  it('accepting: the people of that store only', () => {
    expect(recipients(late({ kind: 'store', ref_id: 'sh', store_id: 's2' }), people).map(p => p.id)).toEqual(['sel2'])
  })
  it('„Не е наред“: the admins; the Доставки switch is respected', () => {
    expect(recipients(late({ kind: 'problem', ref_id: 'g' }), [...people, P('desi', ['admin'])], p => p.id !== 'desi').map(p => p.id)).toEqual(['adm'])
  })
  it('an owner who left: the team instead', () => {
    expect(recipients(late({ owner_id: 'off2' }), people).map(p => p.id)).toEqual(['off'])
  })
})

describe('who may be given a task (as claim_task)', () => {
  it('labelling and packing: Офис or admin; problems: admin; accepting: that store or admin', () => {
    expect(mayTake(people[2], 'label', [])).toBe(true)
    expect(mayTake(people[4], 'label', [])).toBe(false)
    expect(mayTake(people[2], 'problem', [])).toBe(false)
    expect(mayTake(people[4], 'store', ['s1'])).toBe(true)
    expect(mayTake(people[5], 'store', ['s1'])).toBe(false)
    expect(mayTake(people[1], 'store', ['s1'])).toBe(true)
    expect(mayTake(people[3], 'label', [])).toBe(false)
    expect(mayTake(people[1], 'send', [])).toBe(false)
  })
})

describe('words and links', () => {
  const stores = (id: string) => ({ s1: 'Бургас', s2: 'Варна' } as Record<string, string>)[id]
  it('titles', () => {
    expect(taskTitle({ kind: 'label', numbers: [12], storeIds: [] }, stores)).toBe('Етикетиране на Д-000012')
    expect(taskTitle({ kind: 'pack', numbers: [1, 2], storeIds: ['s1', 's2'] }, stores)).toBe('Опаковане за Бургас и Варна')
    expect(taskTitle({ kind: 'store', numbers: [7], storeIds: ['s1'] }, stores)).toBe('Приемане на П-000007 в Бургас')
  })
  it('who it waits for', () => {
    const name = (id: string) => (id === 'off' ? 'Наси' : null)
    expect(waitsFor({ kind: 'label', ownerId: 'off' }, name)).toBe('Наси')
    expect(waitsFor({ kind: 'label', ownerId: null }, name)).toBe('Офис (никой не я е поел)')
    expect(waitsFor({ kind: 'send', ownerId: null }, name)).toBe('Офис, няма шофьор')
  })
  it('the reminder says how late and the deadline', () => {
    const t = openTasks([row({ started_at: hoursAgo(30) })], { label: 24 }, NOW)[0]
    expect(lateText(t, 'Етикетиране на Д-000012')).toEqual({
      kind: 'task_late',
      title: 'Закъснява: Етикетиране на Д-000012',
      body: 'Етикетиране с 6 ч. след срока (срок 1 д.). Моля, свършете я или я поемете.',
    })
  })
  it('links open the right screen for the person', () => {
    expect(taskLink({ kind: 'store', ref: 'sh' }, people[4])).toBe('/my-shipments/sh')
    expect(taskLink({ kind: 'store', ref: 'sh' }, people[1])).toBe('/tasks')
    expect(taskLink({ kind: 'pack', ref: 't1' }, people[2])).toBe('/deliveries/trips/t1')
    expect(taskLink({ kind: 'label', ref: 'd1' }, people[2])).toBe('/deliveries/labels?delivery=d1')
  })
})

describe('once a day', () => {
  const tasks = openTasks([
    row({ ref_id: 'd1', started_at: hoursAgo(30) }),
    row({ ref_id: 'd2', started_at: hoursAgo(30) }),
    row({ ref_id: 'd3', started_at: hoursAgo(2) }),
  ], { label: 24 }, NOW)
  it('late and not yet reminded today (Sofia); yesterday does not count', () => {
    const due = dueToday(tasks, [
      { kind: 'label', ref_id: 'd1', reminded_at: '2026-12-04T22:30:00Z' }, // 00:30 Sofia, today
      { kind: 'label', ref_id: 'd2', reminded_at: '2026-12-04T21:30:00Z' }, // 23:30 Sofia, yesterday
    ], NOW)
    expect(due.map(t => t.ref)).toEqual(['d2'])
  })
  it('the last reminder and how many', () => {
    expect(lastReminders([
      { kind: 'label', ref_id: 'd1', reminded_at: '2026-12-04T05:00:00Z', by_user: null },
      { kind: 'label', ref_id: 'd1', reminded_at: '2026-12-04T09:00:00Z', by_user: 'ceo' },
    ])).toEqual({ 'label:d1': { at: '2026-12-04T09:00:00Z', auto: false, count: 2 } })
  })
})

describe('late cards in Задачи', () => {
  const card = (key: string, claim?: Task['claim']): Task => ({ key, tone: 'do', icon: 'tag', label: 'x', title: key, claim })
  it('past the deadline: late, first, with how much', () => {
    const out = withOverdue([card('a'), card('b', { kind: 'label', ref: 'd1' })], new Map([['label:d1', 6]]), h => `${h} ч.`)
    expect(out.map(t => t.key)).toEqual(['b', 'a'])
    expect(out[0]).toMatchObject({ tone: 'late', overdue: 'След срока с 6 ч.' })
    expect(out[1].overdue).toBeUndefined()
  })
})
