import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { deliveriesActive } from '@/lib/deliveries/feature'
import { getStoreShipments, type StoreShipmentRow } from '@/lib/deliveries/work'
import { daysWaiting } from '@/lib/deliveries/queue'
import { formatShipmentNumber } from '@/lib/deliveries/format'
import { SHIPMENT_STATUS_LABEL, SHIPMENT_STATUS_TONE, boxesText } from '@/lib/deliveries/trip-format'
import { CARRIER_NAME, isCarrier } from '@/lib/deliveries/carriers'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { isUuid } from '@/lib/deliveries/api'
import { AsAdminLink } from '@/components/admin/as-admin-link'
import { shipmentPeople, shipmentProducts, upcomingShipments, type ShipmentProductLine } from '@/lib/deliveries/store-people'
import { Empty, Hint, PageHeader } from '@/components/ui/text'
import {
  ARRIVAL_FILTERS, directTitle, filterArrivals, groupDirect, isNewFor, linesText, mergeArrivals, newSummary,
  parseArrivalFilter, previousShiftEnd, type Arrival, type ArrivalFilter, type DirectArrival, type ShipmentArrival,
} from '@/lib/deliveries/store-arrivals'
import { directArrivals, lastSaleBeforeToday } from '@/lib/deliveries/store-arrivals-data'
import { Sparkles } from 'lucide-react'

export const dynamic = 'force-dynamic'

/**
 * "Пратки": what Офис sent to this store. The ones on the way wait for the store's checklist.
 *
 * An admin looking "as a seller" has no store of their own: they pick a store and see its
 * shipments read-only, with who in that store signs for them (or how to add someone).
 */
const PAGE = 30

/** "Крем за лице 4, Серум 3 и още 2" */
function productsText(lines: ShipmentProductLine[] | undefined): string {
  return linesText(lines)
}

