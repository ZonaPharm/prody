import { describe, it, expect } from 'vitest'
import { documentTurnover, type TurnoverDoc } from './turnover'

const doc = (over: { kind?: string; dir?: string; gross?: number; date?: string; buyer?: string; supplier?: string; paid?: boolean | null; due?: string | null; paidAt?: string | null; dup?: boolean }): TurnoverDoc => ({
  id: Math.random().toString(36).slice(2), message_id: 'm', doc_date: over.date ?? '2026-12-05', created_at: '2026-12-06T10:00:00Z', paid_at: over.paidAt ?? null,
  result: {
    doc: {
      kind: (over.kind ?? 'invoice') as any, number: '1', date: over.date ?? '2026-12-05', currency: 'EUR', order_ref: null, notes: null, lines: [],
      supplier: { name: over.supplier ?? 'Фармнет', eik: null, vat_number: null }, buyer: { name: over.buyer ?? 'Зона Фарма', eik: null, vat_number: null },
      totals: { net: (over.gross ?? 120) / 1.2, vat: (over.gross ?? 120) - (over.gross ?? 120) / 1.2, gross: over.gross ?? 120 },
      payment: { method: null, due_date: over.due ?? null, paid: over.paid ?? null },
    },
    match: { supplier: null, order: null, lines: [], missing_from_doc: [], duplicate_of: over.dup ? { kind: 'inbox', id: 'x', label: '' } : null },
    checks: [],
    direction: { value: (over.dir ?? 'in') as any, by: 'eik', other: null },
  },
})

describe('documentTurnover', () => {
  it('sums bought and sold by month; a credit note counts against', () => {
    const t = documentTurnover([doc({ gross: 120 }), doc({ gross: 60, kind: 'credit_note' }), doc({ gross: 240, dir: 'out', buyer: 'Клиент ООД' }), doc({ gross: 50, date: '2026-11-20' })], '2026-12-11')
    expect(t.months[0]).toMatchObject({ month: '2026-12', bought: { gross: 60, count: 2 }, sold: { gross: 240, count: 1 } })
    expect(t.months[1].month).toBe('2026-11')
    expect(t.companies.find(c => c.side === 'sold')?.name).toBe('Клиент ООД')
  })
  it('leaves out internal, unknown direction, proformas and duplicates', () => {
    const t = documentTurnover([doc({ dir: 'internal' }), doc({ dir: 'unknown' }), doc({ kind: 'proforma' }), doc({ dup: true })], '2026-12-11')
    expect(t.months).toEqual([])
    expect(t.unknown).toBe(1)
  })
  it('lists unpaid invoices, overdue first', () => {
    const t = documentTurnover([
      doc({ due: '2026-12-30' }), doc({ due: '2026-12-01', supplier: 'Панацея' }), doc({ paid: true }), doc({ paidAt: '2026-12-10T00:00:00Z' }),
    ], '2026-12-11')
    expect(t.unpaid.map(u => [u.name, u.overdue])).toEqual([['Панацея', true], ['Фармнет', false]])
    expect(t.companies.find(c => c.name === 'Фармнет')?.unpaid).toBe(120)
  })
})
