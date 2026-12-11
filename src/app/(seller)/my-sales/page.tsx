import React from 'react'
import { requireAuth, getEffectiveRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatDateBg } from '@/lib/date-input'
import { Package2 } from 'lucide-react'
import { VoidSaleButton } from '@/components/sales/void-sale-button'
import { ReceiptButton } from '@/components/fiscal/receipt-button'
import { groupsWithReceipt } from '@/lib/fiscal/documents'
import { sumByPayment } from '@/lib/pos/today-totals'
import { TodayTotals, PaymentBadge } from '@/components/pos/today-totals'
import { fetchAll } from '@/lib/fetch-all'

export const dynamic = 'force-dynamic'
import { MySalesFilters } from './filters'
import { sofiaToday, sofiaTime, sofiaDate } from '@/lib/date-utils'

type SaleRow = {
  id: string
  quantity: number
  sale_price: number
  sale_date: string
  created_at: string
  product_name: string
  store_name: string
  sale_group_id: string | null
  voided: boolean
  payment_method: string
  /** Units returned by a partial сторно: the row they came from. */
  split_from: string | null
}

interface PageProps {
  searchParams: Promise<{ from?: string; to?: string; page?: string }>
}

const MY_PAGE_SIZE = 50

function buildMyPageUrl(params: Record<string, string | undefined>, page: number) {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== '' && k !== 'page') p.set(k, v)
  })
  p.set('page', String(page))
  return p.toString()
}

