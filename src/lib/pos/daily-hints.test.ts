import { describe, expect, it } from 'vitest'
import { addDays, dayDiff, findSlowProducts, hintTip, pickDailyHints, shortText, type SlowProduct } from './daily-hints'

const TODAY = '2026-12-05'
const at = (day: string) => `${day}T08:00:00Z`

describe('findSlowProducts', () => {
  it('keeps products in the store at least 30 days that sold at most 1 in the window', () => {
    const out = findSlowProducts({
      today: TODAY,
      batches: [
        { product_id: 'old-unsold', quantity_remaining: 4, created_at: at('2026-09-01') },
        { product_id: 'old-one-sale', quantity_remaining: 2, created_at: at('2026-10-20') },
        { product_id: 'old-selling', quantity_remaining: 5, created_at: at('2026-09-01') },
        { product_id: 'new', quantity_remaining: 3, created_at: at('2026-11-20') },
        { product_id: 'empty', quantity_remaining: 0, created_at: at('2026-08-01') },
      ],
      sales: [
        { product_id: 'old-one-sale', quantity: 1 },
        { product_id: 'old-selling', quantity: 1 },
        { product_id: 'old-selling', quantity: 1 },
      ],
    })
    expect(out.map(p => p.product_id)).toEqual(['old-unsold', 'old-one-sale'])
    expect(out[0]).toMatchObject({ units: 4, sold: 0, days: 95 })
  })

  it('counts age from the oldest unit and sums the units of all batches', () => {
    const [p] = findSlowProducts({
      today: TODAY,
      batches: [
        { product_id: 'a', quantity_remaining: 1, created_at: at('2026-11-30') },
        { product_id: 'a', quantity_remaining: '2', created_at: at('2026-10-01') },
      ],
      sales: [],
    })
    expect(p).toMatchObject({ product_id: 'a', units: 3, days: 65 })
  })

  it('leaves out products that are not active', () => {
    const out = findSlowProducts({
      today: TODAY,
      activeIds: new Set(['a']),
      batches: [
        { product_id: 'a', quantity_remaining: 1, created_at: at('2026-09-01') },
        { product_id: 'b', quantity_remaining: 1, created_at: at('2026-09-01') },
      ],
      sales: [],
    })
    expect(out.map(p => p.product_id)).toEqual(['a'])
  })

  it('a quantity of 2 in one sale is 2 sold', () => {
    const out = findSlowProducts({
      today: TODAY,
      batches: [{ product_id: 'a', quantity_remaining: 1, created_at: at('2026-09-01') }],
      sales: [{ product_id: 'a', quantity: 2 }],
    })
    expect(out).toEqual([])
  })

  it('orders longest standing first, then more units', () => {
    const out = findSlowProducts({
      today: TODAY,
      batches: [
        { product_id: 'b', quantity_remaining: 1, created_at: at('2026-10-01') },
        { product_id: 'c', quantity_remaining: 9, created_at: at('2026-10-01') },
        { product_id: 'a', quantity_remaining: 1, created_at: at('2026-08-01') },
      ],
      sales: [],
    })
    expect(out.map(p => p.product_id)).toEqual(['a', 'c', 'b'])
  })
})

const list = (ids: string[]): SlowProduct[] => ids.map((id, i) => ({ product_id: id, units: 1, days: 100 - i, sold: 0 }))

