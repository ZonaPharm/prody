import { describe, expect, it } from 'vitest'
import { closeFigures, countIsCurrent, latest, difference, differenceText, handedOver, parseCash, refundReceiptMethod, type CloseInputs, type CloseSaleRow } from './cash-close'

const DAY = '2026-12-11'
// Sofia is UTC+2 in December.
const dayOf = (at: string) => new Date(new Date(at).getTime() + 2 * 3_600_000).toISOString().slice(0, 10)

let n = 0
const row = (p: Partial<CloseSaleRow> & { amount: number }): CloseSaleRow => ({
  id: p.id ?? `r${++n}`,
  quantity: 1,
  sale_price: p.amount,
  payment_method: p.payment_method ?? 'cash',
  sale_date: p.sale_date ?? DAY,
  voided: p.voided ?? false,
  voided_at: p.voided_at ?? null,
})

const base = (over: Partial<CloseInputs> = {}): CloseInputs => ({
  day: DAY, rows: [], reversals: [], opening: 0, deposits: 0, withdrawals: 0, dayOf, ...over,
})

describe('closeFigures', () => {
  it('adds the cash sales to the opening and takes the money out', () => {
    const f = closeFigures(base({
      opening: 50, withdrawals: 100,
      rows: [row({ amount: 12.3 }), row({ amount: 0.1 }), row({ amount: 0.2 }), row({ amount: 7, payment_method: 'card' })],
    }))
    expect(f.cashSales).toBe(12.6)
    expect(f.card).toBe(7)
    expect(f.expected).toBe(-37.4)
  })

  it('counts the morning „Внеси“ of a store with a касов апарат', () => {
    const f = closeFigures(base({ deposits: 50, withdrawals: 20, rows: [row({ amount: 10 })] }))
    expect(f.expected).toBe(40)
  })

  it('a sale voided the same day without a касов бон cancels itself', () => {
    const f = closeFigures(base({ rows: [row({ amount: 10 }), row({ amount: 5, voided: true, voided_at: '2026-12-11T15:00:00Z' })] }))
    expect(f.cashSales).toBe(15)
    expect(f.refunds).toBe(5)
    expect(f.expected).toBe(10)
  })

  it('a sale of an earlier day voided today gives the money back today', () => {
    const f = closeFigures(base({ rows: [row({ amount: 8, sale_date: '2026-12-09', voided: true, voided_at: '2026-12-11T09:00:00Z' })] }))
    expect(f.cashSales).toBe(0)
    expect(f.refunds).toBe(8)
    expect(f.expected).toBe(-8)
  })

  it('a sale of today voided after midnight (Sofia) is not a refund of today', () => {
    // 22:30 UTC = 00:30 on the 12th in Sofia.
    const f = closeFigures(base({ rows: [row({ amount: 8, voided: true, voided_at: '2026-12-11T22:30:00Z' })] }))
    expect(f.cashSales).toBe(8)
    expect(f.refunds).toBe(0)
  })

  it('an old void without a time counts on the day of the sale', () => {
    const f = closeFigures(base({ rows: [row({ amount: 4, voided: true, voided_at: null })] }))
    expect(f.refunds).toBe(4)
    expect(f.expected).toBe(0)
  })

  it('a printed сторно paid back in cash comes out of the drawer, once', () => {
    const sold = row({ amount: 20, voided: true, voided_at: '2026-12-11T10:00:00Z' })
    const f = closeFigures(base({
      rows: [sold],
      reversals: [{ sale_id: sold.id, amount: 20, refund: 'cash', printed_at: '2026-12-11T10:00:00Z' }],
    }))
    expect(f.cashSales).toBe(20)
    expect(f.refunds).toBe(20)
    expect(f.expected).toBe(0)
  })

  it('a card sale stornoed on the device: the terminal charged it, the drawer paid it back', () => {
    const sold = row({ amount: 30, payment_method: 'card', voided: true, voided_at: '2026-12-11T11:00:00Z' })
    const f = closeFigures(base({
      deposits: 50,
      rows: [sold],
      reversals: [{ sale_id: sold.id, amount: 30, refund: 'cash', printed_at: '2026-12-11T11:00:00Z' }],
    }))
    expect(f.card).toBe(30)
    expect(f.refunds).toBe(30)
    expect(f.expected).toBe(20)
  })

  it('a card sale voided without a касов бон was a wrong button: not on the terminal', () => {
    const f = closeFigures(base({ rows: [row({ amount: 30, payment_method: 'card', voided: true, voided_at: '2026-12-11T11:00:00Z' })] }))
    expect(f.card).toBe(0)
    expect(f.refunds).toBe(0)
  })

  it('a partial сторно: the part is its own voided row, the receipt names the part', () => {
    const kept = row({ amount: 6 })
    const part = row({ amount: 4, voided: true, voided_at: '2026-12-11T12:00:00Z' })
    const f = closeFigures(base({
      rows: [kept, part],
      reversals: [{ sale_id: part.id, amount: 4, refund: 'cash', printed_at: '2026-12-11T12:00:00Z' }],
    }))
    expect(f.expected).toBe(6)
  })

  it('a сторно printed on another day is not counted today', () => {
    const f = closeFigures(base({
      reversals: [{ sale_id: 'x', amount: 9, refund: 'cash', printed_at: '2026-12-10T12:00:00Z' }],
    }))
    expect(f.refunds).toBe(0)
  })

  it('a сторно refunded to the card does not take cash out', () => {
    const f = closeFigures(base({
      reversals: [{ sale_id: 'x', amount: 9, refund: 'card', printed_at: '2026-12-11T12:00:00Z' }],
    }))
    expect(f.refunds).toBe(0)
  })

  it('reads a row once even when both lists have it', () => {
    const r = row({ amount: 3 })
    expect(closeFigures(base({ rows: [r, r] })).cashSales).toBe(3)
  })

  it('treats a sale with no payment written as cash (the oldest sales)', () => {
    const f = closeFigures(base({ rows: [row({ amount: 2, payment_method: null as unknown as string })] }))
    expect(f.cashSales).toBe(2)
  })
})

