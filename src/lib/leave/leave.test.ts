import { describe, expect, it } from 'vitest'
import {
  addDays, busyReason, busyText, dayCount, leaveCheck, monthDays, rangeText, shiftMonth, substituteOptions,
  visibleLeaves, weekday, type LeaveRow, type Person, type SubstituteLink,
} from './leave'

const person = (id: string, store: string | null = 'Ботев'): Person => ({ id, name: id.toUpperCase(), store_id: store ? `s-${store}` : null, store, roles: [] })
const people = [person('ivan'), person('maria'), person('petar', 'Заимов'), person('nasi', null)]

let n = 0
function leave(p: Partial<LeaveRow> & Pick<LeaveRow, 'user_id' | 'start_date' | 'end_date'>): LeaveRow {
  return {
    id: `l${++n}`, kind: 'paid', note: null, status: 'approved', substitute_id: null, store_id: 's-Ботев',
    created_by: p.user_id, created_at: '2026-12-01T10:00:00Z', decided_by: null, decided_at: null, refuse_reason: null, ...p,
  }
}
const links: SubstituteLink[] = [
  { user_id: 'ivan', substitute_id: 'petar', position: 2 },
  { user_id: 'ivan', substitute_id: 'maria', position: 1 },
]

describe('dates', () => {
  it('counts both days and moves across months and years', () => {
    expect(dayCount('2026-12-12', '2026-12-14')).toBe(3)
    expect(dayCount('2026-12-12', '2026-12-12')).toBe(1)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(monthDays('2027-02')).toHaveLength(28)
    expect(weekday('2026-12-07')).toBe(0) // Monday
    expect(weekday('2026-12-13')).toBe(6) // Sunday
  })

  it('writes ranges short', () => {
    expect(rangeText('2026-12-12', '2026-12-14', '2026-12-04')).toBe('12–14.12')
    expect(rangeText('2026-12-12', '2026-12-12', '2026-12-04')).toBe('12.12')
    expect(rangeText('2026-11-28', '2026-12-03', '2026-12-04')).toBe('28.11–03.12')
    expect(rangeText('2026-12-30', '2027-01-02', '2026-12-04')).toBe('30.12.2026–02.01.2027')
    expect(rangeText('2027-02-01', '2027-02-03', '2026-12-04')).toBe('01–03.02.2027')
  })
})

