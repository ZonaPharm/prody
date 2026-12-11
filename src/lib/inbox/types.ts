/**
 * What a document from the inbox says once it is read (from XML or by the AI),
 * and what Prody found for it in its own data. Stored in inbox_documents.result.
 */
import { z } from 'zod'
import type { DirectionInfo } from './direction'

export const DOC_KINDS = ['invoice', 'delivery_note', 'handover', 'credit_note', 'proforma', 'order', 'other'] as const
export type DocKind = (typeof DOC_KINDS)[number]

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  invoice: 'Фактура',
  delivery_note: 'Стокова разписка',
  handover: 'Приемо-предавателен протокол',
  credit_note: 'Кредитно известие',
  proforma: 'Проформа фактура',
  order: 'Поръчка / възлагателно писмо',
  other: 'Друг документ',
}

/** Kinds that bring goods: only these, received by us, become a delivery. */
export const DELIVERY_KINDS: readonly DocKind[] = ['invoice', 'delivery_note', 'handover']

const num = z.preprocess(v => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  // "1 234,56" or "1234.56": the AI is asked for numbers, but a string is forgiven.
  const s = String(v).replace(/\s/g, '').replace(/[^\d,.\-]/g, '')
  const t = s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s.replace(/,/g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}, z.number().nullable())

const text = (max: number) => z.preprocess(
  v => (v === null || v === undefined ? null : String(v).trim().slice(0, max) || null),
  z.string().nullable(),
)

export const docLineSchema = z.object({
  code: text(60).optional().default(null),
  barcode: text(48).optional().default(null),
  name: z.preprocess(v => String(v ?? '').trim().slice(0, 300), z.string()),
  quantity: num.optional().default(null),
  unit: text(20).optional().default(null),
  /** Per unit, without VAT. */
  unit_price: num.optional().default(null),
  /** Per unit, with VAT, when the document shows it. */
  unit_price_vat: num.optional().default(null),
  vat_rate: num.optional().default(null),
  /** The line's value without VAT. */
  line_total: num.optional().default(null),
  lot: text(60).optional().default(null),
  expiry: text(20).optional().default(null),
})
export type DocLine = z.infer<typeof docLineSchema>

/** The AI sometimes writes null for a whole part ("buyer": null); that means "not there". */
const orMissing = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(v => (v === null ? undefined : v), schema)

const party = orMissing(z.object({
  name: text(200).optional().default(null),
  eik: text(20).optional().default(null),
  vat_number: text(20).optional().default(null),
}).default({ name: null, eik: null, vat_number: null }))

export const readDocSchema = z.object({
  kind: z.preprocess(v => (DOC_KINDS as readonly string[]).includes(String(v)) ? v : 'other', z.enum(DOC_KINDS)),
  number: text(60).optional().default(null),
  date: text(20).optional().default(null),
  supplier: party,
  buyer: party,
  currency: text(10).optional().default(null),
  order_ref: text(60).optional().default(null),
  totals: orMissing(z.object({
    net: num.optional().default(null),
    vat: num.optional().default(null),
    gross: num.optional().default(null),
  }).default({ net: null, vat: null, gross: null })),
  // Empty entries are dropped; past 500 lines the rest is cut, not refused.
  lines: orMissing(z.preprocess(
    v => (Array.isArray(v) ? v.filter(l => l && typeof l === 'object').slice(0, 500) : v),
    z.array(docLineSchema).default([]),
  )),
  /** How and when it is paid, as the document says (Prody does not see the bank). */
  payment: orMissing(z.object({
    method: text(60).optional().default(null),
    due_date: text(20).optional().default(null),
    /** The document itself says it is paid (cash, card, „платено“). */
    paid: z.preprocess(v => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : null), z.boolean().nullable()).optional().default(null),
  }).default({ method: null, due_date: null, paid: null })),
  notes: text(1000).optional().default(null),
})
export type ReadDoc = z.infer<typeof readDocSchema>

/** One line as Prody matched it. */
export type MatchedLine = {
  /** Index in ReadDoc.lines. */
  index: number
  product_id: string | null
  product_name: string | null
  /** How the product was found: a link learnt before, the barcode, the order, or only a guess by name. */
  match: 'link' | 'barcode' | 'order' | 'name' | 'none'
  candidates: { id: string; name: string }[]
  last_cost: number | null
  /** Per unit with VAT, as the delivery stores it. */
  unit_cost: number | null
  ordered_qty: number | null
}

/**
 * Sure enough (Владимир: „99% сигурност“) to go in without a person's look: a line
 * a person matched before for this supplier (by code or name) or an exact barcode.
 * A similar name, also among the order's products, is only a guess.
 */
export function isSureMatch(m: MatchedLine['match']): boolean {
  return m === 'link' || m === 'barcode'
}

export type MatchResult = {
  supplier: { id: string; name: string; eik: string | null; by: 'eik' | 'sender' | 'name' } | null
  order: { id: string; number: number; status: string; delivery_id: string | null; overlap: number } | null
  lines: MatchedLine[]
  /** Ordered in the ПР but not on the document. */
  missing_from_doc: { product_id: string; name: string; quantity: number }[]
  duplicate_of: { kind: 'inbox' | 'delivery'; id: string; label: string } | null
}

export type Check = { key: string; level: 'ok' | 'warn' | 'bad'; text: string }

export type StoredResult = {
  doc: ReadDoc
  match: MatchResult
  checks: Check[]
  /** Which way the goods go; missing on documents read before 11.12 (taken as a delivery). */
  direction?: DirectionInfo
  /** The kind was set by a person (kept when the document is read again). */
  kind_by?: 'person'
  /** The text the document was read from (PDF text, XML, Word, Excel), for the side-by-side view. */
  source?: { text: string }
}

/** A document number for comparing: no spaces, no leading zeros. */
export function docKey(line: Pick<DocLine, 'code' | 'barcode' | 'name'>): string[] {
  const keys: string[] = []
  if (line.barcode) keys.push('bar:' + line.barcode.replace(/\s/g, ''))
  if (line.code) keys.push('code:' + line.code.replace(/\s/g, '').toLowerCase())
  const n = line.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (n) keys.push('name:' + n)
  return keys
}

export function normalizeDocNumber(n: string | null | undefined): string {
  return String(n ?? '').replace(/[\s№#-]/g, '').replace(/^0+/, '').toLowerCase()
}

/** Bulgarian ЕИК from "BG123456789" or "ЕИК 123456789". */
export function cleanEik(v: string | null | undefined): string | null {
  const d = String(v ?? '').replace(/^\s*(BG|БГ)/i, '').replace(/\D/g, '')
  return /^\d{9}(\d{4})?$/.test(d) ? d : null
}

const LEGAL = new Set(['еоод', 'оод', 'ад', 'еад', 'ет', 'сд', 'кд', 'ltd', 'eood', 'ood', 'ead', 'ad', 'gmbh', 'llc'])

/** A company name for comparing: lower case, no legal form, no quotes. */
export function normName(v: string | null | undefined): string {
  // \b does not see Cyrillic letters: split into words instead.
  return String(v ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !LEGAL.has(w)).join(' ')
}
