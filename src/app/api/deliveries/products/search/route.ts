import { NextResponse } from 'next/server'
import { deliveriesGate } from '@/lib/deliveries/api'
import { PRODUCT_COLUMNS, loadSuggestions, searchPattern, toDeliveryProducts } from '@/lib/deliveries/products'
import { selectWithLabelKind } from '@/lib/deliveries/label-kind-compat'
import { exactCodeFilter } from '@/lib/barcodes/lookup'

/**
 * Product search for a delivery line: by name or SKU, active and inactive
 * (a delivery can bring back a product that was switched off), with the
 * supplier and cost to fill in.
 *
 * ?code=… is a scan: only the product with exactly that barcode (factory or
 * internal), never one whose name or code merely contains the digits.
 */
export async function GET(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true })
  if (!gate.ok) return gate.response

  const params = new URL(request.url).searchParams
  const code = params.get('code')
  const q = params.get('q') ?? ''
  const pattern = code == null ? searchPattern(q) : null
  const filter = code != null ? exactCodeFilter(code) : pattern && `name.ilike.${pattern},sku.ilike.${pattern},barcode.ilike.${pattern},internal_barcode.ilike.${pattern}`
  if (!filter) return NextResponse.json([])

  const { data, error } = await selectWithLabelKind<any[] | null>(PRODUCT_COLUMNS, cols =>
    (gate.supabase.from('products') as any)
      .select(cols)
      .or(filter)
      .order('status', { ascending: true })
      .order('name')
      .limit(15),
  )
  if (error) return NextResponse.json({ error: (error as { message?: string }).message }, { status: 500 })

  const products = data ?? []
  const { lastLines, suppliers } = await loadSuggestions(gate.supabase, products.map((p: { id: string }) => p.id))
  return NextResponse.json(toDeliveryProducts(products, lastLines, suppliers))
}
