import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildExportWorkbook } from '@/lib/export-reports'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { canSeeFigures } from '@/lib/reports/figures-access'
import { logAction } from '@/lib/audit'

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role, roles').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json()
  const { type, from, to, store_id } = body

  if (!type || !from || !to) {
    return NextResponse.json({ error: 'Липсват задължителни полета' }, { status: 400 })
  }
  // Sums by store or by product are computed figures: CEO, or admins while the
  // CEO allows it. Every sale as a row ('detail') stays for every admin.
  if (type !== 'detail' && !(await canSeeFigures(profile))) {
    return NextResponse.json({ error: 'Само за CEO' }, { status: 403 })
  }

  const admin = createAdminClient()

  const fetchSales = async (q: { from: string; to: string; store_id?: string | null }) => {
    // Rebuilt per page: fetchAll re-invokes this to walk past PostgREST's
    // 1000-row cap, so the filters have to be reapplied each time.
    const data = await fetchAll<any>(() => {
      let query = (admin.from('sales') as any)
        .select('quantity, sale_price, sale_date, payment_method, product_id, product:products(name), store:stores(name), seller:users!sales_sold_by_fkey(display_name)')
        .gte('sale_date', q.from)
        .lte('sale_date', q.to)
        .eq('voided', false)
        .order('sale_date', { ascending: false })
        .order('id')
      if (q.store_id) query = query.eq('store_id', q.store_id)
      return query
    })

    // Fetch categories separately (category is nested under products)
    const productIds = [...new Set((data || []).map((s: any) => s.product_id))]
    const prods = await fetchByIds<any>(
      ids => (admin.from('products') as any).select('id, category:categories(name)').in('id', ids),
      productIds as string[],
    )
    const catMap: Record<string, string> = {}
    ;(prods || []).forEach((p: any) => {
      const catName = Array.isArray(p.category) ? p.category[0]?.name : p.category?.name
      if (catName) catMap[p.id] = catName
    })

    return (data || []).map((s: any) => ({
      quantity: s.quantity,
      sale_price: s.sale_price,
      sale_date: s.sale_date,
      payment_method: s.payment_method,
      product_name: Array.isArray(s.product) ? s.product[0]?.name : s.product?.name,
      store_name: Array.isArray(s.store) ? s.store[0]?.name : s.store?.name,
      category_name: catMap[s.product_id] || '—',
      seller_name: Array.isArray(s.seller) ? s.seller[0]?.display_name : s.seller?.display_name,
    }))
  }

  try {
    const buffer = await buildExportWorkbook({ type, from, to, store_id: store_id || null }, fetchSales)
    await logAction({ action: 'report_exported', userId: user.id, details: `${type}: ${from} – ${to}`, metadata: store_id ? { store_id } : undefined })
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${type}-report-${from}-${to}.xlsx"`,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Export failed' }, { status: 500 })
  }
}
