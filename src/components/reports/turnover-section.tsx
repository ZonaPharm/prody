'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronRight, Loader2, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { GRAINS, GRAIN_LABEL, salesHref, type Change, type Grain, type TurnoverView } from '@/lib/reports/turnover'

type Store = { id: string; name: string; slot: number }
type Data = TurnoverView & { stores: Store[]; sellers?: { id: string; name: string; store_id: string | null }[] }

// Categorical slots in fixed order (dataviz reference palette, validated for
// colour-blind separation on adjacent series). A store keeps its slot.
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const colorOf = (s: Store) => SERIES[s.slot % SERIES.length]
const TOTAL = '#257de0'
const PROFIT = '#00b894'

const eur = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v).toLocaleString('bg-BG')} €`)

const NOW_WORD: Record<Grain, string> = { day: 'Днес', week: 'Тази седмица', month: 'Този месец' }
const LAST_WORD: Record<Grain, string> = { day: 'Вчера', week: 'Миналата седмица', month: 'Миналия месец' }
const STORAGE_KEY = 'prody_turnover_grain'

/** ▲ 12 % / ▼ 8 % / — : arrow and words, never colour alone. */
export function ChangeBadge({ change, className }: { change: Change; className?: string }) {
  const { pct } = change
  if (pct == null) return <span className={cn('inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600', className)}><Minus className="h-3 w-3" aria-hidden />няма с какво</span>
  const up = pct > 0
  const flat = Math.abs(pct) < 0.5
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
      flat ? 'bg-slate-100 text-slate-700' : up ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800', className)}
      title={`${change.currentLabel}: ${eur(change.current)} · ${change.previousLabel}: ${eur(change.previous)}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {flat ? 'без промяна' : `${up ? '+' : '−'}${Math.abs(pct).toLocaleString('bg-BG')} %`}
    </span>
  )
}

/** Tiny columns, one per finished period: the shape of a store's trend. */
function Spark({ values, color, label }: { values: number[]; color: string; label: string }) {
  const max = Math.max(1, ...values)
  const w = 100 / values.length
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="h-7 w-full" role="img" aria-label={label}>
      {values.map((v, i) => {
        const h = Math.max(v > 0 ? 1.5 : 0, (v / max) * 26)
        return <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={28 - h} height={h} rx={0.8} fill={color} opacity={i === values.length - 1 ? 1 : 0.55} />
      })}
    </svg>
  )
}

