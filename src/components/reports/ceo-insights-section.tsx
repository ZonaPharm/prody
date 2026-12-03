'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { formatDateBg } from '@/lib/date-input'
import type { StaleSummary, Strength, TopProduct } from '@/lib/reports/ceo-insights'

type Data = {
  days: number
  staleDays: number
  stores: { id: string; name: string; slot: number }[]
  productNames: Record<string, string>
  sellerNames: Record<string, string>
  top: Record<string, TopProduct[]>
  strengths: Record<string, Strength[]>
  stale: Record<string, StaleSummary>
}

const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`
const n1 = (v: number) => v.toLocaleString('bg-BG', { maximumFractionDigits: 1 })

/** „Развитие“ (CEO): what sells where, who sells what more, what stagnates. */
export function CeoInsightsSection() {
  const [days, setDays] = useState<30 | 90>(30)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const latest = useRef(0)

  useEffect(() => {
    const id = ++latest.current
    setLoading(true)
    setError('')
    fetch(`/api/reports/ceo-insights?days=${days}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Грешка при зареждане')
        return d
      })
      .then(d => { if (id === latest.current) setData(d) })
      .catch(e => { if (id === latest.current) setError(e instanceof Error ? e.message : 'Грешка при зареждане') })
      .finally(() => { if (id === latest.current) setLoading(false) })
  }, [days])

  const name = (id: string) => data?.productNames[id] || '—'
  const storeName = (id: string) => data?.stores.find(s => s.id === id)?.name || '—'
  const dot = (id: string) => {
    const s = data?.stores.find(x => x.id === id)
    return s ? SERIES[s.slot % SERIES.length] : '#94a3b8'
  }
  const storesWith = (rec: Record<string, unknown> | undefined) =>
    (data?.stores || []).filter(s => rec && rec[s.id])

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <SectionTitle>Какво се продава, от кого и какво стои</SectionTitle>
          <Meta>Продажбите за последните {days} дни. Застоялата стока е тази, която е в обекта поне {data?.staleDays ?? 60} дни и не е продавана там през това време.</Meta>
        </div>
        <div className="inline-flex rounded-lg border bg-white p-0.5" role="group" aria-label="Период">
          {([30, 90] as const).map(d => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
              className={cn('h-9 rounded-md px-3 text-sm', days === d ? 'bg-primary text-primary-foreground' : 'text-slate-600 hover:bg-slate-100')}>
              {d} дни
            </button>
          ))}
        </div>
      </div>

      {error && <Note tone="danger">{error}</Note>}
      {!data && !error && (
        <Card><CardContent className="flex h-32 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Зареждане…
        </CardContent></Card>
      )}

      {data && (
        <div className={cn('space-y-3', loading && 'opacity-60')}>
          {/* Stagnant stock first: it is money standing still. */}
          <Card>
            <CardContent className="space-y-3 p-3 sm:p-4">
              <SectionTitle count={Object.keys(data.stale).length ? `${eur(Object.values(data.stale).reduce((n, s) => n + s.value, 0))} по покупна цена` : undefined}>Какво застоява</SectionTitle>
              {storesWith(data.stale).length === 0 ? <Empty>Нищо не застоява.</Empty> : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {storesWith(data.stale).map(s => {
                    const st = data.stale[s.id]
                    return (
                      <div key={s.id} className="rounded-lg border p-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2 font-medium text-slate-900">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot(s.id) }} aria-hidden />
                            <span className="truncate">{s.name}</span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums">{eur(st.value)}</span>
                        </div>
                        <Meta>{st.count} продукта, {st.units} бр.</Meta>
                        <ul className="mt-2 space-y-1.5 text-sm">
                          {st.top.map(p => (
                            <li key={p.product_id} className="flex items-baseline justify-between gap-3">
                              <span className="min-w-0">
                                <span className="block truncate">{name(p.product_id)}</span>
                                <Meta as="span" className="block">
                                  {p.units} бр. · {p.last_sale ? `последна продажба тук ${formatDateBg(p.last_sale)}` : 'не е продаван тук'}
                                </Meta>
                              </span>
                              <span className="shrink-0 tabular-nums text-slate-700">{eur(p.value)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-3 p-3 sm:p-4">
              <SectionTitle>Кой какво продава повече от колегите</SectionTitle>
              <Meta>Спрямо колегите в същия магазин: колко бройки е продал и колко би продал при обичайния за магазина дял.</Meta>
              {Object.keys(data.strengths).length === 0 ? <Empty>Няма достатъчно продажби за сравнение.</Empty> : (
                <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
                  {Object.entries(data.strengths)
                    .sort((a, b) => (data.sellerNames[a[0]] || '').localeCompare(data.sellerNames[b[0]] || '', 'bg'))
                    .map(([seller, list]) => (
                      <li key={seller}>
                        <div className="text-sm font-medium text-slate-900">{data.sellerNames[seller] || '—'}</div>
                        <ul className="mt-1 space-y-1">
                          {list.map(p => (
                            <li key={`${p.store_id}-${p.product_id}`} className="flex items-baseline justify-between gap-3 text-sm">
                              <span className="min-w-0">
                                <span className="block truncate">{name(p.product_id)}</span>
                                <Meta as="span" className="block">{storeName(p.store_id)} · {p.units} бр., обичайно ~{n1(p.expected)}</Meta>
                              </span>
                              <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-800">{n1(p.times)}×</span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-3 p-3 sm:p-4">
              <SectionTitle>Какво се продава къде</SectionTitle>
              {storesWith(data.top).length === 0 ? <Empty>Няма продажби за периода.</Empty> : (
                <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
                  {storesWith(data.top).map(s => {
                    const list = data.top[s.id]
                    const max = Math.max(1, ...list.map(p => p.revenue))
                    return (
                      <div key={s.id}>
                        <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: dot(s.id) }} aria-hidden />{s.name}
                        </div>
                        <ol className="mt-1.5 space-y-1.5">
                          {list.map((p, i) => (
                            <li key={p.product_id} className="text-sm">
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate"><span className="mr-1.5 text-xs tabular-nums text-muted-foreground">{i + 1}.</span>{name(p.product_id)}</span>
                                <span className="shrink-0 tabular-nums"><b>{eur(p.revenue)}</b> <Meta as="span">· {p.units} бр.</Meta></span>
                              </div>
                              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                                <div className="h-1.5 rounded-full" style={{ width: `${(p.revenue / max) * 100}%`, background: dot(s.id) }} />
                              </div>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

        </div>
      )}
    </section>
  )
}
