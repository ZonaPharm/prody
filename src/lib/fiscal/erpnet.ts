/**
 * Касови бонове през ErpNet.FP (https://github.com/erpnet/ErpNet.FP, PROTOCOL.md).
 *
 * ErpNet.FP is a small free program on the store's computer that talks to the
 * fiscal device (Datecs, Tremol, Daisy, Eltrade, Incotex) and takes JSON over HTTP at
 * http://localhost:8001. This file only builds what is sent and reads what comes
 * back; the sending is in ./bridge.ts. Pure, so it is tested without a device.
 */

export type VatGroup = 'А' | 'Б' | 'В' | 'Г'
export const VAT_GROUPS: VatGroup[] = ['А', 'Б', 'В', 'Г']
export const VAT_GROUP_LABEL: Record<VatGroup, string> = {
  'А': 'А — 0 %',
  'Б': 'Б — 20 %',
  'В': 'В — 20 % (горива)',
  'Г': 'Г — 9 %',
}

/** ErpNet.FP's taxGroup is the device's group as a number: 1 = А, 2 = Б, … */
export const TAX_GROUP: Record<VatGroup, number> = { 'А': 1, 'Б': 2, 'В': 3, 'Г': 4 }

export type PaymentMethod = 'cash' | 'card'
export type ReversalReason = 'operator-error' | 'refund' | 'tax-base-reduction'

export const REVERSAL_REASON_LABEL: Record<ReversalReason, string> = {
  'operator-error': 'Грешка на продавача',
  refund: 'Връщане на стока',
  'tax-base-reduction': 'Намаление на цената',
}

export interface ReceiptLine {
  name: string
  quantity: number
  /** Price of one piece as charged, in euro. */
  unitPrice: number
  vatGroup: VatGroup
}

export interface ErpNetItem {
  text: string
  quantity: number
  unitPrice: number
  taxGroup: number
}

export interface ErpNetReceipt {
  uniqueSaleNumber: string
  items: ErpNetItem[]
  payments: { amount: number; paymentType: PaymentMethod }[]
  operator?: string
  operatorPassword?: string
}

export interface ErpNetReversal extends ErpNetReceipt {
  receiptNumber: string
  receiptDateTime: string
  fiscalMemorySerialNumber: string
  reason: ReversalReason
}

/** The device prints item names on one line; longer names are cut by some devices and refused by others. */
export const ITEM_TEXT_MAX = 32

/** One line of text for the device: no line breaks or tabs, single spaces, at most ITEM_TEXT_MAX characters. */
export function itemText(name: string): string {
  const flat = (name || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  const text = flat.length > ITEM_TEXT_MAX ? flat.slice(0, ITEM_TEXT_MAX).trimEnd() : flat
  return text || 'Артикул'
}

/** Euro to whole cents, so sums do not drift (0.1 + 0.2). */
export function toCents(euro: number): number {
  return Math.round(euro * 100)
}

/** Sum of a receipt in euro, rounded to the cent like the device does per line. */
export function receiptTotal(lines: ReceiptLine[]): number {
  const cents = lines.reduce((sum, l) => sum + toCents(l.unitPrice) * l.quantity, 0)
  return cents / 100
}

function checkLines(lines: ReceiptLine[]) {
  if (lines.length === 0) throw new Error('Бонът няма редове')
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw new Error(`Невалидно количество за „${l.name}“`)
    if (!(l.unitPrice >= 0) || !Number.isFinite(l.unitPrice)) throw new Error(`Невалидна цена за „${l.name}“`)
    if (!(l.vatGroup in TAX_GROUP)) throw new Error(`Невалидна ДДС група за „${l.name}“`)
  }
}

function items(lines: ReceiptLine[]): ErpNetItem[] {
  return lines.map(l => ({
    text: itemText(l.name),
    quantity: l.quantity,
    unitPrice: toCents(l.unitPrice) / 100,
    taxGroup: TAX_GROUP[l.vatGroup],
  }))
}

function operatorFields(operator?: string | null, operatorPassword?: string | null) {
  const out: { operator?: string; operatorPassword?: string } = {}
  if (operator) out.operator = operator
  if (operatorPassword) out.operatorPassword = operatorPassword
  return out
}

