import { fetchAll } from '@/lib/fetch-all'
import { buildCashReport, type ReportDay, type ReportSummary } from './cash-report'
import { CLOSE_COLUMNS, toCloseRow, type CashCloseRow } from './cash-close-data'

type Admin = any

export type CashReport = { rows: ReportDay[]; summary: ReportSummary; names: Map<string, string> }

/** „Каса по дни“ for the days from..to (Sofia), with who counted. */
export async function loadCashReport(admin: Admin, from: string, to: string, today: string): Promise<CashReport> {
  const [closes, sold, { data: stores }] = await Promise.all([
    fetchAll<any>(() => admin.from('cash_closes').select(CLOSE_COLUMNS).gte('day', from).lte('day', to).order('id')),
    // One row per day, store and seller: enough to know who sold where.
    fetchAll<any>(() => admin.rpc('sales_profit_by_day', { p_from: from, p_to: to })),
    admin.from('stores').select('id, name'),
  ])
  const rows: CashCloseRow[] = closes.map(toCloseRow)
  const soldDays = new Map<string, { store_id: string; day: string }>()
  for (const s of sold) if (s.store_id) soldDays.set(`${s.sale_date}|${s.store_id}`, { store_id: s.store_id, day: String(s.sale_date) })
  const report = buildCashReport({ closes: rows, soldDays: [...soldDays.values()], stores: (stores ?? []) as any[], today })

  const userIds = [...new Set(rows.map(r => r.created_by))]
  const names = new Map<string, string>()
  if (userIds.length) {
    // The people who count tills: a handful, fine in the URL.
    const { data: users } = await admin.from('users').select('id, display_name, email').in('id', userIds)
    for (const u of (users ?? []) as any[]) names.set(u.id, u.display_name || u.email || '—')
  }
  return { ...report, names }
}
