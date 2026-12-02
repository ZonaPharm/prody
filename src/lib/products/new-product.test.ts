import { describe, expect, it } from 'vitest'
import { initialOrderDate, newProductTexts } from './new-product'

describe('initialOrderDate', () => {
  it('a new product starts with today', () => {
    expect(initialOrderDate(undefined, true, '2026-11-18')).toBe('2026-11-18')
    expect(initialOrderDate(null, true, '2026-11-18')).toBe('2026-11-18')
  })

  it('an edited product keeps its own date, without the time', () => {
    expect(initialOrderDate('2026-03-05', false, '2026-11-18')).toBe('2026-03-05')
    expect(initialOrderDate('2026-03-05T00:00:00+00:00', false, '2026-11-18')).toBe('2026-03-05')
  })

  it('an edited product without a date stays without one', () => {
    expect(initialOrderDate(null, false, '2026-11-18')).toBe('')
    expect(initialOrderDate('', false, '2026-11-18')).toBe('')
  })
})

describe('newProductTexts', () => {
  it('a delivery keeps the words it had', () => {
    const t = newProductTexts('delivery')
    expect(t.quantityLabel).toBe('Наличност (бр.)')
    expect(t.save).toBe('Създай и добави в доставката')
    expect(t.intro).toContain('Наличността идва с доставката')
  })

  it('an order speaks of the order, never of the delivery', () => {
    const t = newProductTexts('order')
    expect(t.quantityLabel).toBe('Поръчвам (бр.)')
    expect(t.save).toBe('Създай и добави в поръчката')
    expect(t.quantityHint).toContain('поръчката')
    expect(Object.values(t).join(' ')).not.toMatch(/в доставката/)
  })
})
