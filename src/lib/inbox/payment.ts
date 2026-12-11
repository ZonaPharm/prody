/**
 * Paid or to be paid. Prody does not see the bank: the document says how it is paid
 * (cash/card = paid, a due date = to be paid) and a person can mark it „Платена“.
 */
import type { ReadDoc } from './types'

export type PaymentState = {
  state: 'paid' | 'due' | 'overdue' | 'unknown'
  by: 'person' | 'document' | null
  due: string | null
  text: string
}

const DATE = /^(20\d{2})-(\d{2})-(\d{2})$/
const bgDate = (d: string) => { const m = DATE.exec(d); return m ? `${m[3]}.${m[2]}.${m[1]}` : d }

/** @param today YYYY-MM-DD in Sofia */
export function paymentState(payment: ReadDoc['payment'] | undefined | null, paidAt: string | null, today: string): PaymentState {
  const due = payment?.due_date && DATE.test(payment.due_date) ? payment.due_date : null
  const how = payment?.method ? ` (${payment.method})` : ''
  if (paidAt) return { state: 'paid', by: 'person', due, text: 'Платена (отбелязано в Prody)' }
  if (payment?.paid === true) return { state: 'paid', by: 'document', due, text: `Платена по документа${how}` }
  if (due && due < today) return { state: 'overdue', by: null, due, text: `Просрочена: падеж ${bgDate(due)}${how}` }
  if (due) return { state: 'due', by: null, due, text: `За плащане до ${bgDate(due)}${how}` }
  if (payment?.paid === false) return { state: 'due', by: null, due, text: `За плащане${how}` }
  return { state: 'unknown', by: null, due, text: 'Не е ясно дали е платена' }
}

/**
 * Payment is the CEO's only (Владимир 11.12: „трябва да го вижда CEO“): for anyone
 * else the result goes out without it.
 */
export function withoutPayment<T extends { doc?: { payment?: unknown } } | null | undefined>(result: T): T {
  if (!result?.doc) return result
  return { ...result, doc: { ...result.doc, payment: { method: null, due_date: null, paid: null } } } as T
}
