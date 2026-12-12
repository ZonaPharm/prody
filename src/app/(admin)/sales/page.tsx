import { requireAdmin } from '@/lib/auth'
import { canSeeFigures } from '@/lib/reports/figures-access'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { Banknote, Download, ReceiptText } from 'lucide-react'
import { VoidSaleButton } from '@/components/sales/void-sale-button'
import { ReceiptButton } from '@/components/fiscal/receipt-button'
import { groupsWithReceipt } from '@/lib/fiscal/documents'
import { createAdminClient } from '@/lib/supabase/admin'
import { SalesFilters } from './filters'
import { sofiaToday, sofiaTime, sofiaDate } from '@/lib/date-utils'
import { fetchAll } from '@/lib/fetch-all'

interface PageProps {
  searchParams: Promise<{ store?: string; from?: string; to?: string; product?: string; category?: string; page?: string; grouped?: string }>
}

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 50

function buildPageUrl(sp: Record<string, string | undefined>, page: number) {
  const params = new URLSearchParams()
  Object.entries(sp).forEach(([k, v]) => {
    if (v !== undefined && v !== '' && k !== 'page') params.set(k, v)
  })
  params.set('page', String(page))
  return params.toString()
}

/** Columns of a sale row on a wide screen: date, product, store, seller, payment, amount, action. */
const SALE_COLS = 'grid-cols-[8.5rem_minmax(0,1fr)_9rem_10rem_5rem_6.5rem_6rem]'