it('refundReceiptMethod reads what the device printed', () => {
  expect(refundReceiptMethod({ payments: [{ amount: 5, paymentType: 'cash' }] })).toBe('cash')
  expect(refundReceiptMethod({ payments: [{ amount: 5, paymentType: 'card' }] })).toBe('card')
  expect(refundReceiptMethod(null)).toBe('cash')
})

describe('difference', () => {
  it('is counted minus expected, to the cent', () => {
    expect(difference(100.1, 100.3)).toBe(-0.2)
    expect(difference(50, 50)).toBe(0)
  })

  it('says it in words', () => {
    expect(differenceText(0)).toBe('Точно')
    expect(differenceText(-5)).toBe('Липсват 5,00 €')
    expect(differenceText(0.5)).toBe('Има 0,50 € повече')
  })

  it('what goes to the office is what is not left for tomorrow', () => {
    expect(handedOver(250.4, 50)).toBe(200.4)
    expect(handedOver(30, 50)).toBe(0)
  })
})

describe('parseCash', () => {
  it('reads sums, 0 included', () => {
    expect(parseCash('0')).toBe(0)
    expect(parseCash('250,40')).toBe(250.4)
    expect(parseCash('1 250.4 €')).toBe(1250.4)
  })

  it('refuses the rest', () => {
    expect(parseCash('')).toBeNull()
    expect(parseCash('-1')).toBeNull()
    expect(parseCash('12,345')).toBeNull()
    expect(parseCash('a')).toBeNull()
  })
})

describe('countIsCurrent', () => {
  it('needs a count today', () => {
    expect(countIsCurrent(null, null)).toBe(false)
    expect(countIsCurrent(null, '2026-12-11T15:00:00Z')).toBe(false)
  })
  it('is current when nothing moved after the count', () => {
    expect(countIsCurrent('2026-12-11T17:00:00Z', null)).toBe(true)
    expect(countIsCurrent('2026-12-11T17:00:00Z', '2026-12-11T16:59:00Z')).toBe(true)
    expect(countIsCurrent('2026-12-11T17:00:00Z', '2026-12-11T17:00:00Z')).toBe(true)
  })
  it('is old once a sale or money move came after it', () => {
    expect(countIsCurrent('2026-12-11T17:00:00Z', '2026-12-11T17:05:00Z')).toBe(false)
    // offsets compare as moments, not as text
    expect(countIsCurrent('2026-12-11T19:00:00+02:00', '2026-12-11T17:30:00Z')).toBe(false)
  })
})

describe('latest', () => {
  it('picks the newest moment and skips nulls', () => {
    expect(latest(null, undefined)).toBeNull()
    expect(latest('2026-12-11T10:00:00Z', null, '2026-12-11T12:00:00Z', '2026-12-11T11:00:00Z')).toBe('2026-12-11T12:00:00Z')
    expect(latest('2026-12-11T13:00:00+02:00', '2026-12-11T11:30:00Z')).toBe('2026-12-11T11:30:00Z')
  })
})
