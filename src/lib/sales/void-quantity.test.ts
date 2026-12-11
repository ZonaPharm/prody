import { describe, expect, it } from 'vitest'
import { voidQuantity } from './void-quantity'

describe('voidQuantity', () => {
  it('takes the whole row when no number is sent (old pages)', () => {
    expect(voidQuantity(3, undefined)).toEqual({ ok: true, part: false, quantity: 3 })
    expect(voidQuantity(1, null)).toEqual({ ok: true, part: false, quantity: 1 })
  })

  it('all units is the whole row, fewer is a part', () => {
    expect(voidQuantity(3, 3)).toEqual({ ok: true, part: false, quantity: 3 })
    expect(voidQuantity(3, 1)).toEqual({ ok: true, part: true, quantity: 1 })
  })

  it('refuses 0, fractions, text and more than sold', () => {
    expect(voidQuantity(3, 0).ok).toBe(false)
    expect(voidQuantity(3, 1.5).ok).toBe(false)
    expect(voidQuantity(3, '2').ok).toBe(false)
    expect(voidQuantity(3, 4)).toEqual({ ok: false, error: 'На реда има само 3 бр.' })
  })
})
