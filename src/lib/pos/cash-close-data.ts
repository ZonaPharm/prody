import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaDay } from '@/lib/fiscal/documents'
import { closeFigures, latest, refundReceiptMethod, type CloseFigures, type CloseReversal, type CloseSaleRow } from './cash-close'

type Admin = any

/** A wide UTC window around a Sofia day; rows are then filtered to the exact day. */
export function dayWindow(day: string): { from: string; to: string } {
  const start = new Date(`${day}T00:00:00Z`).getTime()
  return { from: new Date(start - 4 * 3_600_000).toISOString(), to: new Date(start + 28 * 3_600_000).toISOString() }
}

export type CashCloseRow = {
  id: string
  store_id: string
  day: string
  counted: number
  expected: number
  difference: number
  opening: number
  deposits: number
  withdrawals: number
  cash_sales: number
  refunds: number
  has_device: boolean
  card_sales: number
  card_terminal: number | null
  left_for_tomorrow: number
  note: string | null
  created_by: string
  created_at: string
}

export const CLOSE_COLUMNS = 'id, store_id, day, counted, expected, difference, opening, deposits, withdrawals, cash_sales, refunds, has_device, card_sales, card_terminal, left_for_tomorrow, note, created_by, created_at'

/** numeric columns come back as strings */
export function toCloseRow(r: any): CashCloseRow {
  const n = (x: unknown) => Number(x ?? 0)
  return {
    ...r,
    counted: n(r.counted), expected: n(r.expected), difference: n(r.difference), opening: n(r.opening),
    deposits: n(r.deposits), withdrawals: n(r.withdrawals), cash_sales: n(r.cash_sales), refunds: n(r.refunds),
    card_sales: n(r.card_sales), card_terminal: r.card_terminal == null ? null : n(r.card_terminal),
    left_for_tomorrow: n(r.left_for_tomorrow),
  }
}

export async function storeHasDevice(admin: Admin, storeId: string): Promise<boolean> {
  const { data } = await admin.from('fiscal_devices').select('id').eq('store_id', storeId).eq('is_active', true).maybeSingle()
  return !!data
}

/** The last count of an earlier day: its „Оставям за утре“ is this morning's разменни. */
export async function previousClose(admin: Admin, storeId: string, day: string): Promise<CashCloseRow | null> {
  const { data } = await admin.from('cash_closes').select(CLOSE_COLUMNS)
    .eq('store_id', storeId).lt('day', day)
    .order('day', { ascending: false }).order('created_at', { ascending: false })
    .limit(1).maybeSingle()
  return data ? toCloseRow(data) : null
}

/** Today's counts of the store, newest first. */
export async function closesOfDay(admin: Admin, storeId: string, day: string): Promise<CashCloseRow[]> {
  const { data } = await admin.from('cash_closes').select(CLOSE_COLUMNS)
    .eq('store_id', storeId).eq('day', day).order('created_at', { ascending: false })
  return ((data ?? []) as any[]).map(toCloseRow)
}

/** Money put in / taken out on the store's касов апарат from Prody that day. */
export async function deviceMoney(admin: Admin, storeId: string, day: string): Promise<{ deposits: number; withdrawals: number }> {
  const win = dayWindow(day)
  const { data } = await admin.from('fiscal_operations').select('kind, amount, done_at')
    .eq('store_id', storeId).eq('ok', true).in('kind', ['deposit', 'withdraw'])
    .gte('done_at', win.from).lt('done_at', win.to)
  let deposits = 0
  let withdrawals = 0
  for (const op of (data ?? []) as any[]) {
    if (sofiaDay(op.done_at) !== day) continue
    const cents = Math.round(Number(op.amount ?? 0) * 100)
    if (op.kind === 'deposit') deposits += cents
    else withdrawals += cents
  }
  return { deposits: deposits / 100, withdrawals: withdrawals / 100 }
}

/**
 * What should be in the store's drawer at the end of the day (cash-close.ts),
 * read from the sales, the сторно receipts and the device's money in/out.
 * `opening` and `manualOut` matter only for a store without a касов апарат.
 */
