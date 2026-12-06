import { slipDetails, type KlenDocType } from './klen'
import { isCommentItem } from './erpnet'

/**
 * Server side of the electronic copies: the receipt behind a sale and a store's day
 * (X/Z reports, money in/out, card payments). Reads with the service client; the
 * caller checks who may see what.
 */

type Admin = { from: (table: string) => any }

export interface StoredDocument {
  doc_number: number
  doc_type: KlenDocType
  doc_datetime: string | null
  doc_date: string | null
  z_number: number | null
  lines: string[]
  read_at: string
}

const DOC_COLUMNS = 'doc_number, doc_type, doc_datetime, doc_date, z_number, lines, read_at'

/** The number the till reads next: after the last one kept, or from the first receipt Prody printed. */
export async function nextDocToRead(admin: Admin, deviceId: string): Promise<number | null> {
  const { data: last } = await admin.from('fiscal_documents')
    .select('doc_number').eq('device_id', deviceId).order('doc_number', { ascending: false }).limit(1).maybeSingle()
  if (last?.doc_number) return Number(last.doc_number) + 1
  // Nothing read yet: from the first receipt Prody printed on this device (numbers are text).
  const { data: receipts } = await admin.from('fiscal_receipts')
    .select('receipt_number').eq('device_id', deviceId).not('receipt_number', 'is', null)
    .order('printed_at', { ascending: true }).limit(20)
  const numbers = (receipts ?? []).map((r: any) => Number(r.receipt_number)).filter((n: number) => Number.isFinite(n) && n > 0)
  return numbers.length ? Math.min(...numbers) : null
}

export interface ReceiptView {
  id: string
  kind: 'sale' | 'reversal'
  unp: string
  receipt_number: string | null
  receipt_datetime: string | null
  printed_at: string
  amount: number
  payment_method: 'cash' | 'card'
  reason: string | null
  confirmed_by_hand: boolean
  request: Record<string, any>
  document: StoredDocument | null
}

/** The receipt of a till sale and its сторно receipts, each with the device's text when it was read. */
export async function receiptsForGroup(admin: Admin, saleGroupId: string): Promise<{ deviceId: string; storeId: string; receipts: ReceiptView[] } | null> {
  const { data } = await admin.from('fiscal_receipts')
    .select('id, device_id, store_id, kind, unp, receipt_number, receipt_datetime, printed_at, amount, payment_method, reason, confirmed_by_hand, request')
    .eq('sale_group_id', saleGroupId)
    .order('printed_at', { ascending: true })
  const rows = (data ?? []) as any[]
  if (!rows.length) return null
  const numbers = rows.map(r => Number(r.receipt_number)).filter(n => Number.isFinite(n) && n > 0)
  const docs = new Map<number, StoredDocument>()
  if (numbers.length) {
    const { data: found } = await admin.from('fiscal_documents')
      .select(DOC_COLUMNS).eq('device_id', rows[0].device_id).in('doc_number', numbers)
    for (const d of (found ?? []) as StoredDocument[]) docs.set(Number(d.doc_number), d)
  }
  return {
    deviceId: rows[0].device_id,
    storeId: rows[0].store_id,
    receipts: rows.map(r => ({
      id: r.id,
      kind: r.kind,
      unp: r.unp,
      receipt_number: r.receipt_number,
      receipt_datetime: r.receipt_datetime,
      printed_at: r.printed_at,
      amount: Number(r.amount),
      payment_method: r.payment_method,
      reason: r.reason,
      confirmed_by_hand: !!r.confirmed_by_hand,
      request: r.request ?? {},
      document: docs.get(Number(r.receipt_number)) ?? null,
    })),
  }
}

/** YYYY-MM-DD of a moment, in Sofia. */
export function sofiaDay(at: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}

/** A wide UTC window around a Sofia day (filtered exactly afterwards). */
function dayWindow(date: string): { from: string; to: string } {
  const start = new Date(`${date}T00:00:00Z`)
  return {
    from: new Date(start.getTime() - 4 * 3_600_000).toISOString(),
    to: new Date(start.getTime() + 28 * 3_600_000).toISOString(),
  }
}