export function buildReceiptRequest(args: {
  unp: string
  lines: ReceiptLine[]
  payment: PaymentMethod
  operator?: string | null
  operatorPassword?: string | null
}): ErpNetReceipt {
  checkLines(args.lines)
  return {
    uniqueSaleNumber: args.unp,
    items: items(args.lines),
    // The whole sum in one payment type: the till takes cash or card, not both.
    payments: [{ amount: receiptTotal(args.lines), paymentType: args.payment }],
    ...operatorFields(args.operator, args.operatorPassword),
  }
}

/** Сторно: the original's УНП, number, time and fiscal memory, amounts positive. */
export function buildReversalRequest(args: {
  original: { unp: string; receiptNumber: string; receiptDateTime: string; fiscalMemorySerial: string }
  lines: ReceiptLine[]
  payment: PaymentMethod
  reason: ReversalReason
  operator?: string | null
  operatorPassword?: string | null
}): ErpNetReversal {
  const { original } = args
  if (!original.receiptNumber || !original.receiptDateTime || !original.fiscalMemorySerial) {
    throw new Error('Липсват данните на оригиналния бон (номер, час, фискална памет)')
  }
  return {
    ...buildReceiptRequest({ unp: original.unp, lines: args.lines, payment: args.payment, operator: args.operator, operatorPassword: args.operatorPassword }),
    receiptNumber: original.receiptNumber,
    receiptDateTime: original.receiptDateTime,
    fiscalMemorySerialNumber: original.fiscalMemorySerial,
    reason: args.reason,
  }
}

export interface ErpNetMessage { type?: string; code?: string; text?: string }

export interface DeviceResult {
  ok: boolean
  receiptNumber?: string
  receiptDateTime?: string
  receiptAmount?: number
  fiscalMemorySerial?: string
  /** What the device or ErpNet.FP said, for the seller, when it failed. */
  error?: string
  /** Warnings that came with a success (paper nearly out, …). */
  warnings: string[]
}

/** ErpNet.FP answers ok as true or as the string "true". */
function isTrue(v: unknown): boolean {
  return v === true || v === 'true' || v === 'True'
}

export function messagesText(messages: unknown, types: string[]): string[] {
  if (!Array.isArray(messages)) return []
  return (messages as ErpNetMessage[])
    .filter(m => m && typeof m === 'object' && (!m.type || types.includes(m.type)))
    .map(m => [m.code, m.text].filter(Boolean).join(' '))
    .filter(Boolean)
}

/** Reads a receipt (or any) answer of ErpNet.FP. */
export function readDeviceResult(json: unknown): DeviceResult {
  if (!json || typeof json !== 'object') return { ok: false, error: 'Празен отговор от касовия апарат', warnings: [] }
  const r = json as Record<string, unknown>
  const ok = isTrue(r.ok)
  const out: DeviceResult = { ok, warnings: messagesText(r.messages, ['warning', 'info']) }
  if (r.receiptNumber != null) out.receiptNumber = String(r.receiptNumber)
  if (r.receiptDateTime != null) out.receiptDateTime = String(r.receiptDateTime)
  if (r.receiptAmount != null && Number.isFinite(Number(r.receiptAmount))) out.receiptAmount = Number(r.receiptAmount)
  if (r.fiscalMemorySerialNumber != null) out.fiscalMemorySerial = String(r.fiscalMemorySerialNumber)
  if (!ok) {
    const errors = messagesText(r.messages, ['error'])
    out.error = errors.join('; ') || 'Касовият апарат не изпълни командата'
  }
  return out
}

/** A printer as listed by GET /printers: id → info. */
export interface BridgePrinter {
  id: string
  serialNumber: string
  fiscalMemorySerialNumber?: string
  model?: string
  uri?: string
}

export function readPrinters(json: unknown): BridgePrinter[] {
  if (!json || typeof json !== 'object') return []
  return Object.entries(json as Record<string, any>)
    .filter(([, v]) => v && typeof v === 'object')
    .map(([id, v]) => ({
      id,
      serialNumber: String(v.serialNumber ?? '').toUpperCase(),
      fiscalMemorySerialNumber: v.fiscalMemorySerialNumber != null ? String(v.fiscalMemorySerialNumber) : undefined,
      model: v.model != null ? String(v.model) : undefined,
      uri: v.uri != null ? String(v.uri) : undefined,
    }))
}
