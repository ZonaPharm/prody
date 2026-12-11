'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Fold } from '@/components/ui/fold'
import { Empty, Meta, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { rangeLabel, type Range } from '@/lib/ceo/period'
import type { ExternalStorageCard } from '@/lib/ceo/external-storage'

type Data = { range: Range; stores: ExternalStorageCard[]; productNames: Record<string, string> }

const eur = (v: number) => `${v.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const units = (v: number) => `${v.toLocaleString('bg-BG')} бр.`

/**
 * „Развитие“: what we keep in Телекомплект (any външен склад). Stock at
 * purchase price: it is ours, not sold. Hidden while there is no such store.
 */
export function ExternalStorageSection({ range }: { range: Range }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const latest = useRef(0)

  useEffect(() => {
    const id = ++latest.current
    setLoading(true)
    setError('')
    fetch(`/api/ceo/external-storage?from=${range.from}&to=${range.to}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Грешка при зареждане')
        return d
      })
      .then(d => { if (id === latest.current) setData(d) })
      .catch(e => { if (id === latest.current) setError(e instanceof Error ? e.message : 'Грешка при зареждане') })
      .finally(() => { if (id === latest.current) setLoading(false) })
  }, [range.from, range.to])

  if (data && data.stores.length === 0 && !error) return null
  const names = data?.stores.map(s => s.name).join(', ') || 'Външен склад'
  const total = data?.stores.reduce((a, s) => a + s.value, 0) ?? 0
  const totalUnits = data?.stores.reduce((a, s) => a + s.units, 0) ?? 0

  return (
    <Fold id="ceo-external" title={`Склад ${names}`}
      count={data ? `${units(totalUnits)} · ${eur(total)}` : undefined}
      hint="Какво имаме там сега (по покупна цена), какво е внесено и изнесено и какво е изписано към клиенти.">
      {error && <Note tone="danger">{error}</Note>}
      {!data && !error && (
        <Card><CardContent className="flex h-24 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Зареждане…
        </CardContent></Card>
      )}
      {data && (
        <div className={cn('space-y-3', loading && 'opacity-60')}>
          {data.stores.map(s => (
            <Card key={s.id}>
              <CardContent className="space-y-3 p-3 sm:p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Fact label="Сега там" value={units(s.units)} sub={`${s.products} продукта`} />
                  <Fact label="Стойност" value={eur(s.value)} sub={s.unitsWithoutCost ? `${units(s.unitsWithoutCost)} без покупна цена` : 'по покупна цена'} />
                  <Fact label="Внесено" value={units(s.period.in)} sub={rangeLabel(data.range)} />
                  <Fact label="Изнесено" value={units(s.period.out)} sub={rangeLabel(data.range)} />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Най-много бройки там</p>
                    {s.top.length === 0 ? <Empty>Няма стока.</Empty> : (
                      <ul className="space-y-1 text-sm">
                        {s.top.map(t => (
                          <li key={t.productId} className="flex justify-between gap-2">
                            <span className="min-w-0 truncate">{data.productNames[t.productId] || '—'}</span>
                            <span className="shrink-0 tabular-nums">{units(t.units)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Изписано към клиенти</p>
                    {s.dispatched.count === 0 ? <Empty>Нищо за периода.</Empty> : (
                      <>
                        <Meta>{s.dispatched.count} изписвания, {units(s.dispatched.units)}{s.dispatched.value > 0 ? `, ${eur(s.dispatched.value)} по фактурите` : ''}</Meta>
                        <ul className="space-y-1 text-sm">
                          {s.dispatched.clients.slice(0, 5).map(c => (
                            <li key={c.name} className="flex justify-between gap-2">
                              <span className="min-w-0 truncate">{c.name}</span>
                              <span className="shrink-0 tabular-nums">{units(c.units)}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <Link className="text-primary hover:underline" href={`/inventory/movements?store=${s.id}&from=${data.range.from}&to=${data.range.to}`}>Всичко и движенията</Link>
                  <Link className="text-primary hover:underline" href={`/deliveries/client-dispatch?store=${s.id}`}>Изписвания към клиенти</Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </Fold>
  )
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border p-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}