export async function computeClose(admin: Admin, storeId: string, day: string, opts: { hasDevice: boolean; opening: number; manualOut: number }): Promise<CloseFigures> {
  const win = dayWindow(day)
  const cols = 'id, quantity, sale_price, payment_method, sale_date, voided, voided_at'
  const [soldToday, voidedToday, printed, money] = await Promise.all([
    fetchAll<CloseSaleRow>(() => admin.from('sales').select(cols)
      .eq('store_id', storeId).eq('sale_date', day).order('id')),
    fetchAll<CloseSaleRow>(() => admin.from('sales').select(cols)
      .eq('store_id', storeId).eq('voided', true).lt('sale_date', day)
      .gte('voided_at', win.from).lt('voided_at', win.to).order('id')),
    fetchAll<any>(() => admin.from('fiscal_receipts').select('id, sale_id, amount, request, printed_at')
      .eq('store_id', storeId).eq('kind', 'reversal')
      .gte('printed_at', win.from).lt('printed_at', win.to).order('id')),
    opts.hasDevice ? deviceMoney(admin, storeId, day) : Promise.resolve({ deposits: 0, withdrawals: 0 }),
  ])
  const rows = [...soldToday, ...voidedToday]
  // A voided row stornoed on the device on ANOTHER day still is a сторно, not a
  // plain void: read the receipts of all voided rows too.
  const voidedIds = rows.filter(r => r.voided).map(r => r.id)
  const byRow = voidedIds.length
    ? await fetchByIds<any>(ids => admin.from('fiscal_receipts').select('id, sale_id, amount, request, printed_at')
      .eq('kind', 'reversal').in('sale_id', ids), voidedIds)
    : []
  const seen = new Set<string>()
  const reversals: CloseReversal[] = []
  for (const r of [...printed, ...byRow]) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    reversals.push({ sale_id: r.sale_id, amount: r.amount, refund: refundReceiptMethod(r.request), printed_at: r.printed_at })
  }
  return closeFigures({
    day,
    rows,
    reversals,
    opening: opts.hasDevice ? 0 : opts.opening,
    deposits: money.deposits,
    withdrawals: money.withdrawals + (opts.hasDevice ? 0 : opts.manualOut),
    dayOf: sofiaDay,
  })
}

/**
 * The last moment today something changed the store's drawer: a sale, a void, a
 * printed receipt (sale or сторно) or money put in / taken out on the device.
 * A count older than this is out of date before the Z report (countIsCurrent).
 */
export async function lastDrawerMove(admin: Admin, storeId: string, day: string): Promise<string | null> {
  const win = dayWindow(day)
  const one = async (q: any, col: string): Promise<string | null> => {
    const { data } = await q.order(col, { ascending: false }).limit(1)
    return ((data ?? [])[0]?.[col] as string | undefined) ?? null
  }
  const [sold, voided, printed, money] = await Promise.all([
    one(admin.from('sales').select('created_at').eq('store_id', storeId).eq('sale_date', day), 'created_at'),
    one(admin.from('sales').select('voided_at').eq('store_id', storeId).gte('voided_at', win.from).lt('voided_at', win.to), 'voided_at'),
    one(admin.from('fiscal_receipts').select('printed_at').eq('store_id', storeId).gte('printed_at', win.from).lt('printed_at', win.to), 'printed_at'),
    one(admin.from('fiscal_operations').select('done_at').eq('store_id', storeId).eq('ok', true).in('kind', ['deposit', 'withdraw'])
      .gte('done_at', win.from).lt('done_at', win.to), 'done_at'),
  ])
  return latest(sold, voided, printed, money)
}

/** When the store's Z report of the day was run from Prody (null: not yet). */
export async function zReportOfDay(admin: Admin, storeId: string, day: string): Promise<string | null> {
  const win = dayWindow(day)
  const { data } = await admin.from('fiscal_operations').select('done_at')
    .eq('store_id', storeId).eq('ok', true).eq('kind', 'zreport')
    .gte('done_at', win.from).lt('done_at', win.to)
    .order('done_at', { ascending: false }).limit(1)
  const at = ((data ?? [])[0]?.done_at as string | undefined) ?? null
  return at && sofiaDay(at) === day ? at : null
}
