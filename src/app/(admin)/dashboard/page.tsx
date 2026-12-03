import { requireAdmin } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Package2, ShoppingBag, AlertTriangle, TrendingUp } from 'lucide-react'
import Link from 'next/link'
import { TopProductsChart } from './charts'
import { TurnoverSection } from '@/components/reports/turnover-section'
import { sofiaToday } from '@/lib/date-utils'
import { fetchAll } from '@/lib/fetch-all'
import { Note, PageHeader } from '@/components/ui/text'
import { canSeeFigures } from '@/lib/reports/figures-access'

export default async function DashboardPage() {
  const user = await requireAdmin()
  const supabase = await createServerSupabaseClient()
  // Computed sales figures (Днес, Месец, the turnover charts, top products):
  // the CEO, and admins only while the CEO lets them (Владимир, 2026-12-02).
  const figures = await canSeeFigures(user)
  const none = Promise.resolve({ data: [] as any[] })

  const today = sofiaToday()
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0]

  // Every sales total here pages through the whole period. A plain select is
  // capped at 1000 rows by PostgREST, and 30 days hold more than that (1468
  // sales on 9 November 2026), so the month, top products and per-store
  // figures were summed from about two thirds of the sales.
  const salesSince = async (from: string, columns: string) => ({
    data: await fetchAll<any>(() => (supabase.from('sales') as any)
      .select(columns)
      .gte('sale_date', from)
      .eq('voided', false)
      .order('id')),
  })

  const [
    { count: totalProducts },
    { count: activeProducts },
    { count: inactiveOrdered },
    { count: lowStockCount },
    { data: todaySales },
    { data: monthSales },
    { data: topProducts },
  ] = await Promise.all([
    supabase.from('products').select('*', { count: 'exact', head: true }),
    supabase.from('products').select('*', { count: 'exact', head: true }).eq('status', 'active'),
    supabase.from('products').select('*', { count: 'exact', head: true }).eq('status', 'inactive').eq('inactive_reason', 'ordered'),
    supabase.from('products').select('*', { count: 'exact', head: true }).eq('status', 'active').lte('quantity_on_hand', 5),
    figures ? salesSince(today, 'quantity, sale_price') : none,
    figures ? salesSince(monthAgo, 'quantity, sale_price, sale_date') : none,
    figures ? salesSince(monthAgo, 'quantity, sale_price, product:products(name)') : none,
  ])

  const sumReducer = (sum: number, s: any) => sum + s.quantity * Number(s.sale_price)
  const todayTotal = (todaySales || []).reduce(sumReducer, 0)
  const monthTotal = (monthSales || []).reduce(sumReducer, 0)
  const todayCount = (todaySales || []).length

  // Top products
  const productMap: Record<string, number> = {}
  ;(topProducts || []).forEach((s: any) => {
    const name = Array.isArray(s.product) ? (s.product[0]?.name || '—') : (s.product?.name || '—')
    productMap[name] = (productMap[name] || 0) + s.quantity * Number(s.sale_price)
  })
  const topProductsData = Object.entries(productMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 }))

  return (
    <div className="space-y-6">
      <PageHeader title="Табло" />

      {/* KPI Cards */}
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${figures ? 'lg:grid-cols-4' : ''}`}>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Продукти</CardTitle>
            <Package2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalProducts ?? 0}</div>
            <p className="text-xs text-muted-foreground">{activeProducts ?? 0} активни, {inactiveOrdered ?? 0} поръчани</p>
          </CardContent>
        </Card>

        {figures && <>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Днес</CardTitle>
            <ShoppingBag className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{todayTotal.toFixed(0)} €</div>
            <p className="text-xs text-muted-foreground">{todayCount} продажби</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Месец</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{monthTotal.toFixed(0)} €</div>
            <p className="text-xs text-muted-foreground">последните 30 дни</p>
          </CardContent>
        </Card>
        </>}

        <Card className="border-amber-200">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Ниски наличности</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600">{lowStockCount ?? 0}</div>
            <Link href={figures ? '/reports' : '/deliveries/low-stock'} className="text-xs text-blue-600 hover:underline">Виж кои</Link>
          </CardContent>
        </Card>

      </div>

      {!figures && <Note>Сметнатите продажби (оборот, графики, топ продукти) вижда само управителят (CEO).</Note>}

      {/* How each store moves: days, weeks, months, with links to the sales */}
      {figures && <TurnoverSection />}

      {figures && <Card>
        <CardHeader>
          <CardTitle className="text-base">Топ продукти (30 дни)</CardTitle>
        </CardHeader>
        <CardContent>
          {topProductsData.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">Няма продажби за периода</p>
          ) : (
            <TopProductsChart data={topProductsData} />
          )}
        </CardContent>
      </Card>}
    </div>
  )
}
