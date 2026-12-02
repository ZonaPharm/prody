import { describe, expect, it } from 'vitest'
import { addOrderLine, type OrderLine } from './lines'

const p = (id: string) => ({ id, name: id })

describe('addOrderLine', () => {
  it('adds a product at the end with an empty quantity to fill in', () => {
    const { lines, added } = addOrderLine([], p('a'), { hint: 6 })
    expect(added).toBe(true)
    expect(lines).toEqual([{ product: p('a'), quantity: '', note: '', noteOpen: false, hint: 6, plan: {}, planOpen: false }])
  })

  it('a new product from „Нов продукт“ comes with the quantity typed in its form', () => {
    const { lines } = addOrderLine([], p('new'), { quantity: 12 })
    expect(lines[0].quantity).toBe('12')
    expect(lines[0].hint).toBeNull()
  })

  it('no number, zero or a broken number leaves the quantity to fill in', () => {
    for (const quantity of [null, undefined, 0, -3, 2.5, NaN]) {
      expect(addOrderLine([], p('x'), { quantity }).lines[0].quantity).toBe('')
    }
  })

  it('a product already in the order is not added twice', () => {
    const start: OrderLine<{ id: string; name: string }>[] = [
      { product: p('a'), quantity: '4', note: '', noteOpen: false, hint: null, plan: {}, planOpen: false },
    ]
    const { lines, added } = addOrderLine(start, p('a'), { quantity: 9 })
    expect(added).toBe(false)
    expect(lines).toBe(start)
    expect(lines[0].quantity).toBe('4')
  })
})
