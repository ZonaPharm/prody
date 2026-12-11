'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ExternalLink, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Fold } from '@/components/ui/fold'
import { Empty, Hint, Meta, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { PeriodBar } from './period-bar'
import { PctBadge } from './store-row'
import { matchPreset, presetRange, rangeError, rangeLabel, type PresetKey, type Range } from '@/lib/ceo/period'
import { STATUS_LABEL, change, matches, type OrderFilter, type Row, type ShopOrder, type Summary } from '@/lib/shop-orders/summary'
import type { Traffic, TrafficRow } from '@/lib/site-traffic/umami'

type Data =
  | { configured: false }
  | {
    configured: true
    range: Range
    prev: Range
    summary: Summary
    prevTotals: { orders: number; value: number } | null
    orders: ShopOrder[]
    truncated: boolean
    adminUrl: string | null
  }

type TrafficData = { configured: false } | ({ configured: true } & Traffic)

const KEY = 'prody_ceo_shop_period'
const PAGE = 30

const money = (v: number) => `${v.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const round = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`
const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const rate = (orders: number, visits: number) => (visits > 0 ? (orders / visits) * 100 : null)
const pctText = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('bg-BG', { maximumFractionDigits: v < 10 ? 1 : 0 })} %`)

function readSaved(today: string): Range {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const saved = JSON.parse(raw) as { preset?: PresetKey; from?: string; to?: string }
      if (saved.preset) return presetRange(saved.preset, today)
      if (saved.from && saved.to && !rangeError({ from: saved.from, to: saved.to }, today)) return { from: saved.from, to: saved.to }
    }
  } catch { /* no storage */ }
  return presetRange('month', today)
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 truncate text-xl font-semibold tabular-nums text-slate-900 sm:text-2xl">{value}</div>
      {sub && <div className="mt-1">{sub}</div>}
    </div>
  )
}

/** Rows with a share bar; a click opens the orders behind the row. */
function Rows({ rows, total, kind, onPick, limit, extra }: {
  rows: Row[]
  total: number
  kind: OrderFilter['kind']
  onPick: (f: OrderFilter, label: string) => void
  limit?: number
  extra?: (r: Row) => React.ReactNode
}) {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return <Empty>Няма.</Empty>
  const shown = limit && !all ? rows.slice(0, limit) : rows
  return (
    <div className="space-y-1">
      <ul className="divide-y rounded-lg border">
        {shown.map(r => {
          const share = total > 0 ? (r.value / total) * 100 : 0
          return (
            <li key={r.key}>
              <button type="button" onClick={() => onPick({ kind, value: r.key } as OrderFilter, r.label)}
                className="flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900">{r.label}</span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                    <span className="block h-full rounded-full bg-primary/70" style={{ width: `${Math.max(2, share)}%` }} />
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-medium tabular-nums text-slate-900">{round(r.value)}</span>
                  <span className="block text-xs tabular-nums text-slate-500">{plural(r.orders, 'поръчка', 'поръчки')}{extra ? <> · {extra(r)}</> : <> · {Math.round(share)} %</>}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {limit && rows.length > limit && (
        <button type="button" onClick={() => setAll(a => !a)} className="text-sm text-primary hover:underline">
          {all ? 'Покажи по-малко' : `Покажи всички (${rows.length})`}
        </button>
      )}
    </div>
  )
}

function VisitRows({ title, rows, limit = 8 }: { title: string; rows: TrafficRow[]; limit?: number }) {
  const [all, setAll] = useState(false)
  const total = rows.reduce((a, r) => a + r.visits, 0)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, limit)
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</div>
      <ul className="divide-y rounded-lg border">
        {shown.map(r => (
          <li key={r.key} className="flex min-w-0 items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-slate-900" title={r.label}>{r.label}</span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                <span className="block h-full rounded-full bg-sky-500/70" style={{ width: `${Math.max(2, total ? (r.visits / total) * 100 : 0)}%` }} />
              </span>
            </span>
            <span className="shrink-0 text-right text-sm tabular-nums text-slate-900">{r.visits.toLocaleString('bg-BG')}</span>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <button type="button" onClick={() => setAll(a => !a)} className="text-sm text-primary hover:underline">
          {all ? 'Покажи по-малко' : `Покажи всички (${rows.length})`}
        </button>
      )}
    </div>
  )
}

function Sub({ title, count, children }: { title: string; count?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-slate-900">
        <span>{title}</span>
        {count != null && <span className="text-sm font-normal text-slate-500">{count}</span>}
      </summary>
      <div className="border-t p-3">{children}</div>
    </details>
  )
}

function OrderRow({ o, adminUrl }: { o: ShopOrder; adminUrl: string | null }) {
  const items = o.items.map(i => (i.qty > 1 ? `${i.name} ×${i.qty}` : i.name)).join(', ')
  return (
    <li className="space-y-1 px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-slate-900">№ {o.number}</span>
          <Meta as="span">{dm(o.day)} · {o.time}</Meta>
          {!o.counted && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">{STATUS_LABEL[o.status] || o.status}</span>}
          {o.counted && o.status === 'on-hold' && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">{STATUS_LABEL[o.status]}</span>}
        </span>
        <span className="font-medium tabular-nums text-slate-900">{money(o.value)}</span>
      </div>
      <div className="flex flex-wrap gap-1.5 text-xs">
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{o.source.key}</span>
        {o.campaign && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-800">Кампания: {o.campaign}</span>}
        {o.coupons.map(c => <span key={c} className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-800">Купон: {c.toUpperCase()}</span>)}
        {o.discount > 0 && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-800">−{money(o.discount)}</span>}
        {o.refunded > 0 && <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-800">върнати {money(o.refunded)}</span>}
        {o.city && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{o.city}</span>}
        {o.device && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{o.device}</span>}
        {o.payment && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{o.payment}</span>}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="min-w-0 break-words text-xs text-slate-600">{items || '—'}</p>
        {adminUrl && (
          <a href={adminUrl.replace('{id}', String(o.id))} target="_blank" rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline">
            в магазина <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        )}
      </div>
    </li>
  )
}

/**
 * „Поръчки от сайта“ as a folded section of the long page: reads the shop only
 * once it is opened.
 */
export function ShopOrders({ today }: { today: string }) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState<string>()
  const onOpenChange = useCallback((o: boolean) => { if (o) setOpen(true) }, [])
  return (
    <Fold id="ceo-shop-orders" title="Поръчки от сайта" count={count} onOpenChange={onOpenChange}
      hint="Поръчките и посещенията на онлайн магазина: по дни, откъде идват, кампании и купони.">
      <ShopOrdersPanel today={today} active={open} onCount={setCount} />
    </Fold>
  )
}

/**
 * The web shop's orders on „Развитие“ (Владимир, 2026-12-11): by day, where
 * they come from, which came through a campaign or a coupon, and the visits
 * from Umami next to them. Light by default — a few numbers; the rest opens
 * on a click and every row opens its orders. Reads only while `active`.
 */
export function ShopOrdersPanel({ today, active = true, onCount }: { today: string; active?: boolean; onCount?: (text: string | undefined) => void }) {
  const open = active
  const [range, setRange] = useState<Range>(() => presetRange('month', today))
  const [data, setData] = useState<Data | null>(null)
  const [traffic, setTraffic] = useState<TrafficData | null>(null)
  const [trafficError, setTrafficError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState<{ f: OrderFilter; label: string } | null>(null)
  const [shown, setShown] = useState(PAGE)
  const [phone, setPhone] = useState(false)
  const [tick, setTick] = useState(0)
  const latest = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setRange(readSaved(today)) }, [today])
  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px)')
    const on = () => setPhone(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])

  const changeRange = (r: Range) => {
    const bad = rangeError(r, today)
    if (bad) { setError(bad); return }
    setRange(r)
    setFilter(null)
    try {
      const preset = matchPreset(r, today)
      localStorage.setItem(KEY, JSON.stringify(preset ? { preset } : r))
    } catch { /* no storage */ }
  }

  useEffect(() => {
    if (!open) return
    const id = ++latest.current
    setLoading(true)
    setError('')
    fetch(`/api/ceo/shop-orders?from=${range.from}&to=${range.to}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Грешка при зареждане')
        return d as Data
      })
      .then(d => { if (id === latest.current) setData(d) })
      .catch(e => { if (id === latest.current) setError(e instanceof Error ? e.message : 'Грешка при зареждане') })
      .finally(() => { if (id === latest.current) setLoading(false) })
    // Visits from Umami come on their own: a slow or missing Umami never holds up the orders.
    setTrafficError('')
    fetch(`/api/ceo/site-traffic?from=${range.from}&to=${range.to}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Посещенията не се заредиха')
        return d as TrafficData
      })
      .then(d => { if (id === latest.current) setTraffic(d) })
      .catch(e => { if (id === latest.current) { setTraffic(null); setTrafficError(e instanceof Error ? e.message : 'Посещенията не се заредиха') } })
  }, [open, range, tick])

  const pick = (f: OrderFilter, label: string) => {
    setFilter({ f, label })
    setShown(PAGE)
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  const ready = data && data.configured ? data : null
  const s = ready?.summary
  const picked = useMemo(
    () => (ready ? ready.orders.filter(o => matches(o, filter?.f ?? null)).sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time)) : []),
    [ready, filter],
  )
  const visits = traffic && traffic.configured && traffic.range.from === range.from && traffic.range.to === range.to ? traffic : null
  const chartRows = useMemo(() => {
    const byDay = new Map(visits?.byDay.map(d => [d.day, d.visits]) ?? [])
    return s?.byDay.map(d => ({ ...d, short: dm(d.day), visits: visits ? (byDay.get(d.day) ?? 0) : null })) ?? []
  }, [s, visits])

  const count = s ? `${plural(s.totals.orders, 'поръчка', 'поръчки')} · ${round(s.totals.value)}` : undefined
  useEffect(() => { onCount?.(count) }, [count, onCount])
  const prevLabel = ready ? `спрямо ${rangeLabel(ready.prev)}` : ''

  return (
    <div className="space-y-3">
      <PeriodBar range={range} today={today} onChange={changeRange} />

      {data && !data.configured && (
        <Note tone="warn">
          Магазинът не е свързан. Във Vercel трябват WOOCOMMERCE_URL и ключ за WooCommerce с право „Read“
          (WOOCOMMERCE_ORDERS_KEY и WOOCOMMERCE_ORDERS_SECRET; без тях се ползва ключът за качване на продукти).
        </Note>
      )}

      {error && (
        <Note tone="danger">
          <span className="flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={() => setTick(t => t + 1)}>Опитай пак</Button>
          </span>
        </Note>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Чете поръчките от магазина…
        </p>
      )}

      {ready && s && !loading && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            <Tile label="Поръчки" value={s.totals.orders}
              sub={<PctBadge value={ready.prevTotals ? change(s.totals.orders, ready.prevTotals.orders) : null} title={prevLabel} />} />
            <Tile label="Стойност" value={round(s.totals.value)}
              sub={<PctBadge value={ready.prevTotals ? change(s.totals.value, ready.prevTotals.value) : null} title={prevLabel} />} />
            <Tile label="Средна поръчка" value={money(s.totals.avg)}
              sub={s.totals.shipping > 0 ? <Meta as="span">в т.ч. доставка {round(s.totals.shipping)}</Meta> : undefined} />
            <Tile label="С кампания или купон" value={s.totals.campaignOrders}
              sub={<Meta as="span">{round(s.totals.campaignValue)}{s.totals.discount > 0 ? ` · отстъпки ${round(s.totals.discount)}` : ''}</Meta>} />
            {visits && (
              <>
                <Tile label="Посещения на сайта" value={visits.totals.visits.toLocaleString('bg-BG')}
                  sub={<PctBadge value={visits.prevTotals ? change(visits.totals.visits, visits.prevTotals.visits) : null} title={prevLabel} />} />
                <Tile label="Поръчват" value={pctText(rate(s.totals.orders, visits.totals.visits))}
                  sub={<Meta as="span">{(() => {
                    const before = ready.prevTotals && visits.prevTotals ? rate(ready.prevTotals.orders, visits.prevTotals.visits) : null
                    return before == null ? 'от посещенията' : `преди ${pctText(before)}`
                  })()}</Meta>} />
              </>
            )}
          </div>
          {traffic && !traffic.configured && <Meta>Посещенията не са свързани: във Vercel трябват UMAMI_URL, UMAMI_WEBSITE_ID, UMAMI_USERNAME и UMAMI_PASSWORD.</Meta>}
          {trafficError && <Note tone="warn" small>Посещения: {trafficError}</Note>}
          {ready.prevTotals && <Meta>Сравнение с {rangeLabel(ready.prev)}: {plural(ready.prevTotals.orders, 'поръчка', 'поръчки')}, {round(ready.prevTotals.value)}.</Meta>}

          {s.notCounted.length > 0 && (
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-slate-600">
              <span>Не са броени:</span>
              {s.notCounted.map(n => (
                <button key={n.status} type="button" onClick={() => pick({ kind: 'status', value: n.status }, n.label)}
                  className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700 hover:bg-slate-200">
                  {n.label} {n.orders}
                </button>
              ))}
            </p>
          )}
          {s.totals.refunded > 0 && <Meta>Върнати пари по броените поръчки: {money(s.totals.refunded)} (извадени от стойността).</Meta>}
          {ready.truncated && <Note tone="warn" small>Поръчките са твърде много за един път: показани са първите 4000. Изберете по-кратък период.</Note>}

          {s.totals.orders === 0 ? <Empty>Няма платени поръчки за {rangeLabel(ready.range)}.</Empty> : (
            <>
              <div className="rounded-xl border bg-white p-3">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="text-sm font-semibold text-slate-900">Стойност по дни</span>
                  <Meta as="span">Натиснете ден за поръчките му</Meta>
                </div>
                <div className="h-[180px] sm:h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartRows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e5e7eb" />
                      <XAxis dataKey="short" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }}
                        interval="preserveStartEnd" minTickGap={phone ? 18 : 8} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={phone ? 40 : 52}
                        tickFormatter={v => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} />
                      <Tooltip cursor={{ fill: '#f1f5f9' }} content={({ active, payload }) => {
                        const d = active && payload?.[0]?.payload as (typeof chartRows)[number] | undefined
                        if (!d) return null
                        return (
                          <div className="rounded-md border bg-white px-2 py-1 text-xs shadow">
                            <div className="font-medium">{dm(d.day)}</div>
                            <div>{plural(d.orders, 'поръчка', 'поръчки')} · {round(d.value)}</div>
                            {d.visits != null && <div>{d.visits.toLocaleString('bg-BG')} посещения · поръчват {pctText(rate(d.orders, d.visits))}</div>}
                          </div>
                        )
                      }} />
                      <Bar dataKey="value" radius={[3, 3, 0, 0]} className="cursor-pointer"
                        onClick={(_, i) => { const d = chartRows[i]; if (d?.orders) pick({ kind: 'day', value: d.day }, dm(d.day)) }}>
                        {chartRows.map(d => (
                          <Cell key={d.day} fill={filter?.f.kind === 'day' && filter.f.value === d.day ? '#f47230' : '#257de0'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">Откъде идват</div>
                <Rows rows={s.byGroup} total={s.totals.value} kind="group" onPick={pick} />
                <Hint small>Откъде е дошъл купувачът преди поръчката, както го записва магазинът. „Директно“ = написал адреса сам.</Hint>
              </div>

              <div className="space-y-2">
                <Sub title="Подробно по източник" count={s.bySource.length}>
                  <Rows rows={s.bySource} total={s.totals.value} kind="source" onPick={pick} limit={10} />
                </Sub>
                <Sub title="Кампании и купони" count={`${s.byCampaign.length + s.byCoupon.length}`}>
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Кампании (UTM)</div>
                      <Rows rows={s.byCampaign} total={s.totals.value} kind="campaign" onPick={pick} limit={10} />
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Купони</div>
                      <Rows rows={s.byCoupon} total={s.totals.value} kind="coupon" onPick={pick} limit={10} />
                    </div>
                  </div>
                </Sub>
                <Sub title="Градове" count={s.byCity.length}>
                  <Rows rows={s.byCity} total={s.totals.value} kind="city" onPick={pick} limit={10} />
                </Sub>
                <Sub title="Продукти" count={s.topProducts.length}>
                  <Rows rows={s.topProducts} total={s.totals.value} kind="product" onPick={pick} limit={10}
                    extra={r => `${(r as Row & { qty: number }).qty} бр.`} />
                </Sub>
                {visits && visits.totals.visits > 0 && (
                  <Sub title="Посещения на сайта" count={visits.totals.visits.toLocaleString('bg-BG')}>
                    <div className="space-y-3">
                      <Meta>
                        {visits.totals.visitors.toLocaleString('bg-BG')} различни посетители, {visits.totals.pageviews.toLocaleString('bg-BG')} отворени страници
                        {visits.totals.visits > 0 && `, ${Math.round((visits.totals.bounces / visits.totals.visits) * 100)} % си тръгват след една страница`}.
                      </Meta>
                      <VisitRows title="Откъде идват посетителите" rows={visits.channels} />
                      <VisitRows title="Сайтове, които препращат" rows={visits.referrers} />
                      <VisitRows title="Първа отворена страница" rows={visits.entries} />
                      <VisitRows title="Устройство" rows={visits.devices} />
                    </div>
                  </Sub>
                )}
                <Sub title="Устройство и плащане">
                  <div className="space-y-3">
                    <Rows rows={s.byDevice} total={s.totals.value} kind="device" onPick={pick} />
                    <Rows rows={s.byPayment} total={s.totals.value} kind="payment" onPick={pick} />
                  </div>
                </Sub>
              </div>
            </>
          )}

          <div ref={listRef} className="scroll-mt-20">
            {filter ? (
              <div className="space-y-2 rounded-xl border bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                  <span className="text-sm font-semibold text-slate-900">
                    Поръчки: {filter.label} <span className="font-normal text-slate-500">({picked.length})</span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setFilter(null)}>
                    <X className="mr-1 h-4 w-4" aria-hidden />Затвори
                  </Button>
                </div>
                <OrderList orders={picked} shown={shown} setShown={setShown} adminUrl={ready.adminUrl} />
              </div>
            ) : s.totals.orders > 0 && (
              <Sub title="Всички поръчки" count={s.totals.orders}>
                <OrderList orders={picked} shown={shown} setShown={setShown} adminUrl={ready.adminUrl} />
              </Sub>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function OrderList({ orders, shown, setShown, adminUrl }: {
  orders: ShopOrder[]
  shown: number
  setShown: (fn: (n: number) => number) => void
  adminUrl: string | null
}) {
  if (orders.length === 0) return <Empty className="m-3">Няма поръчки.</Empty>
  return (
    <div className="pb-2">
      <ul className={cn('divide-y')}>
        {orders.slice(0, shown).map(o => <OrderRow key={o.id} o={o} adminUrl={adminUrl} />)}
      </ul>
      {orders.length > shown && (
        <div className="px-3 pt-2">
          <Button size="sm" variant="outline" onClick={() => setShown(n => n + PAGE)}>Покажи още ({orders.length - shown})</Button>
        </div>
      )}
    </div>
  )
}
