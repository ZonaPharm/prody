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

/**
 * Н-18, чл. 31, ал. 4: a сторно for an operator error is made at the latest on the
 * 7th of the month after the receipt. Dates as YYYY-MM-DD (the receipt's own time).
 */
export function operatorErrorDeadline(receiptDateTime: string): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(receiptDateTime || '')
  if (!m) return null
  let y = Number(m[1]); let mo = Number(m[2]) + 1
  if (mo > 12) { mo = 1; y += 1 }
  return `${y}-${String(mo).padStart(2, '0')}-07`
}

export function operatorErrorAllowed(receiptDateTime: string, today: string): boolean {
  const deadline = operatorErrorDeadline(receiptDateTime)
  return deadline === null || today <= deadline
}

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

/**
 * A text line on the receipt; the device prints it between '#' signs. 'comment'
 * prints among the items, 'footer-comment' after the payment (the card slip:
 * Владимир 05.12, the items and the total first, then the card data).
 */
export interface ErpNetComment {
  type: 'comment' | 'footer-comment'
  text: string
}

/** Width of the card slip lines, as Mistral (ErpNet.FP allows 36 on the DP-150). */
export const SLIP_WIDTH = 34

/** Separates the paid bill from the card data printed under it. */
export const SLIP_SEPARATOR = '-'.repeat(SLIP_WIDTH)

/** The store's own text at the end of the receipt (Настройки → Касови апарати): lines, each SLIP_WIDTH wide. */
export const RECEIPT_FOOTER_MAX_LINES = 5

/**
 * One line of the store's text as the device gets it: no line breaks, tabs or other
 * control characters, single spaces, at most SLIP_WIDTH characters. '#' is what the
 * device prints around comments, so it is left out.
 */
export function cleanFooterLine(text: string): string {
  return (text || '')
    .replace(/[\u0000-\u001f\u007f#]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, SLIP_WIDTH)
    .trimEnd()
}

/** Centers a line in the slip width, like the thank-you line of a shop receipt. */
export function centerLine(text: string, width = SLIP_WIDTH): string {
  if (text.length >= width) return text
  return ' '.repeat(Math.floor((width - text.length) / 2)) + text
}

/**
 * The store's text for the end of the receipt (only what Н-18 does not require:
 * the device prints everything mandatory itself). Empty lines between texts stay as
 * a gap; leading and trailing empty lines go. With sellerLine, „Обслужи Ви: <име>“
 * comes first.
 */
export function receiptFooterLines(args: { lines?: string[] | null; sellerLine?: boolean | null; sellerName?: string | null }): string[] {
  const own = (args.lines ?? []).slice(0, RECEIPT_FOOTER_MAX_LINES).map(cleanFooterLine)
  while (own.length && !own[0]) own.shift()
  while (own.length && !own[own.length - 1]) own.pop()
  const name = cleanFooterLine(args.sellerName ?? '')
  const seller = args.sellerLine && name ? [cleanFooterLine(`Обслужи Ви: ${name}`)] : []
  return [...seller, ...own].map(l => (l ? centerLine(l) : ' '))
}

export function isCommentItem(item: unknown): item is ErpNetComment {
  const t = (item as { type?: unknown } | null)?.type
  return t === 'comment' || t === 'footer-comment'
}

/** What ErpNet.FP is told; 'reserved1' only for a card paid on a terminal wired to an older Datecs register. */
export type ErpNetPaymentType = PaymentMethod | 'reserved1'

export interface ErpNetReceipt {
  uniqueSaleNumber: string
  items: (ErpNetItem | ErpNetComment)[]
  payments: { amount: number; paymentType: ErpNetPaymentType }[]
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

/** Datecs „X“ devices (FP-700X, DP-150MX, DP-25X …) by the model name ErpNet.FP reports. */
export function isDatecsX(model?: string | null): boolean {
  return /X[RE]?$/i.test((model || '').trim())
}

/**
 * The card terminal really is driven by the касов апарат: ticked in the settings AND a
 * Datecs X device. An older register (DP-150 …) cannot start the terminal through
 * ErpNet.FP, so a tick there must not skip the card payment (it printed a card
 * receipt with no payment, 05.12.2026). „Карти на ръка“ (card_manual) wins over the tick.
 */
export function terminalOnDevice(device: { card_terminal?: boolean | null; card_manual?: boolean | null; model?: string | null } | null | undefined): boolean {
  return !!device?.card_terminal && !device.card_manual && isDatecsX(device.model)
}

/**
 * The payment type that makes the device itself send the sum to the card terminal
 * wired to it (Datecs: the terminal is connected to the cash register, which prints
 * the card slip). Without such a terminal, or for cash, the payment as it is.
 * - Datecs X devices: 'card'; ErpNet.FP then starts the terminal when its option
 *   „Automatically Activate Payment Terminal“ is on for the device.
 * - Older Datecs registers (DP-150, DP-25 …): also 'card'. In their protocol (v2.15,
 *   command 53) 'D' is НЗОК, not the pinpad, so 'reserved1' must never be sent for a
 *   card. Their pinpad needs 'C' with a pinpad type, which ErpNet.FP does not send:
 *   until Prody drives it, the receipt is a plain card payment.
 */
export function devicePaymentType(
  payment: PaymentMethod,
  device: { card_terminal?: boolean | null; model?: string | null },
): ErpNetPaymentType {
  if (payment !== 'card' || !device.card_terminal) return payment
  return 'card'
}

export function buildReceiptRequest(args: {
  unp: string
  lines: ReceiptLine[]
  payment: PaymentMethod
  /** What ErpNet.FP gets for the payment, when not the payment itself (devicePaymentType). */
  paymentType?: ErpNetPaymentType
  operator?: string | null
  operatorPassword?: string | null
  /** Text lines after the payment, e.g. the card terminal's slip. */
  comments?: string[]
  /** The store's own text, printed last (receiptFooterLines). */
  footer?: string[]
}): ErpNetReceipt {
  checkLines(args.lines)
  // The DP-150 prints the closing '#' right after the text (protocol v2.15, cmd 54):
  // every line gets the same width, as Mistral sends them, so the '#' signs line up.
  const toComment = (text: string): ErpNetComment => ({ type: 'footer-comment', text: text.length < SLIP_WIDTH ? text.padEnd(SLIP_WIDTH) : text })
  const separator: ErpNetComment = { type: 'footer-comment', text: SLIP_SEPARATOR }
  const comments = (args.comments ?? [])
    .map(t => t.replace(/[\r\n\t]+/g, ' ').trimEnd())
    .filter(Boolean)
    .map(toComment)
  // An empty line of the store's text is a gap (a space: the device skips empty ones).
  const own = (args.footer ?? []).map(t => toComment(t.replace(/[\r\n\t]+/g, ' ').trimEnd() || ' '))
  // A line between the payment and the card data, so the bill's end is plain (Владимир 05.12);
  // one more between the card data and the store's text.
  const footer = [
    ...(comments.length ? [separator, ...comments] : []),
    ...(own.length ? [separator, ...own] : []),
  ]
  return {
    uniqueSaleNumber: args.unp,
    items: [...items(args.lines), ...footer],
    // The whole sum in one payment type: the till takes cash or card, not both.
    payments: [{ amount: receiptTotal(args.lines), paymentType: args.paymentType ?? args.payment }],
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
  // Only warnings: the device's status bits come as 'info' (SW7=OFF, …) and mean nothing to a seller.
  const out: DeviceResult = { ok, warnings: messagesText(r.messages, ['warning']) }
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
