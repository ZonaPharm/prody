/**
 * „Оборот по документи“ (CEO only, Владимир 11.12): what the read invoices say,
 * by month and by company: bought (received invoices) and sold (our invoices to
 * other companies), and what is still to be paid. Pure, from inbox_documents rows.
 */
import { paymentState } from './payment'
import type { StoredResult } from './types'

export type TurnoverDoc = {
  id: string
  message_id: string
  doc_date: string | null
  created_at: string
  paid_at: string | null
  result: StoredResult | null
}

export type Side = 'bought' | 'sold'
export type Money = { net: number; vat: number; gross: number; count: number }
export type TurnoverMonth = { month: string; bought: Money; sold: Money }
export type TurnoverCompany = { side: Side; name: string; eik: string | null; gross: number; count: number; unpaid: number }
export type UnpaidDoc = { id: string; message_id: string; side: Side; name: string; number: string | null; date: string | null; gross: number; text: string; overdue: boolean }

const zero = (): Money => ({ net: 0, vat: 0, gross: 0, count: 0 })
const r2 = (n: number) => Math.round(n * 100) / 100
const DATE = /^20\d{2}-\d{2}-\d{2}$/

/** Only invoices and credit notes carry turnover; a credit note counts against it. */
function sign(kind: string): number {
  return kind === 'invoice' ? 1 : kind === 'credit_note' ? -1 : 0
}

export function documentTurnover(docs: TurnoverDoc[], today: string): {
  months: TurnoverMonth[]
  companies: TurnoverCompany[]
  unpaid: UnpaidDoc[]
  /** Invoices whose direction is not known (our companies not set): not counted. */
  unknown: number
} {
  const months = new Map<string, TurnoverMonth>()
  const companies = new Map<string, TurnoverCompany>()
  const unpaid: UnpaidDoc[] = []
  let unknown = 0
  for (const d of docs) {
    const r = d.result
    if (!r?.doc) continue
    const k = sign(r.doc.kind)
    if (!k) continue
    const dir = r.direction?.value ?? 'in'
    if (dir === 'internal') continue
    // The same invoice in a second mail is counted once.
    if (r.match?.duplicate_of?.kind === 'inbox') continue
    if (dir === 'unknown') { unknown++; continue }
    const side: Side = dir === 'out' ? 'sold' : 'bought'
    const date = d.doc_date && DATE.test(d.doc_date) ? d.doc_date : r.doc.date && DATE.test(r.doc.date) ? r.doc.date : d.created_at.slice(0, 10)
    const month = date.slice(0, 7)
    const t = r.doc.totals
    const gross = t.gross ?? (t.net != null && t.vat != null ? t.net + t.vat : null)
    if (gross == null) continue
    const m = months.get(month) ?? { month, bought: zero(), sold: zero() }
    const box = m[side]
    box.gross = r2(box.gross + k * gross)
    box.net = r2(box.net + k * (t.net ?? gross - (t.vat ?? 0)))
    box.vat = r2(box.vat + k * (t.vat ?? 0))
    box.count++
    months.set(month, m)

    const party = side === 'sold' ? r.doc.buyer : r.doc.supplier
    const name = party?.name ?? (side === 'bought' ? r.match?.supplier?.name : null) ?? '—'
    const key = `${side}:${party?.eik ?? name.toLowerCase()}`
    const c = companies.get(key) ?? { side, name, eik: party?.eik ?? null, gross: 0, count: 0, unpaid: 0 }
    c.gross = r2(c.gross + k * gross)
    c.count++
    const pay = paymentState(r.doc.payment, d.paid_at, today)
    if (k > 0 && pay.state !== 'paid') {
      c.unpaid = r2(c.unpaid + gross)
      unpaid.push({ id: d.id, message_id: d.message_id, side, name, number: r.doc.number, date, gross, text: pay.text, overdue: pay.state === 'overdue' })
    }
    companies.set(key, c)
  }
  return {
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    companies: [...companies.values()].sort((a, b) => Math.abs(b.gross) - Math.abs(a.gross)),
    unpaid: unpaid.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.date ?? '').localeCompare(b.date ?? '')),
    unknown,
  }
}
