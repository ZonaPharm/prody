/**
 * The device's own copy of every document (КЛЕН, the electronic control tape):
 * receipts, сторно, X/Z reports, money in/out, служебни бонове, exactly as printed.
 *
 * Datecs DP-150, protocol v2.15:
 * - 113 (71h) 'q' with no data: the number of the last document, e.g. "0004514".
 * - 125 (7Dh) '}' "0,<number>,0": finds the document; answer "P,<number>,<date>,<type>,<Z>".
 *   Then "1" again and again: "P,<one printed line, 42 characters>" until "F".
 *   (Option 3 would PRINT a copy on paper: never sent from here.)
 *
 * Pure: the sending is passed in, so it is tested without a device.
 */

export type KlenDocType =
  | 'sale' | 'zreport' | 'deposit' | 'withdraw' | 'xreport' | 'service' | 'invoice' | 'reversal' | 'credit-note' | 'other'

const TYPE_BY_CODE: Record<string, KlenDocType> = {
  '1': 'sale', '2': 'zreport', '3': 'deposit', '4': 'withdraw', '5': 'xreport',
  '6': 'service', '7': 'invoice', '8': 'reversal', '9': 'credit-note',
}

export const KLEN_DOC_LABEL: Record<KlenDocType, string> = {
  sale: 'Фискален бон', zreport: 'Z отчет', deposit: 'Служебно въведени', withdraw: 'Служебно изведени',
  xreport: 'X отчет', service: 'Служебен бон', invoice: 'Фактура', reversal: 'Сторно бон',
  'credit-note': 'Кредитно известие', other: 'Документ',
}

export interface KlenDocument {
  doc_number: number
  doc_type: KlenDocType
  /** As the device gives it. */
  doc_datetime: string | null
  /** The device's date of the document, YYYY-MM-DD, when it could be read. */
  doc_date: string | null
  z_number: number | null
  lines: string[]
}

export type RawSend = (raw: string) => Promise<{ ok: boolean; rawResponse?: string; error?: string }>

/** A document is at most this long; a longer read is a device answering nonsense. */
export const MAX_DOC_LINES = 400

export const CMD_LAST_DOC = String.fromCharCode(0x71)
export const CMD_READ_DOC = String.fromCharCode(0x7d)

/** "0004514" or "P,0004514" → 4514. */
export function parseLastDocNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const m = /^(?:P,)?\s*(\d{1,9})\b/.exec(raw.trim())
  return m ? Number(m[1]) : null
}

/**
 * The device's date: "05-12-26 18:20:11", "05.12.2026 18:20", "051226182011", "2026-12-05T18:20:11".
 * Returns YYYY-MM-DD or null.
 */
export function klenDate(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{2}|\d{4})\b/.exec(v)
  if (!m) m = /^(\d{2})(\d{2})(\d{2})(?:\d{4,6})?$/.exec(v)
  if (!m) return null
  const d = Number(m[1]); const mo = Number(m[2]); const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** "P,0004508,05-12-26 18:20:11,1,320" → the document's head; "F" → null. */
export function parseDocHead(raw: string | undefined): Omit<KlenDocument, 'lines'> | null {
  if (!raw || !raw.startsWith('P')) return null
  const parts = raw.split(',')
  const number = Number(parts[1])
  if (!Number.isFinite(number) || number <= 0) return null
  const datetime = (parts[2] ?? '').trim() || null
  const z = Number(parts[4])
  return {
    doc_number: number,
    doc_type: TYPE_BY_CODE[(parts[3] ?? '').trim()] ?? 'other',
    doc_datetime: datetime,
    doc_date: klenDate(datetime),
    z_number: Number.isFinite(z) && (parts[4] ?? '').trim() !== '' ? z : null,
  }
}

/** "P,<text>" → the text (the text may hold commas); "F" or anything else → null. */
export function parseDocLine(raw: string | undefined): string | null {
  if (raw == null) return null
  if (raw === 'P') return ''
  if (!raw.startsWith('P,')) return null
  return raw.slice(2).replace(/\s+$/, '')
}

export class KlenInterrupted extends Error {
  constructor() { super('Четенето спря: апаратът печата') }
}

/**
 * Reads one document. null when the device has no document with that number.
 * `interrupted()` is asked after every line: when the device printed something in
 * between, the device's place in the document is lost and the read is thrown away.
 */
export async function readKlenDocument(send: RawSend, docNumber: number, interrupted: () => boolean = () => false): Promise<KlenDocument | null> {
  const head = await send(`${CMD_READ_DOC}0,${docNumber},0`)
  if (!head.ok) throw new Error(head.error || 'Апаратът не отговори')
  if (interrupted()) throw new KlenInterrupted()
  const parsed = parseDocHead(head.rawResponse)
  if (!parsed || parsed.doc_number !== docNumber) return null
  const lines: string[] = []
  for (let i = 0; i < MAX_DOC_LINES; i++) {
    const r = await send(`${CMD_READ_DOC}1`)
    if (interrupted()) throw new KlenInterrupted()
    if (!r.ok) throw new Error(r.error || 'Апаратът не отговори')
    const line = parseDocLine(r.rawResponse)
    if (line === null) break
    lines.push(line)
  }
  // Blank lines at the end are paper feed.
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  return { ...parsed, lines }
}

