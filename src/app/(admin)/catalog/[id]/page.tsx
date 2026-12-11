export const dynamic = 'force-dynamic'

import { requireAdmin } from '@/lib/auth'
import { getProduct } from '@/lib/db/products'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { notFound, redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import Link from 'next/link'
import { Printer, Pencil, Package, ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getImageSrc } from '@/lib/images'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { STATUS_LABELS, STATUS_VARIANTS } from '@/lib/constants'
import { logAction } from '@/lib/audit'
import { ProductInventoryTab } from '@/components/inventory/product-inventory-tab'
import { PushToWpButton } from '@/components/products/push-to-wp-button'
import { ProductMoreMenu } from '@/components/products/product-more-menu'
import { Meta, Note, PageHeader } from '@/components/ui/text'
import { DELETE_REFS, deleteBlockedReason, type DeleteRefTable } from '@/lib/products/delete-check'
import { listBg, siteMissing } from '@/lib/products/site-ready'
import { LabelPreviewPanel } from '@/components/products/label-settings'
import { productLabelFace } from '@/lib/labels/product-face'
import { labelOptionsOf } from '@/lib/labels/options'
import { labelKindOf } from '@/lib/label-kind'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { getProductDeliveries, type ProductDeliveryLine } from '@/lib/deliveries/queries'
import { DeliveriesList, LatestDelivery } from '@/components/deliveries/product-deliveries'
import { LotsInStock } from '@/components/products/lots-in-stock'
import { batchLot, hasDeliveryLine, lotsInStock, withoutDeliveryLot } from '@/lib/products/lots'
import { LotEdit } from '@/components/deliveries/lot-edit'
import { sofiaToday } from '@/lib/date-utils'
import { unitsByStore } from '@/lib/products/clear-stock'
import { ClearStockPanel } from '@/components/products/clear-stock-panel'

interface PageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ restock?: string; qty?: string; cost?: string; tab?: string; error?: string; clear?: string }>
}

