import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { sofiaDayEndIso, sofiaDayStartIso } from '@/lib/date-ranges'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { rangeError, type Range } from '@/lib/ceo/period'
import { isExternalStorage } from '@/lib/stores/kind'
import { buildExternalStorage, type ExtBatch, type ExtDispatch, type ExtMovement } from '@/lib/ceo/external-storage'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ceo/external-storage?from=&to= — CEO only. Each външен склад
 * (Телекомплект): what is there now at purchase price, what came in and went out
 * in the period of „Развитие“, and what was written out to clients.
 * No external store (or before 20261225_external_storage): stores is [].
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const range: Range = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  const bad = rangeError(range, sofiaToday())
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })
  const admin = createAdminClient() as any

  // '*': is_external_storage may not be in the database yet.
  const { data: storeRows, error: storesError } = await admin.from('stores').select('*').eq('is_active', true).order('name')
  if (storesError) return NextResponse.json({ error: storesError.message }, { status: 500 })
  const stores = ((storeRows ?? []) as { id: string; name: string; is_external_storage?: boolean }[]).filter(isExternalStorage)
  if (stores.length === 0) return NextResponse.json({ range, stores: [], productNames: {} })
  const ids = stores.map(s => s.id)
  const start = sofiaDayStartIso(range.from)
  const end = sofiaDayEndIso(range.to)

  try {
    const [batches, movements, dispatches] = await Promise.all([
      fetchAll<ExtBatch>(() => admin.from('stock_batches')
        .select('id, store_id, product_id, quantity_remaining, unit_cost')
        .in('store_id', ids).gt('quantity_remaining', 0).order('id')),
      fetchAll<ExtMovement>(() => admin.from('stock_movements')
        .select('id, store_id, type, quantity')
        .in('store_id', ids).gte('created_at', start).lte('created_at', end).order('id')),
      // Before 20261226_client_dispatch the table is not there: no dispatches.
      fetchAll<ExtDispatch>(() => admin.from('client_dispatches')
        .select('id, store_id, client_name, units, cancelled_at, lines:client_dispatch_lines(qty, unit_price)')
        .in('store_id', ids).gte('created_at', start).lte('created_at', end).order('id'))
        .catch(e => { if (isMissingDbObject(e)) return [] as ExtDispatch[]; throw e }),
    ])
    const cards = buildExternalStorage({ stores, batches, movements, dispatches })
    const productIds = [...new Set(cards.flatMap(c => c.top.map(t => t.productId)))]
    const products = productIds.length
      ? await fetchByIds<{ id: string; name: string }>(chunk => admin.from('products').select('id, name').in('id', chunk), productIds)
      : []
    return NextResponse.json({ range, stores: cards, productNames: Object.fromEntries(products.map(p => [p.id, p.name])) })
  } catch (e) {
    return NextResponse.json({ error: (e as any)?.message || 'Грешка при зареждане' }, { status: 500 })
  }
}