describe('who is free', () => {
  it('off, covering or free; waiting leave counts, refused and cancelled do not', () => {
    const leaves = [
      leave({ user_id: 'maria', start_date: '2026-12-10', end_date: '2026-12-11', status: 'pending' }),
      leave({ user_id: 'nasi', start_date: '2026-12-20', end_date: '2026-12-21', substitute_id: 'petar' }),
      leave({ user_id: 'petar', start_date: '2026-12-01', end_date: '2026-12-31', status: 'refused' }),
      leave({ user_id: 'ivan', start_date: '2026-12-01', end_date: '2026-12-31', status: 'cancelled', substitute_id: 'maria' }),
    ]
    expect(busyReason('maria', '2026-12-11', '2026-12-15', leaves)?.kind).toBe('off')
    expect(busyReason('maria', '2026-12-12', '2026-12-15', leaves)).toBeNull()
    expect(busyReason('petar', '2026-12-21', '2026-12-22', leaves)?.kind).toBe('covering')
    expect(busyReason('petar', '2026-12-21', '2026-12-22', leaves, leaves[1].id)).toBeNull()
  })

  it('picks the first free substitute in the CEO’s order', () => {
    const c = leaveCheck({ userId: 'ivan', start: '2026-12-12', end: '2026-12-14', kind: 'paid', leaves: [], links, people })
    expect(c.needed).toBe(true)
    expect(c.states.map(s => s.person.id)).toEqual(['maria', 'petar'])
    expect(c.pick?.id).toBe('maria')
    expect(c.allowed).toBe(true)
  })

  it('moves to the next one and refuses when none is free, except a sick leave', () => {
    const leaves = [
      leave({ user_id: 'maria', start_date: '2026-12-13', end_date: '2026-12-13' }),
      leave({ user_id: 'nasi', start_date: '2026-12-10', end_date: '2026-12-12', substitute_id: 'petar' }),
    ]
    const both = leaveCheck({ userId: 'ivan', start: '2026-12-12', end: '2026-12-14', kind: 'paid', leaves, links, people })
    expect(both.pick).toBeNull()
    expect(both.allowed).toBe(false)
    const later = leaveCheck({ userId: 'ivan', start: '2026-12-13', end: '2026-12-14', kind: 'paid', leaves, links, people })
    expect(later.pick?.id).toBe('petar')
    expect(leaveCheck({ userId: 'ivan', start: '2026-12-12', end: '2026-12-14', kind: 'sick', leaves, links, people }).allowed).toBe(true)
  })

  it('no list: no check; own overlap: never', () => {
    const own = [leave({ user_id: 'maria', start_date: '2026-12-12', end_date: '2026-12-12', status: 'pending' })]
    expect(leaveCheck({ userId: 'maria', start: '2026-12-01', end: '2026-12-02', kind: 'paid', leaves: own, links, people }))
      .toMatchObject({ needed: false, allowed: true, pick: null })
    const c = leaveCheck({ userId: 'maria', start: '2026-12-11', end: '2026-12-13', kind: 'sick', leaves: own, links, people })
    expect(c.ownOverlap?.id).toBe(own[0].id)
    expect(c.allowed).toBe(false)
  })

  it('says why in words', () => {
    const name = (id: string | null) => people.find(p => p.id === id)?.name ?? '—'
    const off = leave({ user_id: 'maria', start_date: '2026-12-13', end_date: '2026-12-14', status: 'pending' })
    expect(busyText({ kind: 'off', leave: off }, name, '2026-12-04')).toBe('в отпуск 13–14.12 (чака одобрение)')
    const cov = leave({ user_id: 'nasi', start_date: '2026-12-10', end_date: '2026-12-10', substitute_id: 'petar' })
    expect(busyText({ kind: 'covering', leave: cov }, name, '2026-12-04')).toBe('замества NASI 10.12')
  })

  it('CEO choices: own list first, then the same store, busy ones last', () => {
    const l = leave({ user_id: 'ivan', start_date: '2026-12-12', end_date: '2026-12-14', status: 'pending', substitute_id: 'maria' })
    const busy = leave({ user_id: 'petar', start_date: '2026-12-14', end_date: '2026-12-15' })
    const opts = substituteOptions(l, [l, busy], links, people)
    expect(opts.map(o => o.person.id)).toEqual(['maria', 'nasi', 'petar'])
    // maria is this leave's own substitute: not counted against it.
    expect(opts[0].busy).toBeNull()
    expect(opts[2].busy?.kind).toBe('off')
  })
})

describe('what colleagues see', () => {
  it('hides the kind, note and reason of others, and their refused or cancelled leave', () => {
    const leaves = [
      leave({ user_id: 'maria', kind: 'sick', note: 'грип', start_date: '2026-12-10', end_date: '2026-12-11' }),
      leave({ user_id: 'maria', start_date: '2026-12-20', end_date: '2026-12-21', status: 'refused', refuse_reason: 'много хора' }),
      leave({ user_id: 'ivan', kind: 'unpaid', note: 'сватба', start_date: '2026-12-22', end_date: '2026-12-23', status: 'refused' }),
    ]
    const seen = visibleLeaves(leaves, 'ivan', false)
    expect(seen).toHaveLength(2)
    expect(seen[0]).toMatchObject({ user_id: 'maria', kind: null, note: null })
    expect(seen[1]).toMatchObject({ user_id: 'ivan', kind: 'unpaid', note: 'сватба' })
    expect(visibleLeaves(leaves, 'ivan', true)).toEqual(leaves)
  })
})
