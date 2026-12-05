import { describe, expect, it } from 'vitest'
import { actTotals, remindedText, whoDidWhat } from './brief'

describe('who filed and did what', () => {
  it('per person, the busiest first, in words', () => {
    const out = whoDidWhat([
      { user_id: 'a', kind: 'request' },
      { user_id: 'b', kind: 'request' },
      { user_id: 'b', kind: 'request' },
      { user_id: 'b', kind: 'signal' },
      { user_id: 'a', kind: 'labelled', n: 120 },
      { user_id: null, kind: 'packed' },
    ])
    expect(out).toEqual([
      { userId: 'b', total: 3, acts: [{ kind: 'request', n: 2 }, { kind: 'signal', n: 1 }], text: '2 заявки, 1 сигнал „Не е наред“' },
      { userId: 'a', total: 2, acts: [{ kind: 'request', n: 1 }, { kind: 'labelled', n: 120 }], text: '1 заявка, 120 етикета' },
    ])
    expect(actTotals([{ user_id: 'a', kind: 'request' }, { user_id: 'b', kind: 'request' }])).toEqual({ request: 2 })
  })
})

describe('when it was reminded', () => {
  it('today in the morning, by itself; yesterday by hand; how many times', () => {
    expect(remindedText({ at: '2026-12-05T05:00:00Z', auto: true, count: 1 }, '2026-12-05', '2026-12-04')).toBe('Напомнено днес в 7:00, сутрешното')
    expect(remindedText({ at: '2026-12-04T09:15:00Z', auto: false, count: 3 }, '2026-12-05', '2026-12-04')).toBe('Напомнено вчера в 11:15, ръчно · 3 пъти досега')
    expect(remindedText(null, '2026-12-05', '2026-12-04')).toBeNull()
  })
})