export default async function MySalesPage({ searchParams }: PageProps) {
  const user = await requireAuth()

  const params = await searchParams
  const storeId = user.store_id
  const admin = createAdminClient()

  const today = sofiaToday()
  const fromDate = params.from || today
  const toDate = params.to || today
  const page = Math.max(1, parseInt(params.page || '1') || 1)
  const offset = (page - 1) * MY_PAGE_SIZE

  let query = admin
    .from('sales')
    // '*': split_from comes with migration 20261221 (partial сторно).
    .select('*, product:products(name), store:stores(name)', { count: 'exact' })
    .eq('sold_by', user.id)
    .gte('sale_date', fromDate)
    .lte('sale_date', toDate)
    .order('created_at', { ascending: false })
    .order('sale_group_id')
    .range(offset, offset + MY_PAGE_SIZE - 1)

  // Only filter by store for real sellers (not admin impersonating)
  if (user.role === 'seller' && storeId) {
    query = query.eq('store_id', storeId)
  }

  if (user.role === 'seller' && !storeId) {
    return (
      <div className="flex items-center gap-3 rounded-md border border-amber-200 bg-amber-50 p-6 text-amber-800">
        <p>Нямате зададен магазин. Свържете се с администратор.</p>
      </div>
    )
  }

  const { data: sales, count: totalCount } = await query
  const totalPages = Math.ceil((totalCount || 0) / MY_PAGE_SIZE)
  // Till sales with a receipt from the касов апарат get the receipt icon.
  const withReceipt = await groupsWithReceipt(admin as any, (sales || []).map((s: any) => s.sale_group_id))

  // Fetch totals for ENTIRE period (not just current page)
  // Read page by page: past 1000 rows PostgREST would cut the sums short.
  const allActiveSales = await fetchAll<any>(() => {
    let totalsQuery = (admin.from('sales') as any)
      .select('id, product_id, quantity, sale_price, payment_method, sale_group_id')
      .eq('sold_by', user.id)
      .eq('voided', false)
      .gte('sale_date', fromDate)
      .lte('sale_date', toDate)
      .order('id')
    if (user.role === 'seller' && storeId) {
      totalsQuery = totalsQuery.eq('store_id', storeId)
    }
    return totalsQuery
  })

  // In cash and by card, as on the till („Днес продадохте“).
  const byPayment = sumByPayment(allActiveSales)
  const total = byPayment.total
  const activeCount = (allActiveSales || []).length
  const uniqueProducts = new Set((allActiveSales || []).map((s: any) => s.product_id)).size
  // Lines of a sale with more than one product (every till sale has a group id).
  const linesPerGroup = new Map<string, number>()
  for (const s of allActiveSales) if (s.sale_group_id) linesPerGroup.set(s.sale_group_id, (linesPerGroup.get(s.sale_group_id) || 0) + 1)
  const groupSales = (allActiveSales || []).filter((s: any) => s.sale_group_id && (linesPerGroup.get(s.sale_group_id) || 0) > 1).length

  const rows: SaleRow[] = (sales || []).map((s: any) => ({
    id: s.id,
    quantity: s.quantity,
    sale_price: s.sale_price,
    sale_date: s.sale_date,
    created_at: s.created_at,
    sale_group_id: s.sale_group_id,
    voided: s.voided || false,
    product_name: Array.isArray(s.product) ? (s.product[0]?.name ?? '—') : (s.product?.name ?? '—'),
    store_name: Array.isArray(s.store) ? (s.store[0]?.name ?? '—') : (s.store?.name ?? '—'),
    payment_method: s.payment_method || 'cash',
    split_from: s.split_from ?? null,
  }))

  const groupCounts: Record<string, number> = {}
  // Units returned by a partial сторно are not another product of the sale.
  rows.forEach(r => { if (r.sale_group_id && !r.split_from) groupCounts[r.sale_group_id] = (groupCounts[r.sale_group_id] || 0) + 1 })

  const groupColors = ['border-l-blue-200 bg-blue-50/30', 'border-l-purple-200 bg-purple-50/30', 'border-l-teal-200 bg-teal-50/30', 'border-l-amber-200 bg-amber-50/30']
  let groupColorIdx = 0
  const groupMeta: Record<string, { color: string }> = {}
  rows.forEach(r => {
    if (r.sale_group_id && groupCounts[r.sale_group_id] > 1 && !groupMeta[r.sale_group_id]) {
      groupMeta[r.sale_group_id] = { color: groupColors[groupColorIdx % groupColors.length] }
      groupColorIdx++
    }
  })
  let lastGroupId: string | null = null

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-2xl font-bold">Моите продажби</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {fromDate === today && toDate === today
              ? 'Продажби за днес'
              : `${formatDateBg(fromDate)} — ${formatDateBg(toDate)}`}
          </p>
        </div>
        <MySalesFilters from={fromDate} to={toDate} />
      </div>

      {/* In cash / by card / total: the same boxes as on the till */}
      <TodayTotals
        sums={byPayment}
        title={fromDate === today && toDate === today ? 'Днес продадохте' : 'За периода'}
        showCount={false}
      />

      {/* KPI: two small boxes in one row, also on a phone */}
      <div className="grid grid-cols-2 gap-2 sm:gap-4">
        <div className="rounded-lg border bg-white p-3 sm:p-4">
          <p className="text-xs sm:text-sm text-muted-foreground">Продажби</p>
          <p className="text-lg sm:text-2xl font-bold tabular-nums">{activeCount}</p>
          <p className="text-[11px] sm:text-xs text-muted-foreground">за {uniqueProducts} продукта</p>
        </div>
        <div className="rounded-lg border bg-white p-3 sm:p-4">
          <p className="text-xs sm:text-sm text-muted-foreground">Среден чек</p>
          <p className="text-lg sm:text-2xl font-bold tabular-nums">
            {activeCount > 0 ? (total / activeCount).toFixed(2) : '0.00'} €
          </p>
          {groupSales > 0 && (
            <p className="text-[11px] sm:text-xs text-muted-foreground">{groupSales} в групови</p>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-md border bg-white p-12 text-center text-muted-foreground">
          <Package2 className="mx-auto h-10 w-10 mb-3 text-slate-300" />
          <p>Няма продажби за избрания период</p>
        </div>
      ) : (
        <>
          {totalPages > 1 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Страница {page} от {totalPages} (общо {totalCount})
              </p>
              <div className="flex gap-2">
                {page > 1 && (
                  <a href={`/my-sales?${buildMyPageUrl(params, page - 1)}`} className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50">
                    ← Назад
                  </a>
                )}
                {page < totalPages && (
                  <a href={`/my-sales?${buildMyPageUrl(params, page + 1)}`} className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50">
                    Напред →
                  </a>
                )}
              </div>
            </div>
          )}
        {/* Phone: one card per sale (what and how much; how paid, when, Сторно) */}
        <div className="sm:hidden space-y-1">
          {rows.map(row => {
            const isGroup = !!row.sale_group_id && groupCounts[row.sale_group_id] > 1
            const meta = isGroup ? groupMeta[row.sale_group_id!] : null
            return (
              <div key={row.id} className={`rounded-lg border border-l-4 bg-white px-3 py-2.5 ${row.voided ? 'opacity-60' : ''} ${meta?.color || 'border-l-transparent'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className={`font-medium leading-snug ${row.voided ? 'line-through' : ''}`}>{row.product_name}</span>
                    <span className="ml-1 whitespace-nowrap text-slate-400">&times;{row.quantity}</span>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums">{(row.quantity * row.sale_price).toFixed(2)} €</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <PaymentBadge method={row.payment_method} />
                  {isGroup && <span className="rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-600">група</span>}
                  {row.voided && <span className="rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-600">сторнирана</span>}
                  <span className="tabular-nums">{sofiaDate(row.sale_date)} {sofiaTime(row.created_at)}</span>
                  <span className="ml-auto flex items-center gap-1">
                    {row.sale_group_id && withReceipt.has(row.sale_group_id) && <ReceiptButton saleGroupId={row.sale_group_id} />}
                    {!row.voided && <VoidSaleButton saleId={row.id} quantity={row.quantity} price={row.sale_price} name={row.product_name} />}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
        <div className="hidden sm:block rounded-lg border bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Продукт</th>
                  <th className="text-center px-4 py-3 font-medium">Кол.</th>
                  <th className="text-right px-4 py-3 font-medium">Цена</th>
                  <th className="text-right px-4 py-3 font-medium">Сума</th>
                  <th className="text-center px-4 py-3 font-medium hidden sm:table-cell">Плащане</th>
                  <th className="text-left px-4 py-3 font-medium hidden md:table-cell">Обект</th>
                  <th className="text-right px-4 py-3 font-medium hidden sm:table-cell">Дата / Час</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const isGroup = row.sale_group_id && groupCounts[row.sale_group_id] > 1
                  const groupChanged = isGroup && row.sale_group_id !== lastGroupId
                  if (groupChanged) lastGroupId = row.sale_group_id
                  if (!isGroup) lastGroupId = null
                  const gid = row.sale_group_id!
                  const meta = isGroup ? groupMeta[gid] : null

                  return (
                    <React.Fragment key={row.id}>
                      {groupChanged && meta && (
                        <tr className="border-t-2 border-blue-200">
                          <td colSpan={8} className="px-4 py-1 text-[10px] text-blue-500 font-medium uppercase tracking-wider">
                            Група &middot; {groupCounts[gid]} артикула
                          </td>
                        </tr>
                      )}
                  <tr className={`border-b last:border-0 hover:bg-slate-50/50 border-l-4 ${row.voided ? 'opacity-50' : ''} ${meta?.color || 'border-l-transparent'}`}>
                    <td className="px-4 py-3">
                      <span className={`font-medium ${row.voided ? 'line-through' : ''}`}>{row.product_name}</span>
                      {row.voided && (
                        <span className="ml-2 text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-medium">
                          сторнирана
                        </span>
                      )}
                      {row.sale_group_id && groupCounts[row.sale_group_id] > 1 && (
                        <span className="ml-2 text-[10px] bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded font-medium">
                          група
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums">{row.quantity}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.sale_price.toFixed(2)} €</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">
                      {(row.quantity * row.sale_price).toFixed(2)} €
                    </td>
                    <td className="px-4 py-3 text-center hidden sm:table-cell">
                      <PaymentBadge method={row.payment_method} />
                    </td>
                    <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">{row.store_name}</td>
                    <td className="px-4 py-3 text-right text-muted-foreground hidden sm:table-cell tabular-nums text-xs">
                      {sofiaDate(row.sale_date)}<br />
                      {sofiaTime(row.created_at)}
                    </td>
                    <td className="px-2 py-3">
                      <span className="flex items-center justify-end gap-1">
                        {row.sale_group_id && withReceipt.has(row.sale_group_id) && <ReceiptButton saleGroupId={row.sale_group_id} />}
                        {!row.voided && <VoidSaleButton saleId={row.id} quantity={row.quantity} price={row.sale_price} name={row.product_name} />}
                      </span>
                    </td>
                  </tr>
                  </React.Fragment>
                )})}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-semibold">
                  <td colSpan={3} className="px-4 py-3 text-right">Общо:</td>
                  <td className="px-4 py-3 text-right tabular-nums">{total.toFixed(2)} €</td>
                  <td className="hidden sm:table-cell" />
                  <td className="hidden md:table-cell" />
                  <td className="hidden sm:table-cell" />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              Страница {page} от {totalPages} (общо {totalCount})
            </p>
            <div className="flex gap-2">
              {page > 1 && (
                <a href={`/my-sales?${buildMyPageUrl(params, page - 1)}`} className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50">
                  ← Назад
                </a>
              )}
              {page < totalPages && (
                <a href={`/my-sales?${buildMyPageUrl(params, page + 1)}`} className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50">
                  Напред →
                </a>
              )}
            </div>
          </div>
        )}
        </>
      )}
    </div>
  )
}
