import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/deliveries/api'
import { priceGate } from '@/lib/price-changes/api'
import { isMissingPriceChanges } from '@/lib/price-changes/data'

export const dynamic = 'force-dynamic'

/**
 * The old prices the till still charges in a store („До изчерпване“): one row per
 * product with old units left there. Empty for almost every store.
 */
export async function GET(request: Request) {
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  const store = new URL(request.url).searchParams.get('store')
  if (!store || !isUuid(store)) return NextResponse.json({ prices: [] })
  const { data, error } = await gate.admin.rpc('store_prices', { p_store: store })
  if (error) {
    if (!isMissingPriceChanges(error)) console.error('price-changes/till-prices', JSON.stringify(error))
    return NextResponse.json({ prices: [] })
  }
  return NextResponse.json({
    prices: (data ?? []).map((r: { product_id: string; price: number | string; units_left: number }) => ({
      productId: r.product_id, price: Number(r.price), left: r.units_left,
    })),
  })
}
