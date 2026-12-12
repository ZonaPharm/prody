import { describe, it, expect } from 'vitest'
import { paymentState } from './payment'

describe('paymentState', () => {
  const today = '2026-12-11'
  it('a person’s mark wins', () => {
    expect(paymentState({ method: 'банков превод', due_date: '2026-12-01', paid: false }, '2026-12-10T10:00:00Z', today)).toMatchObject({ state: 'paid', by: 'person' })
  })
  it('cash on the document is paid', () => {
    expect(paymentState({ method: 'в брой', due_date: null, paid: true }, null, today)).toMatchObject({ state: 'paid', by: 'document', text: 'Платена по документа (в брой)' })
  })
  it('due date in the past is overdue, in the future is due', () => {
    expect(paymentState({ method: null, due_date: '2026-12-01', paid: false }, null, today).state).toBe('overdue')
    expect(paymentState({ method: null, due_date: '2026-12-20', paid: null }, null, today).text).toBe('За плащане до 20.12.2026')
  })
  it('nothing known', () => {
    expect(paymentState(null, null, today).state).toBe('unknown')
  })
})