export default async function MyShipmentsPage({ searchParams }: { searchParams: Promise<{ store?: string; f?: string; n?: string }> }) {
  if (!deliveriesActive()) notFound()
  const user = await requireAuth()
  const sp = await searchParams
  const supabase = await createServerSupabaseClient()
  const adminView = !user.store_id && user.role === 'admin'
  // An admin lands on the first store with a shipment on the way, so there is nothing to look for.
  const admin = adminView ? await adminContext(supabase, sp.store && isUuid(sp.store) ? sp.store : null) : null
  const storeId = user.store_id ?? admin?.storeId ?? null
  const rows = storeId ? await getStoreShipments(supabase, storeId) : []
  const waiting = rows.filter(r => r.status === 'sent')
  const accepted = rows.filter(r => r.status !== 'sent')
  const [upcoming, direct, lastSale] = await Promise.all([
    storeId ? upcomingShipments(supabase, storeId).catch(() => []) : [],
    // Stock an admin put straight into the store (old „Прехвърли“ / „Зареди“): nobody signs for it.
    storeId ? directArrivals(storeId).catch(() => []) : [],
    user.store_id ? lastSaleBeforeToday(supabase, user.id).catch(() => null) : null,
  ])

  // „Получено“: accepted shipments and direct arrivals in one list, newest first.
  const byId = new Map(accepted.map(r => [r.id, r]))
  const all = mergeArrivals(
    accepted.map((r): ShipmentArrival => ({ kind: 'shipment', key: r.id, id: r.id, at: r.received_at ?? r.sent_at ?? '', received_by: r.received_by })),
    groupDirect(direct),
  )
  // „Ново за мен“: what came in after the person's previous shift and someone else took in.
  const since = user.store_id ? previousShiftEnd(lastSale) : null
  const filter: ArrivalFilter = user.store_id ? parseArrivalFilter(sp.f) : 'all'
  const fresh = user.store_id ? filterArrivals(all, 'new', user.id, since) : []
  const filtered = filterArrivals(all, filter, user.id, since)
  const limit = Math.max(PAGE, Math.min(Number(sp.n) || PAGE, 2000))
  const done = filtered.slice(0, limit)

  // Every seller of the store sees who drove and who accepted, and what came.
  const doneShipments = done.filter((a): a is ShipmentArrival => a.kind === 'shipment').map(a => a.id)
  const freshShipments = fresh.filter((a): a is ShipmentArrival => a.kind === 'shipment').map(a => a.id)
  const shown = [...new Set([...waiting.map(r => r.id), ...doneShipments, ...freshShipments, ...upcoming.map(r => r.id)])]
  const [people, products] = await Promise.all([shipmentPeople(shown), shipmentProducts(supabase, shown)])
  const who = (id: string) => people.get(id)
  const unitsOf = (a: Arrival) => (a.kind === 'direct' ? a.units : byId.get(a.id)?.units ?? 0)
  const freshPeople = [...new Set(fresh.map(a => (a.kind === 'direct' ? a.by : who(a.id)?.receiver)).filter((n): n is string => !!n))]
  const hrefFor = (f: ArrivalFilter, n?: number) => {
    const q = new URLSearchParams()
    if (sp.store && adminView) q.set('store', sp.store)
    if (f !== 'all') q.set('f', f)
    if (n) q.set('n', String(n))
    const qs = q.toString()
    return `/my-shipments${qs ? `?${qs}` : ''}`
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <PageHeader
        title="Пратки"
        intro="Стоката от Офис. Тя е във Вашата наличност от момента, в който шофьорът тръгне. Всички продавачи на магазина виждат пратките: какво е дошло, кога и кой го е приел."
      />
      <Hint>Когато кашоните пристигнат, отворете пратката и я отметнете ред по ред.</Hint>

      {since && fresh.length > 0 && filter !== 'new' && (
        <Link href={hrefFor('new')} data-testid="fresh-box"
          className="flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 hover:bg-sky-100">
          <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" aria-hidden />
          <span className="min-w-0">
            <b>Докато Ви нямаше</b> (след последната Ви продажба, {sofiaDateTime(since)}) в магазина е получено: {newSummary(fresh, unitsOf)}
            {freshPeople.length > 0 && <> Прие{freshPeople.length > 1 ? 'ха' : ''}: {freshPeople.join(', ')}.</>}
            <span className="mt-1 block font-medium text-sky-800">Вижте какво е дошло →</span>
          </span>
        </Link>
      )}

      {!user.store_id && !adminView && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Акаунтът Ви още не е към магазин, затова не виждате пратки. Помолете администратор да Ви сложи магазина в Настройки → Потребители.
        </p>
      )}

      {admin && (
        <section className="space-y-3 rounded-lg border bg-white p-4">
          <p className="text-sm">
            Вие сте администратор и нямате свой магазин. Пратката се отмята от <b>човек от магазина</b>, с неговия акаунт.
            Изберете магазин, за да видите пратките му и кой може да ги приеме.
          </p>
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
            {admin.stores.map(st => (
              <Link key={st.id} href={`/my-shipments?store=${st.id}`}
                className={cn('shrink-0 rounded-full border px-3 py-1.5 text-sm',
                  st.id === storeId ? 'border-primary bg-primary text-primary-foreground' : 'bg-white hover:bg-slate-50')}>
                {st.name}{st.onWay > 0 && <span className={cn('ml-1.5 rounded-full px-1.5 text-xs', st.id === storeId ? 'bg-white/20' : 'bg-blue-100 text-blue-800')}>{st.onWay}</span>}
              </Link>
            ))}
          </div>
          {storeId && admin.picked && (
            admin.sellers.length > 0 ? (
              <p className="rounded-md bg-slate-50 p-3 text-sm">
                В <b>{admin.picked}</b> пратките приема: <b>{admin.sellers.join(', ')}</b>. Влиза със своя акаунт → „Пратки“ → „Отметни“.
              </p>
            ) : (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                В <b>{admin.picked}</b> няма продавач с акаунт, затова никой не може да приеме пратките.{' '}
                <AsAdminLink href="/settings?tab=users" className="font-medium underline">Добавете продавач за {admin.picked}</AsAdminLink> в Настройки → Потребители.
              </p>
            )
          )}
        </section>
      )}

      {upcoming.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Подготвят се в Офис ({upcoming.length})</h2>
          <p className="text-sm text-muted-foreground">Офис вече подготвя тази стока за Вас: опакова я, после шофьорът я кара. Не я заявявайте отново. Влиза в наличността Ви, когато шофьорът тръгне.</p>
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {upcoming.map(r => (
              <li key={r.id} className="min-w-0 rounded-lg border bg-white px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold tabular-nums">{formatShipmentNumber(r.number)}</span>
                  <span className={cn('rounded-full border px-2 py-0.5 text-xs', SHIPMENT_STATUS_TONE[r.status])}>
                    {r.status === 'packed' ? 'Опакована, чака транспорт' : 'Опакова се в Офис'}
                  </span>
                  <span>{r.units} бр.</span>
                </div>
                <p className="mt-0.5 truncate">{productsText(products.get(r.id))}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={cn('grid grid-cols-1 items-start gap-4', all.length > 0 && 'xl:grid-cols-2')}>
      {storeId && (
        <section className="min-w-0 space-y-2">
          <h2 className="font-semibold">Чакат потвърждение ({waiting.length})</h2>
          {waiting.length === 0 ? (
            <p className="rounded-lg border bg-white p-4 text-sm text-muted-foreground">Няма пратки на път.</p>
          ) : (
            <ul className="rounded-lg border bg-white divide-y">
              {waiting.map(r => {
                const days = daysWaiting(r.sent_at)
                return (
                  <li key={r.id}>
                    <RowLink admin={adminView} href={adminView ? `/deliveries/trips/${r.trip_id}` : `/my-shipments/${r.id}`} className="block px-4 py-3 hover:bg-slate-50" testId="waiting-shipment">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-semibold tabular-nums">{formatShipmentNumber(r.number)}</span>
                        <span className="text-sm">{r.lines} {r.lines === 1 ? 'ред' : 'реда'}, {r.units} бр.{r.box_count ? `, ${boxesText(r.box_count)}` : ''}</span>
                        {days >= 1 && <span className="text-xs text-amber-700">чака от {days} {days === 1 ? 'ден' : 'дни'}</span>}
                        <span className="ml-auto text-sm font-medium text-blue-700">{adminView ? 'Курсът →' : 'Отметни →'}</span>
                      </div>
                      <p className="mt-0.5 truncate text-sm">{productsText(products.get(r.id))}</p>
                      <p className="text-xs text-muted-foreground">
                        {(isCarrier(r.carrier)
                          ? [r.sent_at ? `Изпратена ${sofiaDateTime(r.sent_at)}` : 'Изпратена', `с ${CARRIER_NAME[r.carrier]}`,
                            r.waybill_number ? `товарителница ${r.waybill_number}` : '', r.arrived_at ? 'получена' : 'при куриера']
                          : [r.sent_at ? `Тръгнала ${sofiaDateTime(r.sent_at)}` : 'На път', who(r.id)?.sender ? `шофьор ${who(r.id)?.sender}` : '']
                        ).filter(Boolean).join(', ')}
                      </p>
                    </RowLink>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {storeId && (all.length > 0 || filter !== 'all') && (
        <section className="min-w-0 space-y-2" data-testid="received">
          <h2 className="font-semibold">Получено</h2>
          {user.store_id && (
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Кое да се вижда">
              {ARRIVAL_FILTERS.map(f => (
                <Link key={f.key} href={hrefFor(f.key)} role="tab" aria-selected={f.key === filter}
                  className={cn('rounded-full border px-3 py-1.5 text-sm',
                    f.key === filter ? 'border-primary bg-primary text-primary-foreground' : 'bg-white hover:bg-slate-50')}>
                  {f.label}{f.key === 'new' && fresh.length > 0 && (
                    <span className={cn('ml-1.5 rounded-full px-1.5 text-xs', f.key === filter ? 'bg-white/20' : 'bg-sky-100 text-sky-800')}>{fresh.length}</span>
                  )}
                </Link>
              ))}
            </div>
          )}
          {filter === 'new' && since && (
            <p className="text-sm text-muted-foreground">Получено след последната Ви продажба ({sofiaDateTime(since)}) и прието от колега или прехвърлено от администратор.</p>
          )}
          {filter === 'mine' && (
            <p className="text-sm text-muted-foreground">Пратките, които Вие сте приели и подписали. Отворете пратка, за да видите какво сте потвърдили.</p>
          )}
          {done.length === 0 ? (
            <div className="rounded-lg border bg-white">
              <Empty>{filter === 'mine' ? 'Още не сте приемали пратки.' : filter === 'new' ? 'Нищо ново, откакто не сте били на смяна.' : 'Няма получена стока.'}</Empty>
            </div>
          ) : (
            <ul className="rounded-lg border bg-white divide-y">
              {done.map(a => a.kind === 'direct'
                ? <DirectRow key={a.key} a={a} fresh={isNewFor(a, user.id, since)} />
                : <ShipmentRow key={a.key} r={byId.get(a.id)!} lines={products.get(a.id)} people={who(a.id)} admin={adminView}
                    fresh={!!user.store_id && isNewFor(a, user.id, since)} mine={!!user.store_id && a.received_by === user.id} />)}
            </ul>
          )}
          {filtered.length > done.length && (
            <Link href={hrefFor(filter, limit + PAGE)} scroll={false} className="block rounded-lg border bg-white px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-slate-50">
              Покажи още ({filtered.length - done.length})
            </Link>
          )}
        </section>
      )}
      </div>
    </div>
  )
}

/** For an admin without a store: the stores (with shipments on the way first), the one shown, and who there can accept. */
async function adminContext(supabase: any, requested: string | null) {
  const [{ data: stores }, { data: onWay }] = await Promise.all([
    supabase.from('stores').select('id, name, is_warehouse').eq('is_active', true).eq('is_warehouse', false).order('name'),
    supabase.from('shipments').select('store_id').eq('status', 'sent'),
  ])
  const count = new Map<string, number>()
  for (const r of (onWay ?? []) as { store_id: string }[]) count.set(r.store_id, (count.get(r.store_id) ?? 0) + 1)
  const list = ((stores ?? []) as { id: string; name: string }[])
    .map(st => ({ id: st.id, name: st.name, onWay: count.get(st.id) ?? 0 }))
    .sort((a, b) => (b.onWay > 0 ? 1 : 0) - (a.onWay > 0 ? 1 : 0) || a.name.localeCompare(b.name, 'bg'))
  const shown = list.find(st => st.id === requested) ?? list.find(st => st.onWay > 0) ?? null
  const { data: sellers } = shown
    ? await supabase.from('users').select('display_name').eq('store_id', shown.id).eq('role', 'seller').eq('is_active', true).order('display_name')
    : { data: [] }
  return {
    stores: list,
    storeId: shown?.id ?? null,
    picked: shown?.name ?? null,
    sellers: ((sellers ?? []) as { display_name: string }[]).map(u => u.display_name),
  }
}

/** The store's checklist for a seller; for an admin, the trip in the admin view. */
function RowLink({ admin, href, className, testId, children }: { admin: boolean; href: string; className: string; testId?: string; children: React.ReactNode }) {
  if (admin) return <AsAdminLink href={href} className={className}>{children}</AsAdminLink>
  return <Link href={href} className={className} data-testid={testId}>{children}</Link>
}

/** An accepted shipment in „Получено“: opens the shipment (for an admin, the trip). */
function ShipmentRow({ r, lines, people, admin, fresh, mine }: {
  r: StoreShipmentRow
  lines: ShipmentProductLine[] | undefined
  people: { packer: string | null; sender: string | null; receiver: string | null } | undefined
  admin: boolean
  fresh: boolean
  mine: boolean
}) {
  const missing = (lines ?? []).reduce((n, l) => n + Math.max(0, l.qty - (l.received_qty ?? l.qty)), 0)
  return (
    <li>
      <RowLink admin={admin} href={admin ? `/deliveries/trips/${r.trip_id}` : `/my-shipments/${r.id}`} className="block px-4 py-2.5 text-sm hover:bg-slate-50" testId="received-shipment">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold tabular-nums">{formatShipmentNumber(r.number)}</span>
          <span className={cn('rounded-full border px-2 py-0.5 text-xs', SHIPMENT_STATUS_TONE[r.status])}>{SHIPMENT_STATUS_LABEL[r.status]}</span>
          {fresh && <NewBadge />}
          <span>{r.units} бр.</span>
          {missing > 0 && <span className="text-red-700">липсват {missing}</span>}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{r.received_at ? sofiaDateTime(r.received_at) : ''}</span>
        </div>
        <p className="mt-0.5 truncate">{productsText(lines)}</p>
        <p className="text-xs text-muted-foreground">
          {[people?.receiver ? (mine ? 'Приехте Вие' : `Прие ${people.receiver}`) : '', isCarrier(r.carrier) ? `с ${CARRIER_NAME[r.carrier]}` : people?.sender ? `шофьор ${people.sender}` : ''].filter(Boolean).join(' · ')}
        </p>
      </RowLink>
    </li>
  )
}

/**
 * Stock an admin put straight into the store. Nobody in the store signed for it,
 * so it is not a link: the products open in place.
 */
function DirectRow({ a, fresh }: { a: DirectArrival; fresh: boolean }) {
  return (
    <li data-testid="received-direct">
      <details className="group px-4 py-2.5 text-sm">
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">{directTitle(a)}</span>
            {fresh && <NewBadge />}
            <span>{a.units} бр.</span>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{sofiaDateTime(a.at)}</span>
          </div>
          <p className="mt-0.5 truncate group-open:hidden">{linesText(a.lines)}</p>
          <p className="text-xs text-muted-foreground">
            {a.by ? `${a.by} · ` : ''}без пратка, влиза направо в наличността · <span className="text-primary group-open:hidden">виж продуктите</span><span className="hidden text-primary group-open:inline">скрий</span>
          </p>
        </summary>
        <ul className="mt-2 space-y-0.5 rounded-md bg-slate-50 px-3 py-2">
          {a.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3"><span className="min-w-0">{l.name}</span><span className="shrink-0 tabular-nums">{l.qty} бр.</span></li>
          ))}
        </ul>
      </details>
    </li>
  )
}

function NewBadge() {
  return <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800">Ново</span>
}
