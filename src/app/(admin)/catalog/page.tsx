// Catalog page with infinite scroll (PAGE_SIZE=50)
export const dynamic = 'force-dynamic'

import { requireAdmin } from '@/lib/auth'
import { getProducts } from '@/lib/db/products'
import { CATALOG_BATCH_SELECT, catalogStock } from '@/lib/products/catalog-stock'
import { withoutDeliveryLot } from '@/lib/products/lots'
import { getCategories } from '@/lib/db/categories'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { Plus, ScanBarcode, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Suspense } from 'react'
import ProductSearch from '@/components/products/product-search'
import CatalogInfiniteGrid from '@/components/products/catalog-infinite-grid'
import { ExportButton } from '@/components/products/export-button'

const PAGE_SIZE = 50

interface PageProps {
  searchParams: Promise<{ search?: string; status?: string; sort?: string; hasImages?: string; category?: string; store?: string; wp?: string }>
}

export default async function CatalogPage({ searchParams }: PageProps) {
  await requireAdmin()

  const params = await searchParams
  const [products, categories, stores] = await Promise.all([
    getProducts({ search: params.search, status: params.status, sort: params.sort, hasImages: params.hasImages, categoryId: params.category, storeId: params.store, wp: params.wp, limit: PAGE_SIZE, offset: 0 }),
    getCategories(),
    (await createServerSupabaseClient()).from('stores').select('id, name').eq('is_active', true).order('name').then(r => r.data || []),
  ])

  // Load stock for initial batch only (50 products, not all 488!)
  const supabase = await createServerSupabaseClient()
  const productIds = (products || []).map((p: any) => p.id)
  const { data: storeBatches } = productIds.length > 0 ? await (supabase.from('stock_batches') as any)
    .select(CATALOG_BATCH_SELECT)
    .in('product_id', productIds)
    .order('store(name)')
    : { data: [] }

  // Each store's count, and the lots still in stock with their expiry date.
  const { stock: stockMap, lots: lotsMap } = catalogStock(storeBatches || [], Object.fromEntries((products || []).map((p: any) => [p.id, withoutDeliveryLot(p)])))

  const productsWithStock = (products || []).map((p: any) => ({
    ...p,
    store_stock: stockMap[p.id] || [],
    lots: lotsMap[p.id] || [],
  }))

  const filterParams: Record<string, string> = {}
  if (params.search) filterParams.search = params.search
  if (params.status) filterParams.status = params.status
  if (params.sort) filterParams.sort = params.sort
  if (params.category) filterParams.category = params.category
  if (params.store) filterParams.store = params.store
  if (params.hasImages) filterParams.hasImages = params.hasImages
  if (params.wp) filterParams.wp = params.wp

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Каталог</h1>
        </div>
        <div className="flex items-center gap-2">
          <Suspense>
            <ExportButton />
          </Suspense>
          {/* Small products without a label: the card the seller scans them from. */}
          <Button asChild variant="outline" title="Карта на касата: баркодовете на малките продукти">
            <a href="/print/barcode-card" target="_blank" rel="noopener">
              <ScanBarcode className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Карта на касата</span>
            </a>
          </Button>
          {/* „Смени на цени“: who changed which price, what happens with the stickers. */}
          <Button asChild variant="outline" title="Смени на цени: етикети, одобрение, бройки със стара цена">
            <Link href="/price-changes">
              <Tag className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Смени на цени</span>
            </Link>
          </Button>
          <Button asChild>
            <Link href="/catalog/new">
              <Plus className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Добави продукт</span>
              <span className="sm:hidden">Нов</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="sticky top-14 lg:top-0 z-20 -mx-4 lg:-mx-6 px-4 lg:px-6 py-3 bg-slate-50/95 backdrop-blur-sm">
        <Suspense fallback={<div className="h-10 bg-muted animate-pulse rounded-md" />}>
          <ProductSearch categories={categories as { id: string; name: string }[]} stores={stores as { id: string; name: string }[]} />
        </Suspense>
      </div>

      {productsWithStock.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-muted-foreground">Няма намерени продукти</p>
        </div>
      ) : (
        <CatalogInfiniteGrid
          initialProducts={productsWithStock}
          filters={filterParams}
          hasMore={products.length >= PAGE_SIZE}
        />
      )}
    </div>
  )
}
