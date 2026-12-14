import { z } from 'zod'
import { UNP_RE } from './unp'
import { cleanFooterLine, RECEIPT_FOOTER_MAX_LINES, toCents } from './erpnet'

/**
 * What the fiscal API routes accept. Checked on the server before anything reaches
 * the database; the database functions check the numbers (УНП) again.
 */

const id = z.guid('Невалиден идентификатор')
const money = z.number().min(0).max(1_000_000)
const isoTime = z.string().refine(v => !Number.isNaN(Date.parse(v)), 'Невалидно време')

export const fiscalPrintedSchema = z.object({
  receipt_id: id,
  device_id: id,
  unp: z.string().regex(UNP_RE, 'Невалиден УНП'),
  request: z.record(z.string(), z.unknown()),
  receipt_number: z.string().trim().min(1).max(40).nullable(),
  receipt_datetime: z.string().max(40).nullable(),
  fiscal_memory_serial: z.string().max(40).nullable(),
  confirmed_by_hand: z.boolean(),
  printed_at: isoTime,
}).refine(f => f.confirmed_by_hand || !!f.receipt_number, 'Липсва номерът на бона')
  .refine(f => f.request.uniqueSaleNumber === f.unp, 'Бонът не носи своя УНП')

/** A till sale whose receipt is printed (POST /api/sales/group with fiscal). */
export const fiscalSaleSchema = z.object({
  sale_group_id: id,
  store_id: id,
  payment_method: z.enum(['cash', 'card']),
  sold_at: isoTime,
  offline: z.boolean().default(false),
  items: z.array(z.object({
    product_id: id,
    quantity: z.number().int('Невалидно количество').min(1, 'Невалидно количество').max(10_000),
    unit_price: money,
  })).min(1, 'Поне един продукт е задължителен').max(200),
  fiscal: fiscalPrintedSchema,
})

export type FiscalSaleBody = z.infer<typeof fiscalSaleSchema>

/**
 * When the till says the customer paid: not in the future (a little clock drift is
 * fine) and not older than 30 days (a queue that old is a mistake to look at, not
 * to record silently).
 */
export function soldAtProblem(soldAt: string, now: Date = new Date()): string | null {
  const t = Date.parse(soldAt)
  if (t > now.getTime() + 15 * 60_000) return 'Часът на продажбата е в бъдещето — проверете часовника на компютъра'
  if (t < now.getTime() - 30 * 24 * 3_600_000) return 'Продажбата е по-стара от 30 дни'
  return null
}

/** The receipt's sum, from the lines, in euro. */
export function itemsTotal(items: { quantity: number; unit_price: number }[]): number {
  return items.reduce((s, i) => s + toCents(i.unit_price) * i.quantity, 0) / 100
}

export const reversalSchema = z.object({
  sale_id: id,
  reason: z.enum(['operator-error', 'refund', 'tax-base-reduction']),
  fiscal: fiscalPrintedSchema,
})

export const operationSchema = z.object({
  device_id: id,
  kind: z.enum(['xreport', 'zreport', 'deposit', 'withdraw', 'duplicate']),
  amount: z.number().positive().max(1_000_000).nullable().optional(),
  ok: z.boolean(),
  message: z.string().max(500).nullable().optional(),
  done_at: isoTime,
})

const serial = z.string().trim().toUpperCase().regex(/^[A-Z]{2}[0-9]{6}$/, 'Номерът на касовия апарат е 2 букви и 6 цифри, напр. DT279013')
const bridgeUrl = z.string().trim().regex(/^https?:\/\/[^\s/]+(:[0-9]+)?$/, 'Адресът е като http://localhost:8001')

export const deviceSchema = z.object({
  store_id: id,
  printer_id: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,64}$/, 'Невалиден идентификатор на принтера'),
  serial_number: serial,
  bridge_url: bridgeUrl.default('http://localhost:8001'),
  operator: z.string().trim().max(10).nullable().optional(),
  operator_password: z.string().trim().max(20).nullable().optional(),
  model: z.string().trim().max(60).nullable().optional(),
  card_terminal: z.boolean().default(false),
  /** Left out = not sent to the database, so a new device can be added before migration 20270107. */
  card_manual: z.boolean().optional(),
  is_active: z.boolean().default(true),
})

/** The store's text at the end of the receipt (cleaned like the till cleans it). */
const receiptFooter = z
  .array(z.string().max(200))
  .max(RECEIPT_FOOTER_MAX_LINES, `Най-много ${RECEIPT_FOOTER_MAX_LINES} реда`)
  .transform(lines => {
    const clean = lines.map(cleanFooterLine)
    while (clean.length && !clean[clean.length - 1]) clean.pop()
    return clean
  })

export const deviceUpdateSchema = deviceSchema.partial().omit({ store_id: true }).extend({
  receipt_footer: receiptFooter.optional(),
  receipt_seller_line: z.boolean().optional(),
})

const KLEN_TYPES = ['sale', 'zreport', 'deposit', 'withdraw', 'xreport', 'service', 'invoice', 'reversal', 'credit-note', 'other'] as const

/** Documents the till read from the device (КЛЕН), sent in small batches. */
export const fiscalDocumentsSchema = z.object({
  device_id: id,
  documents: z.array(z.object({
    doc_number: z.number().int().positive().max(99_999_999),
    doc_type: z.enum(KLEN_TYPES),
    doc_datetime: z.string().max(40).nullable(),
    doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    z_number: z.number().int().min(0).max(99_999).nullable(),
    lines: z.array(z.string().max(200)).max(400),
  })).min(1).max(20),
})
