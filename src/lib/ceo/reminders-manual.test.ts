import { describe, expect, it } from 'vitest'
import { releaseTask, runTaskReminders } from './reminders-db'

// The morning run and „Напомни“ for the tasks the CEO gave, and „Никой“ on the board,
// against a small stand-in for the service-role client.

const NOW = Date.parse('2026-12-05T05:00:00Z') // 7:00 in Sofia

function fakeAdmin(tables: Record<string, any[]>) {
  const inserted: Record<string, any[]> = {}
  const rpcs: { fn: string; args: any }[] = []
  const query = (rows: any[]) => {
    let out = rows
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => { out = out.filter(r => r[c] === v); return q },
      gte: (c: string, v: string) => { out = out.filter(r => r[c] >= v); return q },
      order: () => q,
      limit: () => q,
      range: () => Promise.resolve({ data: out, error: null }),
      maybeSingle: () => Promise.resolve({ data: out[0] ?? null, error: null }),
      then: (ok: any, bad: any) => Promise.resolve({ data: out, error: null }).then(ok, bad),
    }
    return q
  }
  return {
    inserted,
    rpcs,
    from: (t: string) => ({
      ...query(tables[t] ?? []),
      insert: (rows: any[]) => { (inserted[t] ||= []).push(...rows); return Promise.resolve({ error: null }) },
    }),
    rpc: (fn: string, args: any) => {
      rpcs.push({ fn, args })
      return fn === 'claim_task' ? Promise.resolve({ data: 'ok', error: null }) : query([])
    },
  }
}

const users = [
  { id: 'nasi', display_name: 'Наси', roles: ['office'], is_active: true },
  { id: 'sell', display_name: 'Ани', roles: ['seller'], store_id: 's1', is_active: true },
  { id: 'gone', display_name: 'Стар', roles: ['seller'], is_active: false },
]
const m = (id: string, assignee: string, due: string | null) => ({ id, title: `Задача ${id}`, assignee_id: assignee, status: 'open', due_at: due, estimate_hours: null })

describe('reminders for the tasks the CEO gave', () => {
  it('7:00: each one past its deadline, once a day, to whom it was given, in their own „Задачи“', async () => {
    const admin = fakeAdmin({
      users, stores: [], task_deadlines: [],
      manual_tasks: [m('late1', 'nasi', '2026-12-04T21:59:00Z'), m('late2', 'sell', '2026-12-03T21:59:00Z'),
        m('intime', 'nasi', '2026-12-05T21:59:00Z'), m('nodue', 'nasi', null), m('already', 'nasi', '2026-12-04T21:59:00Z'),
        m('noone', 'gone', '2026-12-04T21:59:00Z')],
      task_reminders: [{ kind: 'manual', ref_id: 'already', reminded_at: '2026-12-05T04:30:00Z' }],
    })
    const r = await runTaskReminders(admin, { now: NOW })
    expect(r).toEqual({ tasks: 3, notified: 2, names: ['Наси', 'Ани'] })
    expect(admin.inserted.notifications.map((n: any) => [n.user_id, n.kind, n.link])).toEqual([
      ['nasi', 'task_late', '/tasks'], ['sell', 'task_late', '/my-tasks'],
    ])
    expect(admin.inserted.task_reminders.map((x: any) => [x.kind, x.ref_id, x.recipients])).toEqual([
      ['manual', 'late1', 1], ['manual', 'late2', 1], ['manual', 'noone', 0],
    ])
  })

  it('„Напомни“ on one: now, even in time', async () => {
    const admin = fakeAdmin({ users, stores: [], task_deadlines: [], task_reminders: [], manual_tasks: [m('intime', 'nasi', '2026-12-05T21:59:00Z')] })
    const r = await runTaskReminders(admin, { now: NOW, only: { kind: 'manual', ref: 'intime' }, by: 'ceo' })
    expect(r.names).toEqual(['Наси'])
    expect(admin.inserted.task_reminders[0]).toMatchObject({ kind: 'manual', ref_id: 'intime', by_user: 'ceo' })
    expect(admin.rpcs).toEqual([]) // the deliveries' tasks are not read for it
  })
})

describe('„Никой“ on the board', () => {
  it('frees it in the name of who had it; nothing to do when nobody had it', async () => {
    const admin = fakeAdmin({ task_claims: [{ kind: 'pack', ref_id: 't1', user_id: 'nasi' }] })
    expect(await releaseTask(admin, { kind: 'pack', ref: 't1' })).toBe('ok')
    expect(admin.rpcs).toEqual([{ fn: 'claim_task', args: { p_kind: 'pack', p_ref: 't1', p_user: 'nasi', p_take: false } }])
    expect(await releaseTask(admin, { kind: 'label', ref: 'd9' })).toBe('ok')
    expect(admin.rpcs).toHaveLength(1)
  })
})
