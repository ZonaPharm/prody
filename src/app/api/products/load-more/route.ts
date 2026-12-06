import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/auth'
import { getProducts } from '@/lib/db/products'
import { CATALOG_BATCH_SELECT, catalogStock } from '@/lib/products/catalog-stock'
import { withoutDeliveryLot } from '@/lib/products/lots'

export async function GET(req: NextRequest) {
  await requireAdmin()

  const { searchParams } = new URL(req.url)
  const limit = parseInt(searchParams.get('limit') || '50')
  const offset = parseInt(searchParams.get('offset') || '0')
  const search = searchParams.get('search') || undefined
  const status = searchParams.get('status') || undefined
  const sort = searchParams.get('sort') || undefined
  const category = searchParams.get('category') || undefined
  const store = searchParams.get('store') || undefined
  const hasImages = searchParams.get('hasImages') || undefined
  const wp = searchParams.get('wp') || undefined

  const products = await getProducts({
    search, status, sort, hasImages, wp,
    categoryId: category,
    storeId: store,
    limit, offset,
  })

  // Load stock for this batch of products only (50 at a time, not 488!)
  const supabase = await createServerSupabaseClient()
  const productIds = (products || []).map((p: any) => p.id)
  const { data: storeBatches } = productIds.length > 0
    ? await (supabase.from('stock_batches') as any)
        .select(CATALOG_BATCH_SELECT)
        .in('product_id', productIds)
        .order('store(name)')
    : { data: [] }

  // Each store's count, and the lots still in stock with their expiry date.
  const { stock: stockMap, lots: lotsMap } = catalogStock(storeBatches || [], Object.fromEntries((products || []).map((p: any) => [p.id, withoutDeliveryLot(p)])))

  const productsWithStock = products.map((p: any) => ({
    ...p,
    store_stock: stockMap[p.id] || [],
    lots: lotsMap[p.id] || [],
  }))

  return NextResponse.json({ products: productsWithStock, hasMore: products.length >= limit })
}
