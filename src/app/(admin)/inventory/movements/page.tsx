import Link from 'next/link'
import { requireAdmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaDateTime, sofiaDaysAgo, sofiaToday } from '@/lib/date-utils'
import { sofiaDayEndIso, sofiaDayStartIso } from '@/lib/date-ranges'
import { describeStoreMovement, movementTotals, type StoreMovement } from '@/lib/stores/movements'
import { isExternalStorage } from '@/lib/stores/kind'
import { Button } from '@/components/ui/button'
import { Empty, Hint, Meta, PageHeader, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const MAX_LINES = 2000

/**
 * „Наличност и движения“ of one place: what is there now (units and value at cost)
 * and every unit that came in or went out in the period, when, from or to where and
 * who did it. Made for the външен склад Телекомплект (Владимир, 2026-12-11), works
 * for every place. Admin only; read with the service-role client.
 */
export default async function StoreMovementsPage({ searchParams }: {
  searchParams: Promise<{ store?: string; from?: string; to?: string }>
}) {
  await requireAdmin()
  const sp = await searchParams
  const db = createAdminClient()

  // '*': is_external_storage (20261225) may not be in the database yet.
  const { data: storeRows } = await (db.from('stores') as any).select('*').eq('is_active', true).order('name')
  const stores = ((storeRows ?? []) as { id: string; name: string; is_warehouse?: boolean; is_external_storage?: boolean }[])
  // A външен склад first: it is what this page is mostly for; then Офис, then the stores.
  const ordered = [...stores].sort((a, b) =>
    Number(isExternalStorage(b)) - Number(isExternalStorage(a)) || Number(!!b.is_warehouse) - Number(!!a.is_warehouse) || a.name.localeCompare(b.name, 'bg'))
  const store = ordered.find(s => s.id === sp.store) ?? ordered[0]

  const today = sofiaToday()
  const from = sp.from && YMD.test(sp.from) ? sp.from : sofiaDaysAgo(30)
  const to = sp.to && YMD.test(sp.to) ? sp.to : today

  if (!store) {
    return <div className="w-full max-w-4xl"><PageHeader title="Наличност и движения" /><Empty>Няма обекти.</Empty></div>
  }

  const [batches, movements] = await Promise.all([
    fetchAll<{ id: string; product_id: string; quantity_remaining: number; unit_cost: number | string | null }>(() => (db.from('stock_batches') as any)
      .select('id, product_id, quantity_remaining, unit_cost')
      .eq('store_id', store.id).gt('quantity_remaining', 0).order('id')),
    fetchAll<StoreMovement>(() => (db.from('stock_movements') as any)
      .select('id, type, quantity, unit_cost, product_id, source_store_id, shipment_id, delivery_id, notes, created_by, created_at')
      .eq('store_id', store.id)
      .gte('created_at', sofiaDayStartIso(from))
      .lte('created_at', sofiaDayEndIso(to))
      .order('created_at', { ascending: false }).order('id')),
  ])

  const productIds = [...new Set([...batches.map(b => b.product_id), ...movements.map(m => m.product_id)])]
  const shipmentIds = [...new Set(movements.map(m => m.shipment_id).filter((x): x is string => !!x))]
  const deliveryIds = [...new Set(movements.map(m => m.delivery_id).filter((x): x is string => !!x))]
  const [products, people, shipments, deliveries, allStores] = await Promise.all([
    fetchByIds<{ id: string; name: string; sku: string | null }>(ids => (db.from('products') as any).select('id, name, sku').in('id', ids), productIds),
    fetchAll<{ id: string; display_name: string | null; email: string | null }>(() => (db.from('users') as any).select('id, display_name, email').order('id')),
    fetchByIds<{ id: string; number: number | null }>(ids => (db.from('shipments') as any).select('id, number').in('id', ids), shipmentIds, 100),
    fetchByIds<{ id: string; number: number | null }>(ids => (db.from('deliveries') as any).select('id, number').in('id', ids), deliveryIds, 100),
    fetchAll<{ id: string; name: string }>(() => (db.from('stores') as any).select('id, name').order('id')),
  ])
  const productName = new Map(products.map(p => [p.id, p.name]))
  const storeName = new Map(allStores.map(s => [s.id, s.name]))
  const personName = new Map(people.map(u => [u.id, u.display_name || u.email || null]))
  const shipNo = new Map(shipments.map(s => [s.id, s.number]))
  const delNo = new Map(deliveries.map(d => [d.id, d.number]))

  const lines = movements.map(m => describeStoreMovement(m, {
    store: id => (id ? storeName.get(id) ?? null : null),
    person: id => (id ? personName.get(id) ?? null : null),
    shipmentNumber: id => (id ? shipNo.get(id) ?? null : null),
    deliveryNumber: id => (id ? delNo.get(id) ?? null : null),
  }))
  const totals = movementTotals(lines)

  // Now: units and value at cost per product.
  const now = new Map<string, { qty: number; value: number }>()
  for (const b of batches) {
    const row = now.get(b.product_id) ?? { qty: 0, value: 0 }
    row.qty += b.quantity_remaining
    row.value += b.quantity_remaining * (Number(b.unit_cost) || 0)
    now.set(b.product_id, row)
  }
  const nowRows = [...now.entries()]
    .map(([id, r]) => ({ id, name: productName.get(id) ?? '—', ...r }))
    .sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  const nowUnits = nowRows.reduce((s, r) => s + r.qty, 0)
  const nowValue = nowRows.reduce((s, r) => s + r.value, 0)
  const money = (v: number) => `${v.toFixed(2)} €`
  const href = (id: string) => `/inventory/movements?store=${id}&from=${from}&to=${to}`

  return (
    <div className="w-full max-w-4xl space-y-6">
      <PageHeader
        title="Наличност и движения"
        intro="Какво има в обекта сега и кое кога е внесено и изнесено."
        actions={<>
          {(store.is_warehouse || isExternalStorage(store)) && (
            <Button asChild variant="outline" size="sm"><Link href={`/deliveries/client-dispatch?store=${store.id}`}>Изписване към клиент</Link></Button>
          )}
          <Button asChild variant="outline" size="sm"><Link href="/inventory">Инвентаризация</Link></Button>
        </>}
      />

      <nav className="flex flex-wrap gap-2" aria-label="Обект">
        {ordered.map(s => (
          <Button key={s.id} asChild size="sm" variant={s.id === store.id ? 'default' : 'outline'}>
            <Link href={href(s.id)}>{s.name}{isExternalStorage(s) ? ' (склад)' : ''}</Link>
          </Button>
        ))}
      </nav>

      <section className="space-y-2">
        <SectionTitle count={`${nowUnits} бр. · ${nowRows.length} продукта · ${money(nowValue)} по доставна цена`}>
          Сега в {store.name}
        </SectionTitle>
        {nowRows.length === 0 ? <Empty>Няма наличност.</Empty> : (
          <ul className="divide-y rounded-lg border bg-white">
            {nowRows.map(r => (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Link href={`/catalog/${r.id}`} className="min-w-0 flex-1 truncate hover:underline">{r.name}</Link>
                <span className="shrink-0 text-xs text-slate-500 tabular-nums">{money(r.value)}</span>
                <span className="w-16 shrink-0 text-right font-semibold tabular-nums">{r.qty} бр.</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <SectionTitle count={`внесени ${totals.in} бр. · изнесени ${totals.out} бр.`}>Движения</SectionTitle>
        <form className="flex flex-wrap items-end gap-2 text-sm" action="/inventory/movements">
          <input type="hidden" name="store" value={store.id} />
          <label className="space-y-1">
            <span className="block text-xs text-slate-500">От</span>
            <input type="date" name="from" defaultValue={from} max={today} className="h-9 rounded-md border px-2" />
          </label>
          <label className="space-y-1">
            <span className="block text-xs text-slate-500">До</span>
            <input type="date" name="to" defaultValue={to} max={today} className="h-9 rounded-md border px-2" />
          </label>
          <Button type="submit" size="sm" variant="outline">Покажи</Button>
        </form>
        {lines.length === 0 ? <Empty>Няма движения в периода.</Empty> : (
          <>
            <ul className="divide-y rounded-lg border bg-white">
              {lines.slice(0, MAX_LINES).map(l => (
                <li key={l.id} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <span className={cn('w-14 shrink-0 text-right font-semibold tabular-nums', l.qty > 0 ? 'text-emerald-700' : 'text-red-700')}>
                    {l.qty > 0 ? `+${l.qty}` : l.qty}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{productName.get(l.productId) ?? '—'}</span>
                    <Meta>{l.what}{l.who ? ` · ${l.who}` : ''}{l.note ? ` · ${l.note}` : ''}</Meta>
                  </span>
                  <span className="shrink-0 text-xs text-slate-500 tabular-nums">{sofiaDateTime(l.at)}</span>
                </li>
              ))}
            </ul>
            {lines.length > MAX_LINES && <Hint small>Показани са последните {MAX_LINES} движения; изберете по-кратък период за останалите.</Hint>}
          </>
        )}
      </section>
    </div>
  )
}
