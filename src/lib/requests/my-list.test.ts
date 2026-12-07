import { describe, expect, it } from 'vitest'
import { adminStartTab, lastActivity, splitMyRequests, staleCutoff, STALE_DAYS } from './my-list'

const NOW = new Date('2026-12-06T12:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString()

describe('splitMyRequests („Моите заявки“)', () => {
  it('keeps recent requests that are still moving on top, in order', () => {
    const list = [
      { id: 'a', status: 'pending', created_at: daysAgo(1) },
      { id: 'b', status: 'in_transit', created_at: daysAgo(20), accepted_at: daysAgo(19), in_transit_at: daysAgo(3) },
      { id: 'c', status: 'delivered', created_at: daysAgo(5), delivered_at: daysAgo(2) },
    ]
    const r = splitMyRequests(list, NOW)
    expect(r.open.map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(r.older).toEqual([])
  })

  it('folds requests stuck since the switch to Пратки under „По-стари“', () => {
    // Prod: „Приета“ from May, „На път“ and „Доставена“ from November, never closed.
    const list = [
      { id: 'may', status: 'accepted', created_at: '2026-05-16T08:00:00Z', accepted_at: '2026-05-16T09:00:00Z' },
      { id: 'nov', status: 'in_transit', created_at: '2026-11-10T08:00:00Z', in_transit_at: '2026-11-17T08:00:00Z' },
      { id: 'dlv', status: 'delivered', created_at: '2026-11-15T08:00:00Z', delivered_at: '2026-11-20T08:00:00Z' },
    ]
    const r = splitMyRequests(list, NOW)
    expect(r.open).toEqual([])
    expect(r.older.map(x => x.id)).toEqual(['may', 'nov', 'dlv'])
  })

  it('puts finished requests with the old ones, however recent', () => {
    const list = [
      { id: 'ok', status: 'confirmed', created_at: daysAgo(1) },
      { id: 'no', status: 'rejected', created_at: daysAgo(0) },
    ]
    expect(splitMyRequests(list, NOW).open).toEqual([])
  })

  it(`treats exactly ${STALE_DAYS} days without movement as still open, one more as old`, () => {
    const edge = { status: 'accepted', created_at: daysAgo(STALE_DAYS) }
    const past = { status: 'accepted', created_at: daysAgo(STALE_DAYS + 1) }
    const r = splitMyRequests([edge, past], NOW)
    expect(r.open).toEqual([edge])
    expect(r.older).toEqual([past])
  })
})

describe('lastActivity / staleCutoff', () => {
  it('takes the latest step', () => {
    expect(lastActivity({ status: 'delivered', created_at: daysAgo(10), accepted_at: daysAgo(8), delivered_at: daysAgo(1) }))
      .toBe(new Date(daysAgo(1)).getTime())
  })
  it('ignores missing dates', () => {
    expect(lastActivity({ status: 'pending', created_at: daysAgo(3), accepted_at: null })).toBe(new Date(daysAgo(3)).getTime())
  })
  it('is STALE_DAYS before now', () => {
    expect(staleCutoff(NOW)).toBe(daysAgo(STALE_DAYS))
  })
})

describe('adminStartTab', () => {
  it('opens on „Чакащи“ while something waits', () => {
    expect(adminStartTab(2, 5)).toBe('pending')
  })
  it('opens on „В процес“ when nothing waits but something moves', () => {
    expect(adminStartTab(0, 3)).toBe('in_progress')
  })
  it('stays on „Чакащи“ when there is nothing at all', () => {
    expect(adminStartTab(0, 0)).toBe('pending')
  })
})