export async function readLastDocNumber(send: RawSend): Promise<number | null> {
  const r = await send(CMD_LAST_DOC)
  if (!r.ok) return null
  return parseLastDocNumber(r.rawResponse)
}

/** Numbers still to read: from `from` to `last`, at most `limit` of them, oldest first. */
export function docsToRead(from: number | null, last: number | null, limit: number): number[] {
  if (last == null || last <= 0) return []
  const start = from == null ? last : Math.max(1, from)
  const out: number[] = []
  for (let n = start; n <= last && out.length < limit; n++) out.push(n)
  return out
}

/** Card payment details kept on the receipt (the slip lines printed under it). */
export function slipDetails(comments: string[]): { rrn: string | null; ac: string | null; card: string | null } {
  let rrn: string | null = null; let ac: string | null = null; let card: string | null = null
  for (const c of comments) {
    const r = /RRN#\s*(\S+)/.exec(c); if (r) rrn = r[1]
    const a = /\bAC\s+(\S+)/.exec(c); if (a) ac = a[1]
    const k = /^Карта:\s*(.+)$/.exec(c.trim()); if (k) card = k[1].trim()
  }
  return { rrn, ac, card }
}

const RECEIPT_WIDTH = 42
const TAX_LETTER: Record<number, string> = { 1: 'А', 2: 'Б', 3: 'В', 4: 'Г' }
const PAYMENT_TEXT: Record<string, string> = { cash: 'В БРОЙ', card: 'КАРТА', reserved1: 'КАРТА' }

function rightPair(a: string, b: string, width = RECEIPT_WIDTH): string {
  const gap = width - a.length - b.length
  return gap >= 1 ? a + ' '.repeat(gap) + b : `${a} ${b}`
}

/**
 * When the device's text is not read yet: the receipt as Prody sent it to the device
 * (items, payment, card slip, УНП). Not the device's layout, and said so on screen.
 */
export function receiptFromRequest(request: Record<string, any>, info: { kind: 'sale' | 'reversal'; receiptNumber?: string | null; printedAt?: string | null }): string[] {
  const money = (x: unknown) => Number(x ?? 0).toFixed(2)
  const lines: string[] = []
  lines.push(info.kind === 'reversal' ? 'СТОРНО' : 'ФИСКАЛЕН БОН')
  if (info.receiptNumber) lines.push(`№ ${info.receiptNumber}`)
  lines.push('')
  let total = 0
  const comments: string[] = []
  for (const item of (request?.items ?? []) as any[]) {
    if (item?.type === 'comment' || item?.type === 'footer-comment') { comments.push(String(item.text ?? '')); continue }
    const qty = Number(item?.quantity ?? 1)
    const price = Number(item?.unitPrice ?? 0)
    const sum = Math.round(qty * price * 100) / 100
    total += Math.round(sum * 100)
    lines.push(String(item?.text ?? ''))
    lines.push(rightPair(`  ${qty} x ${money(price)}`, `${money(sum)} ${TAX_LETTER[Number(item?.taxGroup)] ?? ''}`.trimEnd()))
  }
  lines.push('-'.repeat(RECEIPT_WIDTH))
  lines.push(rightPair('ОБЩА СУМА', `${(total / 100).toFixed(2)} EUR`))
  for (const p of (request?.payments ?? []) as any[]) {
    lines.push(rightPair(PAYMENT_TEXT[String(p?.paymentType)] ?? String(p?.paymentType ?? ''), money(p?.amount)))
  }
  if (comments.length) {
    lines.push('')
    for (const c of comments) lines.push(`#${c}#`)
  }
  lines.push('')
  if (request?.uniqueSaleNumber) lines.push(`УНП: ${request.uniqueSaleNumber}`)
  if (info.printedAt) {
    const d = new Date(info.printedAt)
    if (!Number.isNaN(d.getTime())) {
      lines.push(new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', dateStyle: 'short', timeStyle: 'medium' }).format(d))
    }
  }
  return lines
}

/** A piece of a КЛЕН line: plain text, or text the device printed in double width. */
export interface KlenSegment { text: string; wide: boolean }

/**
 * The DP-150 marks every double-width character in its КЛЕН copy with a '^' before
 * it („^О^Б^Щ^А^ ^С^У^М^А“ for ОБЩА СУМА, „^Ф^И^С^К^А^Л^Е^Н^ ^Б^О^Н“). Each such
 * pair takes two columns on the paper, as in the copy, so the columns stay in line.
 * A '^' at the very end of a line is printed as it is.
 */
export function klenSegments(line: string): KlenSegment[] {
  const out: KlenSegment[] = []
  const push = (text: string, wide: boolean) => {
    const last = out[out.length - 1]
    if (last && last.wide === wide) last.text += text
    else out.push({ text, wide })
  }
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '^' && i + 1 < line.length) { push(line[i + 1], true); i++ }
    else push(line[i], false)
  }
  return out
}

/** The line as plain text, without the double-width marks (for search and copying). */
export function klenPlainText(line: string): string {
  return klenSegments(line).map(s => s.text).join('')
}
