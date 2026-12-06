import { describe, expect, it } from 'vitest'
import { attemptFor, cartKey, savedMessage } from './sale-attempt'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('cartKey', () => {
  it('ignores the order of the lines', () => {
    expect(cartKey('s1', [{ product_id: A, quantity: 1 }, { product_id: B, quantity: 2 }]))
      .toBe(cartKey('s1', [{ product_id: B, quantity: 2 }, { product_id: A, quantity: 1 }]))
  })
  it('changes with a quantity, a product or the store', () => {
    const base = cartKey('s1', [{ product_id: A, quantity: 1 }])
    expect(cartKey('s1', [{ product_id: A, quantity: 2 }])).not.toBe(base)
    expect(cartKey('s1', [{ product_id: B, quantity: 1 }])).not.toBe(base)
    expect(cartKey('s2', [{ product_id: A, quantity: 1 }])).not.toBe(base)
  })
})

describe('attemptFor', () => {
  let n = 0
  const newId = () => `id-${++n}`

  it('a first tap gets a new id', () => {
    expect(attemptFor(null, 'k', newId).id).toMatch(/^id-/)
  })
  it('a second tap on the same cart sends the same id again', () => {
    const first = attemptFor(null, 'k', newId)
    expect(attemptFor(first, 'k', newId)).toBe(first)
  })
  it('a changed cart is a new sale with a new id', () => {
    const first = attemptFor(null, 'k', newId)
    const second = attemptFor(first, 'k2', newId)
    expect(second.id).not.toBe(first.id)
    expect(second.key).toBe('k2')
  })
})

describe('savedMessage', () => {
  it('a new sale', () => expect(savedMessage({ duplicate: false })).toBe('Продажбата е записана'))
  it('a repeat names how it was paid', () => {
    expect(savedMessage({ duplicate: true, payment_method: 'card' })).toBe('Продажбата вече беше записана (с карта)')
    expect(savedMessage({ duplicate: true, payment_method: 'cash' })).toBe('Продажбата вече беше записана (в брой)')
  })
})
