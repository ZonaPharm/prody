import { describe, expect, it } from 'vitest'
import { refundPayment } from './fiscal-reversal-dialog'

describe('refundPayment (how the сторно pays the money back)', () => {
  it('gives a card paid on the PC terminal back in cash', () => {
    expect(refundPayment({ payment: 'card', device: { card_terminal: false, model: 'DP-150' } })).toBe('cash')
    expect(refundPayment({ payment: 'card', device: { card_terminal: true, model: 'DP-150' } })).toBe('cash')
  })
  it('keeps cash as cash, and a card on an X register as card', () => {
    expect(refundPayment({ payment: 'cash', device: { card_terminal: false, model: 'DP-150' } })).toBe('cash')
    expect(refundPayment({ payment: 'card', device: { card_terminal: true, model: 'FP-700X' } })).toBe('card')
  })
})