describe('pickDailyHints', () => {
  it('returns all when there are no more than the count', () => {
    expect(pickDailyHints({ slow: list(['a', 'b']), today: TODAY }).map(p => p.product_id)).toEqual(['a', 'b'])
  })

  it('without history rotates by day, so consecutive days differ', () => {
    const slow = list(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    const d1 = pickDailyHints({ slow, today: '2026-12-05' }).map(p => p.product_id)
    const d2 = pickDailyHints({ slow, today: '2026-12-06' }).map(p => p.product_id)
    expect(d1).toHaveLength(3)
    expect(d2).toHaveLength(3)
    expect(d1.filter(id => d2.includes(id))).toEqual([])
  })

  it('never shown first, in list order; recently shown are skipped', () => {
    const slow = list(['a', 'b', 'c', 'd', 'e'])
    const out = pickDailyHints({
      slow, today: TODAY,
      shown: [{ product_id: 'a', day: '2026-12-04' }, { product_id: 'b', day: '2026-12-04' }],
    })
    expect(out.map(p => p.product_id)).toEqual(['c', 'd', 'e'])
  })

  it('after never shown, the one shown longest ago', () => {
    const slow = list(['a', 'b', 'c', 'd'])
    const out = pickDailyHints({
      slow, today: TODAY,
      shown: [
        { product_id: 'a', day: '2026-12-04' },
        { product_id: 'b', day: '2026-11-01' },
        { product_id: 'c', day: '2026-11-20' },
      ],
    })
    expect(out.map(p => p.product_id)).toEqual(['d', 'b', 'c'])
  })

  it('fills in with recently shown only when nothing else is left', () => {
    const slow = list(['a', 'b', 'c', 'd'])
    const out = pickDailyHints({
      slow, today: TODAY,
      shown: [
        { product_id: 'a', day: '2026-12-04' },
        { product_id: 'b', day: '2026-12-03' },
        { product_id: 'c', day: '2026-12-02' },
      ],
    })
    expect(out.map(p => p.product_id)).toEqual(['d', 'c', 'b'])
  })

  it('ignores entries of today (they are today’s own pick)', () => {
    const slow = list(['a', 'b', 'c', 'd'])
    const out = pickDailyHints({ slow, today: TODAY, shown: [{ product_id: 'a', day: TODAY }, { product_id: 'z', day: '2026-11-01' }] })
    expect(out.map(p => p.product_id)).toEqual(['a', 'b', 'c'])
  })
})

describe('hintTip', () => {
  it('prefers the own sales tip', () => {
    expect(hintTip({ sales_tip: ' Предложете при кашлица. ', description: 'Сироп' })).toEqual({ text: 'Предложете при кашлица.', own: true })
  })

  it('falls back to the description without HTML, shortened', () => {
    const t = hintTip({ description: `<p>Крем за ръце.</p><p>${'Много дълъг текст '.repeat(20)}</p>` })
    expect(t?.own).toBe(false)
    expect(t?.text.startsWith('Крем за ръце.')).toBe(true)
    expect(t!.text.length).toBeLessThanOrEqual(181)
    expect(t?.text).not.toContain('<')
  })

  it('then the shop’s short description, then usage', () => {
    expect(hintTip({ wp_short_description: 'Кратко' })?.text).toBe('Кратко')
    expect(hintTip({ wp_usage: '2 пъти дневно' })?.text).toBe('2 пъти дневно')
  })

  it('is null without any text', () => {
    expect(hintTip({ description: '  ', sales_tip: null })).toBeNull()
  })
})

describe('shortText', () => {
  it('cuts at a sentence end when there is one', () => {
    expect(shortText('Първо изречение тук. Второ изречение, което е по-дълго от лимита.', 30)).toBe('Първо изречение тук.')
  })
  it('else at a word with an ellipsis', () => {
    expect(shortText('дума дума дума дума дума', 12)).toBe('дума дума…')
  })
})

describe('dayDiff', () => {
  it('counts calendar days', () => {
    expect(dayDiff('2026-11-30', '2026-12-05')).toBe(5)
  })
})

describe('addDays', () => {
  it('moves across months', () => {
    expect(addDays('2026-12-05', -60)).toBe('2026-10-06')
  })
})

describe('pickWithExpiring', () => {
  const slow = (id: string, days = 40) => ({ product_id: id, units: 1, days, sold: 0 })
  it('puts the expiring products first, soonest first, then fills with slow ones', async () => {
    const { pickWithExpiring } = await import('./daily-hints')
    const got = pickWithExpiring({
      soon: [{ product_id: 'E1', units: 2, days: 10 }],
      slow: [slow('S1', 90), slow('S2', 60), slow('E1', 50)],
      today: '2026-12-11',
    })
    expect(got.map(p => p.product_id)).toEqual(['E1', 'S1', 'S2'])
  })
  it('takes only expiring ones when there are enough, rotating the rest by day', async () => {
    const { pickWithExpiring } = await import('./daily-hints')
    const soon = ['E1', 'E2', 'E3', 'E4'].map((id, i) => ({ product_id: id, units: 1, days: i + 1 }))
    const day1 = pickWithExpiring({ soon, slow: [slow('S1')], today: '2026-12-11', shown: [{ product_id: 'E9', day: '2026-12-01' }] })
    expect(day1.map(p => p.product_id)).toEqual(['E1', 'E2', 'E3'])
    const day2 = pickWithExpiring({
      soon, slow: [slow('S1')], today: '2026-12-12',
      shown: day1.map(p => ({ product_id: p.product_id, day: '2026-12-11' })),
    })
    expect(day2[0].product_id).toBe('E4')
    expect(day2).toHaveLength(3)
  })
  it('works as before without expiring products', async () => {
    const { pickWithExpiring, pickDailyHints } = await import('./daily-hints')
    const list = [slow('S1', 90), slow('S2', 80), slow('S3', 70), slow('S4', 60)]
    expect(pickWithExpiring({ soon: [], slow: list, today: '2026-12-11' }))
      .toEqual(pickDailyHints({ slow: list, today: '2026-12-11' }))
  })
})