export default async function ProductDetailPage({ params, searchParams }: PageProps) {
  const user = await requireAdmin()

  const { id } = await params
  const sp = await searchParams
  const product = await getProduct(id)

  if (!product) notFound()

  const supabase = await createServerSupabaseClient()

  // Fetch stock per store for this product
  const { data: productBatches } = await (supabase.from('stock_batches') as any)
    .select('quantity_remaining, store_id, store:stores(name), item:delivery_items(lot_number, expiry_date)')
    .eq('product_id', id)

  const storeStockMap: Record<string, number> = {}
  ;(productBatches || []).forEach((b: any) => {
    const name = b.store?.name || (Array.isArray(b.store) ? b.store[0]?.name : '—')
    storeStockMap[name] = (storeStockMap[name] || 0) + b.quantity_remaining
  })
  // Партида и срок: the lots still in stock, soonest expiry first (none typed in: nothing shows).
  // Stock without a delivery line (from before the deliveries) takes the product's own values.
  const oldStockLot = withoutDeliveryLot(product as any)
  const batchStore = (b: any) => b.store?.name || (Array.isArray(b.store) ? b.store[0]?.name : '—')
  const lots = lotsInStock((productBatches || []).map((b: any) => ({
    quantity_remaining: b.quantity_remaining,
    store_name: batchStore(b),
    ...batchLot(b.item, oldStockLot),
  })))
  // Units without a delivery line, per store: their партида и срок is set on the product.
  const oldStock = new Map<string, number>()
  for (const b of (productBatches || []) as any[]) {
    if (b.quantity_remaining > 0 && !hasDeliveryLine(b.item)) oldStock.set(batchStore(b), (oldStock.get(batchStore(b)) ?? 0) + b.quantity_remaining)
  }
  const oldStockQty = [...oldStock.values()].reduce((s, q) => s + q, 0)
  // Units per store, for „Първо разчистете наличността“ (inactive or about to be).
  const batchStoreNames = new Map<string, string>(((productBatches || []) as any[]).map(b => [b.store_id, batchStore(b)]))
  const unitsHere = unitsByStore((productBatches || []) as any[], batchStoreNames)
  const unitsTotal = unitsHere.reduce((s, u) => s + u.qty, 0)

  const { data: stores } = await (supabase.from('stores') as any)
    .select('id, name, is_warehouse')
    .eq('is_active', true)
    .order('name')

  // "Доставки": where each recent lot of this product is now (received, labelled,
  // waiting for a trip, on the way, accepted). Only where the Deliveries menu is on.
  // The page shows the latest one; all of them are in the "Доставки" tab.
  const deliveriesOn = deliveriesEnabledFor(user.email)
  const deliveryLines: ProductDeliveryLine[] = deliveriesOn
    ? await getProductDeliveries(supabase, id, 50).catch(() => [])
    : []
  const storeNames = new Map<string, string>(((stores || []) as any[]).map(s => [s.id, s.name]))
  const warehouseName = ((stores || []) as any[]).find(s => s.is_warehouse)?.name ?? 'Офис'
  const storeName = (sid: string) => storeNames.get(sid) ?? '?'
  const initialTab = sp.tab === 'deliveries' || sp.tab === 'movements' ? sp.tab : 'stock'

  const statusColors = STATUS_VARIANTS[product.status] || STATUS_VARIANTS.inactive
  const statusLabel = STATUS_LABELS[product.status] || product.status

  const images = Array.isArray(product.images) ? product.images : []
  const primaryImage = images.find((img: any) => img.is_primary) || images[0]
  const extraImages = images.filter((img: any) => img !== primaryImage)

  const wpTitle: string | null = (product as any).wp_title ?? null
  const wpProductId: number | null = (product as any).wp_product_id ?? null
  const wpSyncedAt: string | null = (product as any).wp_synced_at ?? null
  const forSite = siteMissing({ wp_title: wpTitle })
  // The label as it prints (the same preview as in the „Етикет“ tab).
  const labelOptions = labelOptionsOf((product as any).label_options)
  const labelFace = productLabelFace(product as any, labelOptions)
  const labelKind = labelKindOf(product as any)

  async function deleteProduct(formData: FormData) {
    'use server'
    await requireAdmin()
    const productId = formData.get('id') as string
    const supabase = await createServerSupabaseClient()
    const back = (msg: string) => redirect(`/catalog/${productId}?error=${encodeURIComponent(msg)}`)

    // Check first, delete after: a product with sales, requests, deliveries…
    // stays, and nothing of it is touched (see src/lib/products/delete-check.ts).
    // Counted with the service key, so no access rule can hide a row and let
    // the delete start on a product that cannot go.
    const admin = createAdminClient()
    const counts: Partial<Record<DeleteRefTable, number>> = {}
    for (const ref of DELETE_REFS) {
      const { count, error } = await (admin.from(ref.table) as any)
        .select('*', { count: 'exact', head: true })
        .eq('product_id', productId)
      if (error) back('Не можах да проверя дали продуктът се ползва. Нищо не е изтрито. Опитайте пак.')
      counts[ref.table] = count ?? 0
    }
    const blocked = deleteBlockedReason(counts)
    if (blocked) back(blocked)
    // Units still in a store are moved or written off first, with a reason; the
    // database refuses too (migration 20270106_product_stock_guard). Checked
    // before anything is deleted, so the movements stay with the units.
    const { count: withStock, error: stockErr } = await (admin.from('stock_batches') as any)
      .select('id', { count: 'exact', head: true })
      .eq('product_id', productId)
      .gt('quantity_remaining', 0)
    if (stockErr) back('Не можах да проверя наличността. Нищо не е изтрито. Опитайте пак.')
    if ((withStock ?? 0) > 0) redirect(`/catalog/${productId}?clear=1`)

    // Clean up inventory records first (FK constraints)
    await (supabase.from('stock_movements') as any).delete().eq('product_id', productId)
    await (supabase.from('stock_batches') as any).delete().eq('product_id', productId)
    await (supabase.from('product_images') as any).delete().eq('product_id', productId)
    await (supabase.from('labels') as any).delete().eq('product_id', productId)

    const { error: deleteError } = await supabase.from('products').delete().eq('id', productId)
    if (deleteError) back(`Продуктът не се изтри: ${deleteError.message || 'грешка'}`)
    await logAction({ action: 'delete_product', entityType: 'product', entityId: productId, details: product?.name || productId })
    revalidatePath('/catalog')
    redirect('/catalog')
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/catalog">
            <ArrowLeft className="mr-1 h-4 w-4" />
            Назад
          </Link>
        </Button>
        <ProductMoreMenu productId={product.id} productName={product.name} deleteAction={deleteProduct} stockUnits={unitsTotal} />
      </div>

      {sp.error && <Note tone="danger">{sp.error}</Note>}
      <ClearStockPanel
        key={sp.clear === '1' ? 'clear' : 'page'}
        productId={product.id}
        productName={product.name}
        status={product.status}
        units={unitsHere}
        initialOpen={sp.clear === '1'}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeader title={product.name} intro={product.category?.name || 'Без категория'} />
        {/* Phone: „Редактирай“ across the screen, „Етикет“ and „Към сайта“ half each
            below it. Wider screens: one row on the right. */}
        <div className="flex w-full flex-col gap-1 sm:w-auto sm:items-end">
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Button className="col-span-2 sm:order-last" asChild>
              <Link href={`/catalog/${product.id}/edit`}>
                <Pencil className="mr-2 h-4 w-4" />
                Редактирай
              </Link>
            </Button>
            <Button variant="outline" asChild>
              {/* The same A4 sheets as "Етикетиране", for this product; printing marks nothing. */}
              <Link href={`/print/labels?product=${product.id}`} target="_blank">
                <Printer className="mr-2 h-4 w-4" />
                Етикет
              </Link>
            </Button>
            <PushToWpButton productId={product.id} wpTitle={wpTitle} wpProductId={wpProductId} />
          </div>
          <Meta className="sm:text-right">
            {forSite.length > 0
              ? `За сайта липсва ${listBg(forSite)}.`
              : wpSyncedAt
                ? `В сайта от ${new Date(wpSyncedAt).toLocaleDateString('bg-BG')}`
                : 'Още не е в сайта.'}
          </Meta>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)] gap-6">
        {/* Images. Phone: a small photo with price, stock and status next to it,
            so they show without scrolling; the details card has the rest. */}
        <div className="space-y-4">
          <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-start gap-4 sm:grid-cols-[11rem_minmax(0,1fr)] lg:block">
            <div className={`aspect-square ${primaryImage ? 'border bg-white' : 'bg-slate-100'} rounded-lg flex items-center justify-center overflow-hidden`}>
              {primaryImage ? (
                <img
                  src={getImageSrc(primaryImage.url)}
                  alt={product.name}
                  className="w-full h-full object-contain lg:object-cover"
                />
              ) : (
                <div className="flex flex-col items-center text-slate-400">
                  <Package className="h-8 w-8 lg:h-16 lg:w-16 mb-1 lg:mb-2" />
                  <span className="text-xs lg:text-sm">Няма снимка</span>
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-1.5 lg:hidden">
              <p className="text-2xl font-bold text-slate-900">
                {product.price != null ? `${Number(product.price).toFixed(2)} €` : 'Без цена'}
              </p>
              <p className="text-sm text-slate-700">
                Наличност: <strong className="text-slate-900">{product.quantity_on_hand}</strong> бр.
              </p>
              <Badge variant="secondary" className={`${statusColors.bg} ${statusColors.text} ${statusColors.border} border`}>{statusLabel}</Badge>
            </div>
          </div>
          {extraImages.length > 0 && (
            <div className="hidden sm:grid grid-cols-6 lg:grid-cols-4 gap-2">
              {extraImages.map((img: any) => (
                <div
                  key={img.id}
                  className="aspect-square bg-slate-100 rounded-md overflow-hidden"
                >
                  <img
                    src={getImageSrc(img.url)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Details + Description merged */}
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Детайли</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Computer: category, status and the label on the right, the numbers on the
                  left. Phone and tablet: one column, the label after the numbers. */}
              <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_auto]">
                <div className="grid grid-cols-2 content-start gap-4 lg:grid-cols-3 xl:grid-cols-2">
                  <div className="hidden lg:block">
                    <p className="text-sm text-muted-foreground">Цена</p>
                    <p className="font-medium">
                      {product.price != null ? `${Number(product.price).toFixed(2)} €` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Доставна цена</p>
                    <p className="font-medium">
                      {product.cost_price != null ? `${Number(product.cost_price).toFixed(2)} €` : '—'}
                    </p>
                  </div>
                  <div className="hidden lg:block">
                    <p className="text-sm text-muted-foreground">Наличност</p>
                    <p className="font-medium">{product.quantity_on_hand}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Мин. к-во</p>
                    <p className="font-medium">{(product as any).min_quantity ?? 5}</p>
                  </div>
                  {Object.keys(storeStockMap).length > 0 && (
                    <div className="col-span-full">
                      <p className="text-sm text-muted-foreground mb-2">Наличности по обекти</p>
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(storeStockMap)
                          .sort(([, a], [, b]) => b - a)
                          .map(([name, qty]) => (
                            <span key={name} className={`text-xs px-2 py-1 rounded-full ${
                              qty === 0 ? 'bg-red-100 text-red-700' :
                              qty <= ((product as any).min_quantity ?? 5) ? 'bg-amber-100 text-amber-700' :
                              'bg-green-100 text-green-700'
                            }`}>
                              {name}: <strong>{qty}</strong>
                            </span>
                          ))}
                      </div>
                    </div>
                  )}
                  {(lots.length > 0 || oldStockQty > 0) && (
                    <div className="col-span-full space-y-2">
                      <p className="text-sm text-muted-foreground">Партиди и срок на годност</p>
                      <LotsInStock lots={lots} today={sofiaToday()} />
                      {oldStockQty > 0 && (
                        <div className="rounded-md border border-dashed px-3 py-2 text-sm">
                          <p>
                            <span className="font-medium">Наличност без доставка: {oldStockQty} бр.</span>{' '}
                            <span className="text-xs text-muted-foreground">({[...oldStock].map(([n, q]) => `${n} ${q}`).join(', ')})</span>
                          </p>
                          <LotEdit
                            url={`/api/products/${product.id}/lot`}
                            lot={oldStockLot.lot_number}
                            expiry={oldStockLot.expiry_date}
                            scope={`Важи за ${oldStockQty} бр. отпреди доставките, във всички обекти. Стоката от доставка има своя партида при доставката.`}
                          />
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <p className="text-sm text-muted-foreground">Източник</p>
                    <p className="font-medium">{product.source || '—'}</p>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="hidden lg:grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-sm text-muted-foreground">Категория</p>
                      <p className="font-medium">{product.category?.name || '—'}</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Статус</p>
                      <Badge variant="secondary" className={`mt-0.5 ${statusColors.bg} ${statusColors.text} ${statusColors.border} border`}>{statusLabel}</Badge>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <LabelPreviewPanel face={labelFace} kind={labelKind} options={labelOptions} />
                    <Link href={`/catalog/${product.id}/edit?tab=label`} className="inline-block text-xs text-sky-700 hover:underline">
                      Промени етикета
                    </Link>
                  </div>
                </div>
              </div>
              {product.description && (
                <div className="border-t pt-4">
                  <p className="text-sm font-medium mb-1">Описание</p>
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                    {product.description}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {deliveryLines.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">Последна доставка: къде е стоката</CardTitle>
              </CardHeader>
              <CardContent>
                <LatestDelivery
                  line={deliveryLines[0]}
                  total={deliveryLines.length}
                  allHref={`/catalog/${product.id}?tab=deliveries#product-stock`}
                  storeName={storeName}
                  warehouseName={warehouseName}
                />
              </CardContent>
            </Card>
          )}

        </div>
      </div>

      {/* Inventory section */}
      <div className="mt-6">
        <ProductInventoryTab
          productId={product.id}
          productName={product.name}
          stores={(stores || []) as any}
          autoRestock={sp.restock === '1'}
          initialQty={sp.qty ? parseInt(sp.qty) : undefined}
          initialCost={sp.cost ? parseFloat(sp.cost) : undefined}
          initialTab={initialTab}
          deliveries={deliveriesOn ? {
            count: deliveryLines.length,
            node: <DeliveriesList lines={deliveryLines} storeName={storeName} warehouseName={warehouseName} />,
          } : undefined}
        />
      </div>
    </div>
  )
}