export default async function AdminSalesPage({ searchParams }: PageProps) {
  const viewer = await requireAdmin()
  const cashReport = await canSeeFigures(viewer)
  const supabase = await createServerSupabaseClient()
  const sp = await searchParams

  const today = sofiaToday()
  const fromDate = sp.from || today
  const toDate = sp.to || today
  const grouped = sp.grouped || ''
  const page = Math.max(1, parseInt(sp.page || '1') || 1)
  const offset = (page - 1) * PAGE_SIZE

  // Fetch filter options
  const [{ data: stores }, { data: categories }, { data: products }] = await Promise.all([
    supabase.from('stores').select('id, name').eq('is_active', true),
    supabase.from('categories').select('id, name').order('name'),
    supabase.from('products').select('id, name').eq('status', 'active').order('name'),
  ])

  let query = supabase
    .from('sales')
    .select('*, product:products!inner(name, category_id), store:stores(name), seller:users!sales_sold_by_fkey(display_name)', { count: 'exact' })
    .gte('sale_date', fromDate)
    .lte('sale_date', toDate)
    .order('created_at', { ascending: false })
    .order('sale_group_id')
    .range(offset, offset + PAGE_SIZE - 1)

  const storeIds = sp.store ? sp.store.split(',').filter(Boolean) : []
  if (storeIds.length > 0) query = query.in('store_id', storeIds)
  if (sp.product) query = query.eq('product_id', sp.product)
  // '__none__' means “products with no category”; a plain falsy check cannot
  // express that, since an empty value already means “do not filter”.
  if (sp.category === '__none__') query = query.is('product.category_id', null)
  else if (sp.category) query = query.eq('product.category_id', sp.category)

  const { data: sales, count: totalCount } = await query
  // Till sales with a receipt from the касов апарат get the receipt icon.
  const withReceipt = await groupsWithReceipt(createAdminClient() as any, (sales || []).map((s: any) => s.sale_group_id))
  const totalPages = Math.ceil((totalCount || 0) / PAGE_SIZE)
  const hasMore = page < totalPages
  const hasPrev = page > 1

  // Totals cover the ENTIRE period, not just the current page — and they page
  // through it. PostgREST caps a response at 1000 rows, so a busy month was
  // summed from the first 1000 sales only: August across all stores read
  // 11783.60 against an actual 13386.48.
  const allActiveSales = await fetchAll<any>(() => {
    let q = supabase
      .from('sales')
      .select('quantity, sale_price, payment_method, product:products!inner(category_id)')
      .gte('sale_date', fromDate)
      .lte('sale_date', toDate)
      .eq('voided', false)
      .order('id')
    if (storeIds.length > 0) q = q.in('store_id', storeIds)
    if (sp.product) q = q.eq('product_id', sp.product)
    if (sp.category === '__none__') q = q.is('product.category_id', null)
    else if (sp.category) q = q.eq('product.category_id', sp.category)
    return q as any
  })

  const total = (allActiveSales || []).reduce((sum: number, s: any) => sum + s.quantity * Number(s.sale_price), 0)
  const cardTotal = (allActiveSales || []).filter((s: any) => s.payment_method === 'card').reduce((sum: number, s: any) => sum + s.quantity * Number(s.sale_price), 0)
  const cashTotal = (allActiveSales || []).filter((s: any) => s.payment_method !== 'card').reduce((sum: number, s: any) => sum + s.quantity * Number(s.sale_price), 0)

  // Grouped-by-product data
  let groupedProducts: { name: string; sales: number; qty: number; revenue: number; price: number }[] = []
  if (grouped === '1') {
    // Paged like the totals above: a month holds more than PostgREST's 1000-row
    // cap, and this view summed only the first 1000 sales.
    const gs = await fetchAll<any>(() => {
      let gq = supabase
        .from('sales')
        .select('quantity, sale_price, product:products!inner(name, price, category_id)')
        .gte('sale_date', fromDate)
        .lte('sale_date', toDate)
        .eq('voided', false)
        .order('id')
      if (storeIds.length > 0) gq = gq.in('store_id', storeIds)
      if (sp.product) gq = gq.eq('product_id', sp.product)
      if (sp.category === '__none__') gq = gq.is('product.category_id', null)
      else if (sp.category) gq = gq.eq('product.category_id', sp.category)
      return gq as any
    })
    const byName: Record<string, { count: number; qty: number; rev: number; price: number }> = {}
    ;(gs || []).forEach((s: any) => {
      const n = s.product?.name || '?'
      if (!byName[n]) byName[n] = { count: 0, qty: 0, rev: 0, price: Number(s.product?.price) || 0 }
      byName[n].count++
      byName[n].qty += s.quantity
      byName[n].rev += s.quantity * Number(s.sale_price)
    })
    groupedProducts = Object.entries(byName)
      .map(([name, d]) => ({ name, sales: d.count, qty: d.qty, revenue: d.rev, price: d.price }))
      .sort((a, b) => b.revenue - a.revenue)
  }

  // Compute group info: count, short ID, and color index per group
  const groupCounts: Record<string, number> = {}
  const groupMeta: Record<string, { shortId: string; color: string }> = {}
  const groupColors = ['border-l-blue-200 bg-blue-50/30', 'border-l-purple-200 bg-purple-50/30', 'border-l-teal-200 bg-teal-50/30', 'border-l-amber-200 bg-amber-50/30']
  let groupColorIdx = 0
  ;(sales || []).forEach((s: any) => {
    // Units returned by a partial сторно (split_from) are not another product of the sale.
    if (s.sale_group_id && !s.split_from) {
      groupCounts[s.sale_group_id] = (groupCounts[s.sale_group_id] || 0) + 1
      if (!groupMeta[s.sale_group_id]) {
        groupMeta[s.sale_group_id] = {
          shortId: s.sale_group_id.replace(/-/g, '').substring(0, 4),
          color: groupColors[groupColorIdx % groupColors.length],
        }
        groupColorIdx++
      }
    }
  })

  // Track consecutive groups for visual grouping
  let lastGroupId: string | null = null
  const exportParams = new URLSearchParams({ from: fromDate, to: toDate })
  if (sp.store) exportParams.set('store', sp.store)
  if (sp.product) exportParams.set('product', sp.product)
  if (sp.category) exportParams.set('category', sp.category)
  const exportUrl = `/api/sales/export?${exportParams.toString()}`

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Продажби</h1>
        <div className="flex flex-wrap gap-2">
        <a href="/fiscal-reports" className="inline-flex items-center gap-2 rounded-md border bg-white px-4 py-2 text-sm hover:bg-slate-50 transition-colors">
          <ReceiptText className="h-4 w-4" />
          Касови отчети
        </a>
        {cashReport && (
          <a href="/cash-closes" className="inline-flex items-center gap-2 rounded-md border bg-white px-4 py-2 text-sm hover:bg-slate-50 transition-colors">
            <Banknote className="h-4 w-4" />
            Каса по дни
          </a>
        )}
        <a
          href={exportUrl}
          className="inline-flex items-center gap-2 bg-green-600 text-white px-4 py-2 rounded-md text-sm hover:bg-green-700 transition-colors"
        >
          <Download className="h-4 w-4" />
          Експорт в Excel
        </a>
        </div>
      </div>

      <SalesFilters
        fromDate={fromDate}
        toDate={toDate}
        store={sp.store}
        product={sp.product}
        category={sp.category}
        grouped={grouped}
        stores={(stores || []) as { id: string; name: string }[]}
        categories={(categories || []) as { id: string; name: string }[]}
        products={(products || []) as { id: string; name: string }[]}
      />

      {/* Summary: on a phone the total across the top, card and cash side by side under it */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="col-span-2 sm:col-span-1 rounded-lg border bg-white p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Общо продажби</p>
          <p className="text-2xl font-bold tabular-nums">{total.toFixed(2)} €</p>
        </div>
        <div className="rounded-lg border bg-green-50 p-3 sm:p-4">
          <p className="text-sm text-green-700">С карта</p>
          <p className="text-lg sm:text-2xl font-bold text-green-700 tabular-nums">{cardTotal.toFixed(2)} €</p>
        </div>
        <div className="rounded-lg border bg-blue-50 p-3 sm:p-4">
          <p className="text-sm text-blue-700">В брой</p>
          <p className="text-lg sm:text-2xl font-bold text-blue-700 tabular-nums">{cashTotal.toFixed(2)} €</p>
        </div>
      </div>

      {/* Grouped by product */}
      {grouped === '1' && (
        <div>
          {groupedProducts.length === 0 ? (
            <p className="text-muted-foreground py-12 text-center">Няма продажби за избрания период</p>
          ) : (
            <>
            {/* Phone: one card per product (name, then pieces and sum), no sideways table */}
            <div className="sm:hidden rounded-lg border bg-white divide-y">
              {groupedProducts.map(p => (
                <div key={p.name} className="px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-medium leading-snug">{p.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{p.revenue.toFixed(2)} €</span>
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
                    {p.qty} бр. · {p.sales} {p.sales === 1 ? 'продажба' : 'продажби'} · {p.price.toFixed(2)} € бр.
                  </p>
                </div>
              ))}
            </div>
            <div className="hidden sm:block rounded-lg border bg-white overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-left text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="px-4 py-2.5 font-medium">Продукт</th>
                    <th className="px-4 py-2.5 font-medium text-center w-[100px]">Продажби</th>
                    <th className="px-4 py-2.5 font-medium text-center w-[100px]">Количество</th>
                    <th className="px-4 py-2.5 font-medium text-right w-[100px]">Ед. цена</th>
                    <th className="px-4 py-2.5 font-medium text-right w-[120px]">Сума</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedProducts.map((p, i) => (
                    <tr key={p.name} className={`border-b last:border-b-0 ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
                      <td className="px-4 py-2.5 font-medium">{p.name}</td>
                      <td className="px-4 py-2.5 text-center">{p.sales}</td>
                      <td className="px-4 py-2.5 text-center">{p.qty}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{p.price.toFixed(2)} €</td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums">{p.revenue.toFixed(2)} €</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}

      {/* Sales list */}
      {grouped !== '1' && <div>
        {(sales || []).length > 0 && (
          <div className={`hidden lg:grid ${SALE_COLS} gap-4 px-4 pb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground border-l-4 border-l-transparent`}>
            <span>Дата</span><span>Продукт</span><span>Обект</span><span>Продавач</span><span>Плащане</span><span className="text-right">Сума</span><span />
          </div>
        )}
        {(sales || []).map((s: any, i: number) => {
          // Detect group start/change for visual grouping
          const isGroup = s.sale_group_id && groupCounts[s.sale_group_id] > 1
          const groupChanged = isGroup && s.sale_group_id !== lastGroupId
          if (groupChanged) lastGroupId = s.sale_group_id
          if (!isGroup) lastGroupId = null

          const time = sofiaTime(s.created_at)
          const dateStr = sofiaDate(s.sale_date)
          const meta = isGroup ? groupMeta[s.sale_group_id] : null

          return (
            <div key={s.id}>
              {groupChanged && meta && (
                <div className="text-[10px] text-blue-500 font-medium uppercase tracking-wider pt-2 pb-1 border-t border-blue-100 mt-1">
                  Група #{meta.shortId} &middot; {groupCounts[s.sale_group_id]} артикула
                </div>
              )}
              {/* Two lines: what and how much; where, who and when. Fits a phone without squeezing the name. */}
              <div className={`lg:hidden py-2.5 px-3 sm:px-4 bg-white rounded border hover:border-slate-300 transition-colors border-l-4 mb-0.5 ${s.voided ? 'opacity-60' : ''} ${meta?.color || ''} ${isGroup ? '' : 'border-l-transparent'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className={`font-medium ${s.voided ? 'line-through' : ''}`}>{s.product?.name}</span>
                    <span className="text-slate-400 ml-1 whitespace-nowrap">&times;{s.quantity}</span>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums">{(s.quantity * Number(s.sale_price)).toFixed(2)} €</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  <span>{s.store?.name} · {s.seller?.display_name}</span>
                  {s.voided && (
                    <span className="text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-medium">сторнирана</span>
                  )}
                  {isGroup && (
                    <span className="text-[10px] bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded font-medium">група</span>
                  )}
                  {s.payment_method && (
                    <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">
                      {s.payment_method === 'cash' ? 'Кеш' : s.payment_method === 'card' ? 'Карта' : 'Превод'}
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-2 text-xs tabular-nums">
                    {dateStr} {time}
                    {s.sale_group_id && withReceipt.has(s.sale_group_id) && <ReceiptButton saleGroupId={s.sale_group_id} />}
                    {!s.voided && <VoidSaleButton saleId={s.id} quantity={s.quantity} price={Number(s.sale_price)} name={s.product?.name} />}
                  </span>
                </div>
              </div>
              {/* Wide screen: one line per sale, in columns, like a table. */}
              <div className={`hidden lg:grid ${SALE_COLS} items-center gap-4 py-2 px-4 bg-white rounded border hover:border-slate-300 transition-colors border-l-4 mb-0.5 text-sm ${s.voided ? 'opacity-60' : ''} ${meta?.color || ''} ${isGroup ? '' : 'border-l-transparent'}`}>
                <span className="text-xs tabular-nums text-muted-foreground">{dateStr} {time}</span>
                <div className="min-w-0 truncate">
                  <span className={`font-medium ${s.voided ? 'line-through' : ''}`}>{s.product?.name}</span>
                  <span className="text-slate-400 ml-1">&times;{s.quantity}</span>
                  {s.voided && <span className="ml-2 text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-medium">сторнирана</span>}
                </div>
                <span className="truncate">{s.store?.name}</span>
                <span className="truncate text-muted-foreground">{s.seller?.display_name}</span>
                <span className="text-muted-foreground">{s.payment_method === 'cash' ? 'Кеш' : s.payment_method === 'card' ? 'Карта' : s.payment_method ? 'Превод' : '—'}</span>
                <span className="text-right font-semibold tabular-nums">{(s.quantity * Number(s.sale_price)).toFixed(2)} €</span>
                <span className="flex items-center justify-end gap-1">
                  {s.sale_group_id && withReceipt.has(s.sale_group_id) && <ReceiptButton saleGroupId={s.sale_group_id} />}
                  {!s.voided && <VoidSaleButton saleId={s.id} quantity={s.quantity} price={Number(s.sale_price)} name={s.product?.name} />}
                </span>
              </div>
            </div>
          )
        })}
        {(!sales || sales.length === 0) && (
          <p className="text-muted-foreground py-12 text-center">Няма продажби за избрания период</p>
        )}
      </div>}

      {/* Pagination */}
      {grouped !== '1' && totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <p className="text-sm text-muted-foreground">
            Страница {page} от {totalPages} (общо {totalCount})
          </p>
          <div className="flex gap-2">
            {hasPrev && (
              <a
                href={`/sales?${buildPageUrl(sp, page - 1)}`}
                className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50 transition-colors"
              >
                ← Назад
              </a>
            )}
            {hasMore && (
              <a
                href={`/sales?${buildPageUrl(sp, page + 1)}`}
                className="px-4 py-2.5 rounded border bg-white text-sm hover:bg-slate-50 transition-colors"
              >
                Напред →
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