function useIsPhone() {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px)')
    const on = () => setPhone(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

/**
 * Оборот по обекти и общо, по дни, седмици или месеци (Табло).
 * withProfit: CEO only („Развитие“), adds profit and margin.
 */
export function TurnoverSection({ withProfit = false, title = 'Как се движат обектите' }: { withProfit?: boolean; title?: string }) {
  const router = useRouter()
  const phone = useIsPhone()
  const [grain, setGrain] = useState<Grain>('week')
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const latest = useRef(0)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === 'day' || saved === 'week' || saved === 'month') setGrain(saved)
    } catch { /* private window */ }
  }, [])

  useEffect(() => {
    const id = ++latest.current
    setLoading(true)
    setError('')
    fetch(`/api/reports/turnover?grain=${grain}${withProfit ? '&profit=1' : ''}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Грешка при зареждане')
        return d
      })
      .then(d => { if (id === latest.current) setData(d) })
      .catch(e => { if (id === latest.current) setError(e instanceof Error ? e.message : 'Грешка при зареждане') })
      .finally(() => { if (id === latest.current) setLoading(false) })
  }, [grain, withProfit])

  const pick = (g: Grain) => {
    setGrain(g)
    try { localStorage.setItem(STORAGE_KEY, g) } catch { /* private window */ }
  }

  const view = useMemo(() => {
    if (!data || data.grain !== grain) return null
    const n = data.periods.length
    const last = data.periods[n - 2]
    const current = data.periods[n - 1]
    const totalRows = data.periods.map((p, i) => ({
      key: p.key, short: p.short, label: p.label, partial: p.partial,
      amount: data.total.values[i],
      profit: data.total.profit?.[i] ?? null,
    }))
    // The lines leave out the current period: half a week would read as a fall.
    const lineRows = data.periods.slice(0, -1).map((p, i) => ({
      short: p.short, label: p.label,
      ...Object.fromEntries(data.stores.map(s => [s.id, data.byStore[s.id].values[i]])),
    }))
    const stores = [...data.stores].sort((a, b) =>
      data.byStore[b.id].lastChange.current - data.byStore[a.id].lastChange.current || a.name.localeCompare(b.name, 'bg'))
    return { last, current, totalRows, lineRows, stores, n }
  }, [data, grain])

  const lastIdx = view ? view.n - 2 : 0

  return (
    <section className="space-y-3" aria-labelledby={title ? 'turnover-title' : undefined} aria-label={title ? undefined : 'Оборот'}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          {title && <SectionTitle><span id="turnover-title">{title}</span></SectionTitle>}
          <Meta>Оборот общо и по магазини. Натиснете стълб или магазин, за да видите продажбите.</Meta>
        </div>
        <div className="inline-flex rounded-lg border bg-white p-0.5" role="group" aria-label="Период">
          {GRAINS.map(g => (
            <button key={g} type="button" onClick={() => pick(g)} aria-pressed={grain === g}
              className={cn('h-9 rounded-md px-3 text-sm', grain === g ? 'bg-primary text-primary-foreground' : 'text-slate-600 hover:bg-slate-100')}>
              {GRAIN_LABEL[g]}
            </button>
          ))}
        </div>
      </div>

      {error && <Note tone="danger">{error}</Note>}
      {!view && !error && (
        <Card><CardContent className="flex h-40 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Зареждане…
        </CardContent></Card>
      )}

      {view && data && (
        <div className={cn('space-y-3 transition-opacity', loading && 'opacity-60')}>
          {/* The two numbers to read first */}
          <div className={cn('grid gap-3', withProfit ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2')}>
            <Card>
              <CardContent className="p-3 sm:p-4">
                <Meta>{NOW_WORD[grain]} досега</Meta>
                <div className="mt-0.5 text-2xl font-bold tabular-nums">{eur(data.total.soFar.current)}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ChangeBadge change={data.total.soFar} />
                  <Meta as="span">спрямо {data.total.soFar.previousLabel}: {eur(data.total.soFar.previous)}</Meta>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3 sm:p-4">
                <Meta>{LAST_WORD[grain]} · {view.last.label}</Meta>
                <div className="mt-0.5 text-2xl font-bold tabular-nums">{eur(data.total.lastChange.current)}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ChangeBadge change={data.total.lastChange} />
                  <Meta as="span">спрямо {data.total.lastChange.previousLabel}: {eur(data.total.lastChange.previous)}</Meta>
                </div>
              </CardContent>
            </Card>
            {withProfit && (
              <>
                <Card>
                  <CardContent className="p-3 sm:p-4">
                    <Meta>Печалба · {view.last.label}</Meta>
                    <div className="mt-0.5 text-2xl font-bold tabular-nums">{eur(data.total.profit?.[lastIdx])}</div>
                    <Meta className="mt-1">преди това: {eur(data.total.profit?.[lastIdx - 1])}</Meta>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3 sm:p-4">
                    <Meta>Марж · {view.last.label}</Meta>
                    <div className="mt-0.5 text-2xl font-bold tabular-nums">
                      {data.total.marginPct?.[lastIdx] == null ? '—' : `${data.total.marginPct[lastIdx]!.toLocaleString('bg-BG')} %`}
                    </div>
                    <Meta className="mt-1">
                      {data.total.costCoverage?.[lastIdx] != null && data.total.costCoverage[lastIdx]! < 99
                        ? `покупна цена има за ${data.total.costCoverage[lastIdx]!.toLocaleString('bg-BG')} % от оборота`
                        : 'от оборота с известна покупна цена'}
                    </Meta>
                  </CardContent>
                </Card>
              </>
            )}
          </div>

          {/* Total per period */}
          <Card>
            <CardContent className="p-3 sm:p-4">
              <SectionTitle count={`${GRAIN_LABEL[grain].toLowerCase()}, последният е досега`}>Общо</SectionTitle>
              <div className="mt-2">
                <ResponsiveContainer width="100%" height={phone ? 200 : 240}>
                  <BarChart data={view.totalRows} barGap={2} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="#e5e7eb" />
                    <XAxis dataKey="short" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }}
                      interval={phone ? 'preserveStartEnd' : 0} minTickGap={phone ? 18 : 4} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={phone ? 44 : 56}
                      tickFormatter={v => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} />
                    <Tooltip cursor={{ fill: '#f1f5f9' }} content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const r = payload[0].payload as (typeof view.totalRows)[number]
                      return (
                        <div className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
                          <div className="font-medium text-slate-900">{r.label}{r.partial ? ' (досега)' : ''}</div>
                          <div className="tabular-nums text-slate-700">Оборот: <b>{eur(r.amount)}</b></div>
                          {withProfit && <div className="tabular-nums text-slate-700">Печалба: <b>{eur(r.profit)}</b></div>}
                          <div className="mt-1 text-slate-500">Натиснете за продажбите</div>
                        </div>
                      )
                    }} />
                    {withProfit && <Legend verticalAlign="top" height={24} iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={v => <span style={{ color: '#334155' }}>{v}</span>} />}
                    <Bar dataKey="amount" name="Оборот" fill={TOTAL} radius={[4, 4, 0, 0]} maxBarSize={40} cursor="pointer"
                      onClick={(_, i) => router.push(salesHref(data.periods[i]))}>
                      {view.totalRows.map(r => <Cell key={r.key} fill={TOTAL} fillOpacity={r.partial ? 0.4 : 1} />)}
                    </Bar>
                    {withProfit && (
                      <Bar dataKey="profit" name="Печалба" fill={PROFIT} radius={[4, 4, 0, 0]} maxBarSize={40}>
                        {view.totalRows.map(r => <Cell key={r.key} fill={PROFIT} fillOpacity={r.partial ? 0.4 : 1} />)}
                      </Bar>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Each store */}
          <Card>
            <CardContent className="space-y-3 p-3 sm:p-4">
              <SectionTitle count={`${view.last.label} спрямо преди това`}>По магазини</SectionTitle>
              <ul className="divide-y">
                {view.stores.map(s => {
                  const ser = data.byStore[s.id]
                  const done = ser.values.slice(0, -1)
                  return (
                    <li key={s.id}>
                      <Link href={salesHref(view.last, s.id)} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,12rem)_7rem_minmax(0,1fr)_minmax(0,9rem)_auto]">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(s) }} aria-hidden />
                          <span className="truncate font-medium text-slate-900">{s.name}</span>
                        </span>
                        <span className="text-right text-base font-semibold tabular-nums sm:order-none">{eur(ser.lastChange.current)}</span>
                        <span className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 sm:col-span-1">
                          <ChangeBadge change={ser.lastChange} />
                          <Meta as="span">{NOW_WORD[grain].toLowerCase()} досега {eur(ser.soFar.current)}</Meta>
                          {withProfit && (
                            <Meta as="span" className="text-slate-700">
                              печалба {eur(ser.profit?.[lastIdx])}{ser.marginPct?.[lastIdx] != null ? ` · марж ${ser.marginPct[lastIdx]!.toLocaleString('bg-BG')} %` : ''}
                            </Meta>
                          )}
                        </span>
                        <span className="col-span-2 sm:col-span-1">
                          <Spark values={done} color={colorOf(s)} label={`${s.name}: ${done.map(v => Math.round(v)).join(', ')} €`} />
                        </span>
                        <ChevronRight className="hidden h-4 w-4 text-slate-400 group-hover:text-slate-700 sm:block" aria-hidden />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </CardContent>
          </Card>

          {/* CEO: each seller */}
          {withProfit && data.bySeller && data.sellers && (
            <Card>
              <CardContent className="space-y-3 p-3 sm:p-4">
                <SectionTitle count={`${view.last.label} спрямо преди това`}>По служители</SectionTitle>
                {data.sellers.length === 0 ? <Meta>Няма продажби за периода.</Meta> : (
                  <ul className="divide-y">
                    {[...data.sellers]
                      .filter(p => data.bySeller![p.id])
                      .sort((a, b) => data.bySeller![b.id].lastChange.current - data.bySeller![a.id].lastChange.current || a.name.localeCompare(b.name, 'bg'))
                      .map(p => {
                        const ser = data.bySeller![p.id]
                        const done = ser.values.slice(0, -1)
                        const home = data.stores.find(s => s.id === p.store_id)
                        return (
                          <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,12rem)_7rem_minmax(0,1fr)_minmax(0,9rem)]">
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-slate-900">{p.name}</span>
                              {home && <Meta as="span" className="block truncate">{home.name}</Meta>}
                            </span>
                            <span className="text-right text-base font-semibold tabular-nums">{eur(ser.lastChange.current)}</span>
                            <span className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 sm:col-span-1">
                              <ChangeBadge change={ser.lastChange} />
                              <Meta as="span">{NOW_WORD[grain].toLowerCase()} досега {eur(ser.soFar.current)}</Meta>
                              {ser.profit?.[lastIdx] != null && <Meta as="span" className="text-slate-700">печалба {eur(ser.profit[lastIdx])}</Meta>}
                            </span>
                            <span className="col-span-2 sm:col-span-1">
                              <Spark values={done} color="#64748b" label={`${p.name}: ${done.map(v => Math.round(v)).join(', ')} €`} />
                            </span>
                          </li>
                        )
                      })}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {/* The stores side by side */}
          {view.stores.length > 1 && (
            <Card>
              <CardContent className="p-3 sm:p-4">
                <SectionTitle count="без текущия период, който още не е свършил">Магазините един до друг</SectionTitle>
                <div className="mt-2">
                  <ResponsiveContainer width="100%" height={phone ? 240 : 280}>
                    <LineChart data={view.lineRows} margin={{ top: 4, right: 20, bottom: 0, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e5e7eb" />
                      <XAxis dataKey="short" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }}
                        interval={phone ? 'preserveStartEnd' : 0} minTickGap={phone ? 18 : 4} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} width={phone ? 44 : 56}
                        tickFormatter={v => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} />
                      <Tooltip content={({ active, payload }) => {
                        if (!active || !payload?.length) return null
                        const row = payload[0].payload as { label: string }
                        const items = [...payload].sort((a, b) => Number(b.value) - Number(a.value))
                        return (
                          <div className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
                            <div className="mb-1 font-medium text-slate-900">{row.label}</div>
                            {items.map(it => (
                              <div key={String(it.dataKey)} className="flex items-center justify-between gap-4 tabular-nums text-slate-700">
                                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: it.color }} />{it.name}</span>
                                <b>{eur(Number(it.value))}</b>
                              </div>
                            ))}
                          </div>
                        )
                      }} />
                      <Legend iconType="circle" wrapperStyle={{ fontSize: 12, paddingTop: 4 }} formatter={v => <span style={{ color: '#334155' }}>{v}</span>} />
                      {data.stores.map(s => (
                        <Line key={s.id} type="monotone" dataKey={s.id} name={s.name} stroke={colorOf(s)} strokeWidth={2}
                          dot={{ r: 3, strokeWidth: 0, fill: colorOf(s) }} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <Hint small className="mt-2">Линия, която пада, докато другите растат, показва обекта, на който да обърнете внимание.</Hint>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </section>
  )
}
