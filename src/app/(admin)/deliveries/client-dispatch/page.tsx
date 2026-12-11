import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { isExternalStorage } from '@/lib/stores/kind'
import { PageHeader } from '@/components/ui/text'
import { DeliveriesTabs } from '@/components/deliveries/deliveries-tabs'
import { ClientDispatchClient, type DispatchRow, type StockRow } from './client'

export const dynamic = 'force-dynamic'

/**
 * Изписване към клиент (Владимир, 2026-12-11): a big client takes an order from
 * Телекомплект (or Офис). The units leave the store; it is not a sale of the till.
 * Admin and Офис.
 */
export default async function ClientDispatchPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const user = await requireDeliveriesAdmin()
  const sp = await searchParams
  const db = createAdminClient()

  // '*': is_external_storage (20261225) may not be there yet: then only Офис.
  const { data: storeRows } = await (db.from('stores') as any).select('*').eq('is_active', true).order('name')
  const places = ((storeRows ?? []) as { id: string; name: string; is_warehouse?: boolean; is_external_storage?: boolean }[])
    .filter(s => s.is_warehouse || isExternalStorage(s))
    .sort((a, b) => Number(isExternalStorage(b)) - Number(isExternalStorage(a)) || a.name.localeCompare(b.name, 'bg'))
  const store = places.find(s => s.id === sp.store) ?? places[0] ?? null

  const [batches, dispatchesRead] = await Promise.all([
    store
      ? fetchAll<{ id: string; product_id: string; quantity_remaining: number }>(() => (db.from('stock_batches') as any)
        .select('id, product_id, quantity_remaining').eq('store_id', store.id).gt('quantity_remaining', 0).order('id'))
      : Promise.resolve([]),
    // Before 20261226_client_dispatch there is no such table: nothing to list.
    (db.from('client_dispatches') as any)
      .select('id, number, store_id, client_name, invoice_ref, note, units, created_by, created_at, cancelled_at, cancel_reason, lines:client_dispatch_lines(product_id, qty, unit_price)')
      .order('created_at', { ascending: false }).limit(100)
      .then((r: { data: any[] | null; error: unknown }) => (r.error ? null : r.data ?? [])),
  ])

  const qty = new Map<string, number>()
  for (const b of batches) qty.set(b.product_id, (qty.get(b.product_id) ?? 0) + b.quantity_remaining)
  const dispatches = (dispatchesRead ?? []) as any[]
  const productIds = [...new Set([...qty.keys(), ...dispatches.flatMap(d => (d.lines ?? []).map((l: any) => l.product_id))])]
  const [products, people] = await Promise.all([
    fetchByIds<{ id: string; name: string; sku: string | null; barcode: string | null }>(
      ids => (db.from('products') as any).select('id, name, sku, barcode').in('id', ids), productIds),
    fetchAll<{ id: string; display_name: string | null; email: string | null }>(() => (db.from('users') as any).select('id, display_name, email').order('id')),
  ])
  const product = new Map(products.map(p => [p.id, p]))
  const person = new Map(people.map(u => [u.id, u.display_name || u.email || '—']))
  const storeName = new Map(((storeRows ?? []) as { id: string; name: string }[]).map(s => [s.id, s.name]))

  const stock: StockRow[] = [...qty.entries()]
    .map(([id, q]) => ({ id, name: product.get(id)?.name ?? '—', sku: product.get(id)?.sku ?? null, barcode: product.get(id)?.barcode ?? null, qty: q }))
    .sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  const rows: DispatchRow[] = dispatches.map(d => ({
    id: d.id,
    number: d.number,
    store: storeName.get(d.store_id) ?? '—',
    client: d.client_name,
    invoice: d.invoice_ref,
    note: d.note,
    units: d.units,
    who: d.created_by ? person.get(d.created_by) ?? null : null,
    at: d.created_at,
    cancelledAt: d.cancelled_at,
    cancelReason: d.cancel_reason,
    lines: (d.lines ?? []).map((l: any) => ({ name: product.get(l.product_id)?.name ?? '—', qty: l.qty, price: l.unit_price == null ? null : Number(l.unit_price) })),
  }))
  const clients = [...new Set(dispatches.map(d => String(d.client_name)))].sort((a, b) => a.localeCompare(b, 'bg'))

  return (
    <div className="w-full max-w-4xl space-y-6">
      <DeliveriesTabs active="dispatch" office={user.role !== 'admin'} />
      <PageHeader
        title="Изписване към клиент"
        intro="Голям клиент взима поръчка от склада: бройките излизат от склада. Не е продажба на касата."
      />
      <ClientDispatchClient
        places={places.map(s => ({ id: s.id, name: s.name, external: isExternalStorage(s) }))}
        storeId={store?.id ?? null}
        stock={stock}
        dispatches={rows}
        clients={clients}
        ready={dispatchesRead !== null}
      />
    </div>
  )
}
