import { describe, expect, it } from 'vitest'
import { sumByPayment, salesWord, euro, type PayRow } from './today-totals'

let n = 0
const row = (over: Partial<PayRow>): PayRow => ({
  id: `s${++n}`, quantity: 1, sale_price: 1, payment_method: 'cash', sale_group_id: null, voided: false, ...over,
})

describe('till „Днес“: cash and card of the seller', () => {
  it('splits cash and card', () => {
    const s = sumByPayment([
      row({ quantity: 2, sale_price: 3.5, payment_method: 'cash' }),
      row({ quantity: 1, sale_price: '10.20', payment_method: 'card' }),
    ])
    expect(s.cash).toBe(7)
    expect(s.card).toBe(10.2)
    expect(s.total).toBe(17.2)
  })

  it('leaves out сторно, also the voided part of a partial сторно', () => {
    // Partial сторно: the original line keeps 1 of 3, the 2 returned become their own voided line.
    const s = sumByPayment([
      row({ id: 'orig', quantity: 1, sale_price: 4, payment_method: 'card', sale_group_id: 'g1' }),
      row({ id: 'split', quantity: 2, sale_price: 4, payment_method: 'card', sale_group_id: 'g1', voided: true }),
      row({ quantity: 1, sale_price: 9, payment_method: 'cash', voided: true }),
    ])
    expect(s.card).toBe(4)
    expect(s.cash).toBe(0)
    expect(s.sales).toBe(1)
  })

  it('counts one sale per receipt, not per line', () => {
    const s = sumByPayment([
      row({ sale_group_id: 'g1' }), row({ sale_group_id: 'g1' }), row({ sale_group_id: 'g2', payment_method: 'card' }), row({}),
    ])
    expect(s.sales).toBe(3)
  })

  it('adds up in cents without float drift', () => {
    const s = sumByPayment([row({ sale_price: 0.1 }), row({ sale_price: 0.2 })])
    expect(s.cash).toBe(0.3)
    expect(euro(s.cash)).toBe('0.30 €')
  })

  it('treats a missing method as cash and keeps a legacy transfer apart', () => {
    const s = sumByPayment([row({ payment_method: null, sale_price: 2 }), row({ payment_method: 'transfer', sale_price: 5 })])
    expect(s.cash).toBe(2)
    expect(s.other).toBe(5)
    expect(s.total).toBe(7)
  })

  it('is zero with no sales', () => {
    expect(sumByPayment([])).toEqual({ cash: 0, card: 0, other: 0, total: 0, sales: 0 })
  })

  it('says продажба / продажби', () => {
    expect(salesWord(1)).toBe('1 продажба')
    expect(salesWord(4)).toBe('4 продажби')
  })
})
