import { describe, expect, it } from 'vitest'
import { buildWorkload, doneText, groupOf } from './workload'

const WH = new Set(['office-store'])
const P = (id: string, roles: string[], store_id: string | null = null) => ({ id, roles, store_id, active: true })

describe('groups', () => {
  it('Офис by role, store people, other admins', () => {
    expect(groupOf(P('a', ['office', 'driver', 'seller'], 'office-store'), WH)).toBe('office')
    expect(groupOf(P('b', ['seller'], 's1'), WH)).toBe('stores')
    expect(groupOf(P('c', ['admin', 'accountant']), WH)).toBe('admins')
    expect(groupOf(P('d', ['ceo', 'admin', 'office', 'seller']), WH)).toBe('office')
  })
})

describe('workload', () => {
  const people = [P('nasi', ['office']), P('iv', ['office']), P('nat', ['office']), P('s1', ['seller'], 's1'), P('s2', ['seller'], 's2'), P('idle', ['seller'], 's3')]

  it('share = average part of each kind the group did; more than 1.5× fair = много, under half = малко', () => {
    const out = buildWorkload({
      people, warehouseIds: WH,
      done: {
        nasi: { labels: 300, packed: 8, received: 2 },
        iv: { labels: 60, packed: 2, sent: 4 },
        nat: { labels: 40 },
        s1: { sold: 300 },
        s2: { sold: 100 },
      },
      saleDays: { s1: 6, s2: 5 },
      openNow: { nasi: 6, iv: 1 },
      lateNow: { nasi: 1 },
    })
    const by = Object.fromEntries(out.map(l => [l.id, l]))
    expect(out.map(l => l.id)).toEqual(['nasi', 'iv', 'nat', 's1', 's2'])
    // Офис: labels (all 3, part 0.75), packed (2 of 3, 0.8), received (1 of 3, 1), sent (1 of 3, 0)
    // → (1·0.75 + ⅔·0.8 + ⅓·1 + ⅓·0) / (1 + ⅔ + ⅓ + ⅓)
    expect(by.nasi.share).toBeCloseTo(0.693, 3)
    expect(by.nasi).toMatchObject({ group: 'office', level: 'high', overloadedNow: true, openNow: 6, lateNow: 1 })
    expect(by.iv.level).toBe('normal')
    expect(by.nat.level).toBe('low')
    expect(by.s1).toMatchObject({ group: 'stores', share: 0.75, level: 'high', saleDays: 6 })
    expect(by.s2).toMatchObject({ share: 0.25, level: 'low' })
    expect(by.idle).toBeUndefined()
  })

  it('a kind only one of the group does counts little (one seller took in the only shipment)', () => {
    const out = buildWorkload({
      people: [P('a', ['seller'], 's1'), P('b', ['seller'], 's2')], warehouseIds: WH,
      done: { a: { sold: 100 }, b: { sold: 100, accepted: 1 } }, saleDays: {}, openNow: {}, lateNow: {},
    })
    const by = Object.fromEntries(out.map(l => [l.id, l]))
    expect(by.a.share).toBeCloseTo(0.333, 3) // (1·0.5 + ½·0) / 1.5
    expect(by.b.share).toBeCloseTo(0.667, 3)
    expect([by.a.level, by.b.level]).toEqual(['normal', 'normal'])
  })

  it('alone in a group: always normal; open tasks alone count as activity', () => {
    const out = buildWorkload({
      people: [P('a', ['admin'])], warehouseIds: WH, done: {}, saleDays: {}, openNow: { a: 2 }, lateNow: {},
    })
    expect(out).toEqual([expect.objectContaining({ id: 'a', group: 'admins', share: null, level: 'normal', overloadedNow: false })])
  })

  it('in words', () => {
    expect(doneText({ labels: 340, received: 1, sold: 1200 })).toBe('1200 продадени бройки, 1 приета доставка, 340 етикета')
  })
})

describe('workload: tasks the CEO gave', () => {
  it('count as their own kind with the estimated hours; one with only an open task still shows', () => {
    const out = buildWorkload({
      people: [P('a', ['office']), P('b', ['office']), P('c', ['seller'], 's1')],
      warehouseIds: WH,
      done: { a: { labels: 10, manual: 2 }, b: { labels: 10 } },
      saleDays: {},
      openNow: { c: 1 },
      lateNow: {},
      manualHours: { a: 3.5 },
      openHours: { c: 2 },
    })
    const by = Object.fromEntries(out.map(l => [l.id, l]))
    expect(doneText(by.a.done)).toBe('10 етикета, 2 възложени задачи')
    expect(by.a).toMatchObject({ manualHours: 3.5, openHours: 0 })
    // labels: half each (weight 1); manual: all a's (weight ½) → a (0.5 + 0.5) / 1.5
    expect(by.a.share).toBeCloseTo(0.667, 3)
    expect(by.c).toMatchObject({ openNow: 1, openHours: 2, share: null })
  })
})
