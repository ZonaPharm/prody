import { describe, expect, it } from 'vitest'
import { leaveTasks } from './tasks'
import type { LeaveRow, Person } from './leave'

const people: Person[] = [
  { id: 'ceo', name: 'Мира', store_id: null, store: null, roles: ['admin', 'ceo'] },
  { id: 'ivan', name: 'Иван', store_id: 's1', store: 'Ботев', roles: ['seller'] },
  { id: 'maria', name: 'Мария', store_id: 's2', store: 'Заимов', roles: ['seller'] },
]
const base: LeaveRow = {
  id: 'l1', user_id: 'ivan', kind: 'paid', start_date: '2026-12-12', end_date: '2026-12-14', note: null, status: 'pending',
  substitute_id: 'maria', store_id: 's1', created_by: 'ivan', created_at: '2026-12-04T10:00:00Z', decided_by: null, decided_at: null, refuse_reason: null,
}
const today = '2026-12-04'

describe('leave cards in Задачи', () => {
  it('the CEO gets one card per waiting leave, not their own', () => {
    const own = { ...base, id: 'l2', user_id: 'ceo', substitute_id: null }
    const t = leaveTasks({ me: 'ceo', ceo: true, today, leaves: [base, own], people, href: '/leave' })
    expect(t).toHaveLength(1)
    expect(t[0]).toMatchObject({ tone: 'do', title: 'Чака одобрение: Иван', when: '12–14.12 · 3 дни', detail: 'Заместник: Мария', href: '/leave' })
  })

  it('a leave that starts within two days is urgent; without a substitute it says so', () => {
    const soon = { ...base, start_date: '2026-12-06', substitute_id: null }
    const [t] = leaveTasks({ me: 'ceo', ceo: true, today, leaves: [soon], people, href: '/leave' })
    expect(t.tone).toBe('late')
    expect(t.detail).toMatch(/Без заместник/)
  })

  it('others do not see waiting leave', () => {
    expect(leaveTasks({ me: 'maria', ceo: false, today, leaves: [base], people, href: '/my-leave' })).toEqual([])
  })

  it('the substitute sees where and when, within 30 days and until it ends', () => {
    const ok = { ...base, status: 'approved' as const, decided_by: 'ceo', decided_at: '2026-12-04T11:00:00Z' }
    const [t] = leaveTasks({ me: 'maria', ceo: false, today, leaves: [ok], people, href: '/my-leave' })
    expect(t).toMatchObject({ tone: 'coming', title: 'Замествате Иван в Ботев', when: '12–14.12' })
    expect(leaveTasks({ me: 'maria', ceo: false, today: '2026-12-15', leaves: [ok], people, href: '/my-leave' })).toEqual([])
    expect(leaveTasks({ me: 'maria', ceo: false, today: '2026-11-01', leaves: [ok], people, href: '/my-leave' })).toEqual([])
    expect(leaveTasks({ me: 'maria', ceo: false, today: '2026-12-13', leaves: [ok], people, href: '/my-leave' })[0].when).toBe('12–14.12 · сега')
  })

  it('the person hears the answer for 3 days', () => {
    const refused = { ...base, status: 'refused' as const, substitute_id: null, decided_by: 'ceo', decided_at: '2026-12-04T11:00:00Z', refuse_reason: 'Инвентаризация' }
    const [t] = leaveTasks({ me: 'ivan', ceo: false, today, leaves: [refused], people, href: '/my-leave' })
    expect(t).toMatchObject({ title: 'Отпуската ви 12–14.12 е отказана', detail: 'Причина: Инвентаризация' })
    expect(leaveTasks({ me: 'ivan', ceo: false, today: '2026-12-09', leaves: [refused], people, href: '/my-leave' })).toEqual([])
    // The CEO's own leave, approved by themselves: no news.
    const mine = { ...base, user_id: 'ceo', status: 'approved' as const, decided_by: 'ceo', decided_at: '2026-12-04T11:00:00Z' }
    expect(leaveTasks({ me: 'ceo', ceo: true, today, leaves: [mine], people, href: '/leave' })).toEqual([])
  })
})
