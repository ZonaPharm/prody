import { describe, expect, it } from 'vitest'
import { boardCards, NOBODY } from './board'
import type { BriefManual, BriefPerson, BriefTask } from './brief-data'

const person = (id: string, group: BriefPerson['group'] = 'office'): BriefPerson => ({ id, name: id.toUpperCase(), group, place: 'Офис' })
const task = (over: Partial<BriefTask>): BriefTask => ({
  key: 'label:d1', kind: 'label', ref: 'd1', title: 'Етикети', waitsFor: '—', ownerId: null, waited: 3, over: null,
  deadline: null, reminded: null, candidates: [], href: '/deliveries/d1', ...over,
})
const manual = (over: Partial<BriefManual>): BriefManual => ({
  id: 'm1', title: 'Витрина', note: null, assigneeId: 'a', assignee: 'A', estimate: 2, dueAt: null, overdue: false, reminded: null, ...over,
})

describe('boardCards', () => {
  const people = [person('a'), person('b'), person('s', 'stores')]

  it('a task from the work goes only to who may do it, and back to „Никой“ only when someone has it', () => {
    const [c] = boardCards({ people, manual: [], board: [task({ candidates: [{ id: 'b', name: 'B' }] })] })
    expect(c.owner).toBe(NOBODY)
    expect(c.may('b')).toBe(true)
    expect(c.may('s')).toBe(false) // a seller may not label
    expect(c.may(NOBODY)).toBe(false) // already nobody's

    const [owned] = boardCards({ people, manual: [], board: [task({ ownerId: 'a', candidates: [{ id: 'b', name: 'B' }] })] })
    expect(owned.owner).toBe('a')
    expect(owned.may(NOBODY)).toBe(true)
    expect(owned.may('a')).toBe(false)
  })

  it('sending stays with the trip', () => {
    const [c] = boardCards({ people, manual: [], board: [task({ key: 'send:t1', kind: 'send', ownerId: 'a', candidates: [] })] })
    expect(c.may('b')).toBe(false)
    expect(c.may(NOBODY)).toBe(false)
    expect(c.fixed).toMatch(/курса/)
  })

  it('a task the CEO gave goes to anyone active, never to „Никой“', () => {
    const [c] = boardCards({ people, manual: [manual({})], board: [] })
    expect(c.owner).toBe('a')
    expect(c.may('s')).toBe(true)
    expect(c.may('b')).toBe(true)
    expect(c.may('a')).toBe(false)
    expect(c.may(NOBODY)).toBe(false)
    expect(c.may('gone')).toBe(false)
  })

  it('late first, the latest on top', () => {
    const cards = boardCards({
      people,
      manual: [manual({ id: 'm2', overdue: true })],
      board: [task({ key: 'k1', over: null }), task({ key: 'k2', over: 5 }), task({ key: 'k3', over: 30 })],
    })
    expect(cards.map(c => c.key)).toEqual(['k3', 'k2', 'manual:m2', 'k1'])
  })
})

describe('boardCards: store acceptance by the store rule', () => {
  const people = [person('a'), person('s', 'stores'), person('t', 'stores')]
  it('sits with the store\'s person, may be given to another, not let go to „Никой“', () => {
    const [c] = boardCards({ people, manual: [], board: [task({ key: 'store:sh1', kind: 'store', ref: 'sh1', ownerId: 's', auto: 'only', candidates: [{ id: 'a', name: 'A' }] })] })
    expect(c.owner).toBe('s')
    expect(c.why).toMatch(/единственият продавач/)
    expect(c.may('a')).toBe(true)
    expect(c.may(NOBODY)).toBe(false)
  })
  it('taken by someone: may go back to „Никой“ as before', () => {
    const [c] = boardCards({ people, manual: [], board: [task({ key: 'store:sh1', kind: 'store', ref: 'sh1', ownerId: 's', candidates: [] })] })
    expect(c.why).toBeUndefined()
    expect(c.may(NOBODY)).toBe(true)
  })
})
