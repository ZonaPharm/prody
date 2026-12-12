import { describe, expect, it } from 'vitest'
import { inboxTasks } from './tasks-data'
import { isMine } from '@/lib/tasks/waiting'

describe('inboxTasks (CEO: incoming documents waiting)', () => {
  it('no card when nothing waits', () => {
    expect(inboxTasks(0)).toEqual([])
  })
  it('one card with the count, opening Документи', () => {
    const [t] = inboxTasks(3)
    expect(t.title).toBe('3 писма с документи чакат преглед')
    expect(t.href).toBe('/documents')
    expect(inboxTasks(1)[0].title).toBe('1 писмо с документи чака преглед')
  })
  it('counts as the CEO\'s own waiting task (bell and „Чака те“)', () => {
    expect(isMine(inboxTasks(2)[0], { id: 'u', admin: true, office: false, ceo: true })).toBe(true)
  })
})