export interface CardPayment {
  printed_at: string
  amount: number
  receipt_number: string | null
  rrn: string | null
  ac: string | null
  card: string | null
}

export interface FiscalDay {
  date: string
  device: { id: string; serial_number: string; model: string | null } | null
  /** Z/X reports and money in/out the device printed that day, as read from it. */
  reports: StoredDocument[]
  /** Receipts Prody printed that day. */
  sales: { cash: number; card: number; count: number }
  /** Сторно receipts (all refunded in cash). */
  refunds: { amount: number; count: number }
  /** Card sales paid on the terminal: compare with the terminal's own day close. */
  cardPayments: CardPayment[]
  /** Documents read from the device so far, of any kind: 0 means the till has not read any yet. */
  documentsRead: number
}

const REPORT_TYPES: KlenDocType[] = ['zreport', 'xreport', 'deposit', 'withdraw']

export async function fiscalDay(admin: Admin, storeId: string, date: string): Promise<FiscalDay> {
  const { data: device } = await admin.from('fiscal_devices')
    .select('id, serial_number, model').eq('store_id', storeId).eq('is_active', true).maybeSingle()
  const win = dayWindow(date)
  const [{ data: docs }, { data: receipts }, { count }] = await Promise.all([
    admin.from('fiscal_documents').select(DOC_COLUMNS)
      .eq('store_id', storeId).eq('doc_date', date).in('doc_type', REPORT_TYPES)
      .order('doc_number', { ascending: true }),
    admin.from('fiscal_receipts').select('kind, amount, payment_method, printed_at, receipt_number, request')
      .eq('store_id', storeId).gte('printed_at', win.from).lt('printed_at', win.to)
      .order('printed_at', { ascending: true }),
    admin.from('fiscal_documents').select('id', { count: 'exact', head: true }).eq('store_id', storeId).eq('doc_date', date),
  ])
  const todays = ((receipts ?? []) as any[]).filter(r => sofiaDay(r.printed_at) === date)
  const cents = (x: unknown) => Math.round(Number(x) * 100)
  const sales = { cash: 0, card: 0, count: 0 }
  const refunds = { amount: 0, count: 0 }
  const cardPayments: CardPayment[] = []
  for (const r of todays) {
    if (r.kind === 'reversal') {
      refunds.amount += cents(r.amount); refunds.count++
      continue
    }
    sales.count++
    if (r.payment_method === 'card') {
      sales.card += cents(r.amount)
      const comments = ((r.request?.items ?? []) as any[]).filter(isCommentItem).map(i => String(i.text ?? ''))
      cardPayments.push({ printed_at: r.printed_at, amount: Number(r.amount), receipt_number: r.receipt_number, ...slipDetails(comments) })
    } else {
      sales.cash += cents(r.amount)
    }
  }
  return {
    date,
    device: device ?? null,
    reports: (docs ?? []) as StoredDocument[],
    sales: { cash: sales.cash / 100, card: sales.card / 100, count: sales.count },
    refunds: { amount: refunds.amount / 100, count: refunds.count },
    cardPayments,
    documentsRead: count ?? 0,
  }
}

/** Which of these till sales have a receipt printed from Prody (for the receipt icon in lists). */
export async function groupsWithReceipt(admin: Admin, groupIds: (string | null | undefined)[]): Promise<Set<string>> {
  const ids = [...new Set(groupIds.filter((g): g is string => !!g))]
  if (!ids.length) return new Set()
  try {
    // A page of sales is at most 50 rows: a short list, fine in the URL.
    const { data, error } = await admin.from('fiscal_receipts').select('sale_group_id').in('sale_group_id', ids).eq('kind', 'sale')
    if (error) return new Set()
    return new Set(((data ?? []) as any[]).map(r => r.sale_group_id))
  } catch {
    return new Set()
  }
}
