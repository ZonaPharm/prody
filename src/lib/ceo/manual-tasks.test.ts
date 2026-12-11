import { describe, expect, it } from 'vitest'
import { dueText, estimateOf, hoursText, isOverdue, manualAssignedText, manualCard, manualLateText, sofiaEndOfDay, type ManualTask } from './manual-tasks'
import { freePeople } from './brief'

const NOW = Date.parse('2026-12-05T08:00:00Z') // 10:00 in Sofia
const T = (over: Partial<ManualTask> = {}): ManualTask => ({
  id: 'm1', title: 'Подреди витрината', note: null, assignee_id: 'a', created_by: 'ceo', created_at: '2026-12-04T08:00:00Z',
  estimate_hours: '1.5', due_at: null, status: 'open', done_at: null, done_by: null, done_note: null, ...over,
})

describe('manual tasks', () => {
  it('the deadline is the end of that day in Sofia, winter and summer', () => {
    expect(sofiaEndOfDay('2026-12-05')).toBe('2026-12-05T21:59:00.000Z')
    expect(sofiaEndOfDay('2026-07-01')).toBe('2026-07-01T20:59:00.000Z')
  })

  it('late only when open and past the deadline', () => {
    expect(isOverdue(T({ due_at: '2026-12-04T21:59:00Z' }), NOW)).toBe(true)
    expect(isOverdue(T({ due_at: '2026-12-05T21:59:00Z' }), NOW)).toBe(false)
    expect(isOverdue(T({ due_at: '2026-12-04T21:59:00Z', status: 'done' }), NOW)).toBe(false)
    expect(isOverdue(T(), NOW)).toBe(false)
  })

  it('days in words, hours as work time', () => {
    expect(dueText('2026-12-05T21:59:00Z', NOW)).toBe('днес')
    expect(dueText('2026-12-06T21:59:00Z', NOW)).toBe('утре')
    expect(dueText('2026-12-04T21:59:00Z', NOW)).toBe('вчера')
    expect(dueText('2026-12-10T21:59:00Z', NOW)).toBe('10.12')
    expect(hoursText(1.5)).toBe('1,5 ч.')
    expect(hoursText(30)).toBe('30 ч.')
    expect(estimateOf(T({ estimate_hours: null }))).toBeNull()
    expect(estimateOf(T())).toBe(1.5)
  })

  it('the card in „Задачи“: who gave it, by when, about how long, with „Готово“', () => {
    const c = manualCard(T({ due_at: '2026-12-04T21:59:00Z', note: 'Новата козметика отпред' }), 'Мира', NOW)
    expect(c).toMatchObject({
      key: 'manual-m1', tone: 'late', label: 'Задача от Мира', title: 'Подреди витрината',
      when: 'Срокът беше вчера', detail: 'Новата козметика отпред · Около 1,5 ч.', manual: { id: 'm1', from: 'Мира' },
    })
    expect(manualCard(T(), null, NOW)).toMatchObject({ tone: 'do', label: 'Задача', when: undefined, detail: 'Около 1,5 ч.' })
  })

  it('the notifications', () => {
    expect(manualAssignedText(T({ due_at: '2026-12-06T21:59:00Z' }), 'Мира', NOW))
      .toEqual({ kind: 'task_assigned', title: 'Нова задача: Подреди витрината', body: 'От Мира. Срок: утре. Около 1,5 ч.' })
    expect(manualLateText(T({ due_at: '2026-12-04T21:59:00Z' }), NOW).body).toMatch(/^Срокът беше вчера\. /)
  })
})

describe('„Свободни сега“', () => {
  it('active people with nothing on their name; never the CEO', () => {
    const people = [
      { id: 'a', active: true, roles: ['office'] },
      { id: 'b', active: true, roles: ['seller'] },
      { id: 'c', active: false, roles: ['seller'] },
      { id: 'ceo', active: true, roles: ['ceo', 'admin'] },
    ]
    expect(freePeople(people, new Set(['a'])).map(p => p.id)).toEqual(['b'])
  })
})
