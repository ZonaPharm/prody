'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { showNextStep } from '@/components/next-step/next-step'
import { afterInboxDispatch } from '@/lib/next-step/build'
import { Check, Loader2, PackageMinus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { ProductPicker } from '@/components/deliveries/product-picker'
import { isSureMatch, type DocLine, type MatchedLine, type StoredResult } from '@/lib/inbox/types'
import { dispatchPlan, dispatchSummary, type DispatchStore } from '@/lib/inbox/dispatch-plan'

type Line = {
  index: number
  include: boolean
  product: { id: string; name: string } | null
  match: MatchedLine['match']
  candidates: { id: string; name: string }[]
  quantity: string
  unit_price: number | null
  sure: boolean
  picking: boolean
}

function linesFrom(r: StoredResult): Line[] {
  return r.doc.lines.map((l, i) => {
    const m = r.match.lines.find(x => x.index === i)
    return {
      index: i,
      include: true,
      product: m?.product_id ? { id: m.product_id, name: m.product_name ?? '' } : null,
      match: m?.match ?? 'none',
      candidates: m?.candidates ?? [],
      quantity: l.quantity != null ? String(Math.round(l.quantity)) : '',
      unit_price: m?.unit_cost ?? null,
      sure: isSureMatch(m?.match ?? 'none'),
      picking: false,
    }
  })
}

/**
 * Outgoing document (we sell): the goods are written out to the client from Офис or
 * an external storage. One button after „Какво ще стане“; a shortfall in the external
 * storage is brought from Офис first.
 */
export function DispatchForm({ docId, result, onPoint, extraButtons }: {
  docId: string
  result: StoredResult
  onPoint: (line: DocLine, open?: boolean) => void
  extraButtons: React.ReactNode
}) {
  const router = useRouter()
  const [lines, setLines] = useState<Line[]>(() => linesFrom(result))
  const [client, setClient] = useState(result.doc.buyer.name ?? '')
  const [stores, setStores] = useState<DispatchStore[]>([])
  const [storeId, setStoreId] = useState<string>('')
  const [stock, setStock] = useState<Record<string, Record<string, number>>>({})
  const [topup, setTopup] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState<string[] | null>(null)
  const [ready, setReady] = useState(true)

  const set = (i: number, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.index === i ? { ...l, ...patch } : l)))
  const productIds = useMemo(() => [...new Set(lines.filter(l => l.product).map(l => l.product!.id))].sort().join(','), [lines])

  // Stores, stock per store, and the store this client took from last time.
  useEffect(() => {
    let live = true
    const q = new URLSearchParams({ products: productIds, client: result.doc.buyer.name ?? '' })
    fetch(`/api/inbox/documents/${docId}/dispatch?${q}`).then(r => r.json()).then(d => {
      if (!live || !d?.stores) return
      setStores(d.stores)
      setReady(d.ready !== false)
      setStock(d.stock ?? {})
      setStoreId(prev => prev || d.remembered || d.stores.find((s: DispatchStore) => !s.office)?.id || d.stores[0]?.id || '')
    }).catch(() => {})
    return () => { live = false }
  }, [docId, productIds, result.doc.buyer.name])

  const store = stores.find(s => s.id === storeId) ?? null
  const office = stores.find(s => s.office) ?? null
  const chosen = lines.filter(l => l.include)
  const plan = store ? dispatchPlan(
    chosen.filter(l => l.product && /^\d+$/.test(l.quantity) && Number(l.quantity) > 0).map(l => ({ product_id: l.product!.id, name: l.product!.name, quantity: Number(l.quantity) })),
    stock, store.id, office?.id ?? null, topup,
  ) : []
  const byProduct = new Map(plan.map(p => [p.product_id, p]))

  const problems: string[] = []
  if (!store) problems.push('Изберете склада, от който излиза стоката.')
  if (!client.trim()) problems.push('Напишете клиента.')
  if (!chosen.length) problems.push('Няма отметнат ред.')
  if (chosen.some(l => !l.product)) problems.push('Всеки отметнат ред трябва да има продукт.')
  const unsure = chosen.filter(l => l.product && !l.sure).length
  if (unsure) problems.push(`${unsure === 1 ? '1 ред е намерен' : `${unsure} реда са намерени`} само по име: потвърдете с „Да, това е“ или сменете продукта.`)
  if (chosen.some(l => !/^\d+$/.test(l.quantity) || Number(l.quantity) < 1)) problems.push('Бройките са цели числа от 1 нагоре.')
  if (plan.some(p => p.missing > 0)) problems.push('За някой продукт няма достатъчно (виж „Какво ще стане“).')

  async function dispatch() {
    if (problems.length) { setError(problems.join(' ')); return }
    setBusy('dispatch'); setError('')
    try {
      const res = await fetch(`/api/inbox/documents/${docId}/dispatch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId, client: client.trim(), invoice: result.doc.number, topup,
          lines: chosen.map(l => ({ index: l.index, product_id: l.product!.id, quantity: Number(l.quantity), unit_price: l.unit_price })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Не стана')
      setDone([`Изписано: И-${String(data.number).padStart(6, '0')}.`, ...(data.summary ?? [])])
      if (store) showNextStep(afterInboxDispatch({
        number: data.number, client: client.trim(), store: store.name, office: office?.name ?? null, fromOffice: store.office,
        units: plan.reduce((n, p) => n + p.quantity, 0), topup: plan.reduce((n, p) => n + p.topup, 0),
      }))
      router.refresh()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  if (done) return <Note tone="success">{done.join(' ')}</Note>
  if (!ready) {
    return (
      <div className="space-y-3">
        <Note tone="warn">Изписването към клиент от документ още не е пуснато: идва заедно с „Към клиент“ (Телекомплект). Документът остава за справка. Наличностите не се променят.</Note>
        <div className="flex flex-wrap gap-2">{extraButtons}</div>
      </div>
    )
  }

  return (
    <div className="space-y-3" data-testid="inbox-dispatch">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <SectionTitle className="text-sm">Клиент</SectionTitle>
          <Input value={client} onChange={e => setClient(e.target.value)} maxLength={200} aria-label="Клиент" />
        </div>
        <div className="space-y-1">
          <SectionTitle className="text-sm">Излиза от</SectionTitle>
          <select className="h-10 w-full rounded-md border bg-white px-2 text-sm" value={storeId} onChange={e => setStoreId(e.target.value)} aria-label="Излиза от" disabled={!stores.length}>
            {!stores.length && <option value="">Зарежда…</option>}
            {stores.map(s => <option key={s.id} value={s.id}>{s.name}{s.office ? ' (Офис)' : ' (външен склад)'}</option>)}
          </select>
          {store && !store.office && office && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={topup} onCheckedChange={v => setTopup(v === true)} />
              <span>Каквото не стига тук, първо се прехвърля от {office.name}</span>
            </label>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <SectionTitle className="text-sm" count={`${chosen.length} от ${lines.length}`}>Редове</SectionTitle>
        {lines.length === 0 && <Meta className="italic">Няма разчетени редове.</Meta>}
        <ul className="divide-y rounded-md border">
          {lines.map(l => {
            const d = result.doc.lines[l.index]
            const p = l.product ? byProduct.get(l.product.id) : undefined
            return (
              <li key={l.index} className={cn('space-y-2 p-3', !l.include && 'opacity-60')} onMouseEnter={() => onPoint(d)}>
                <div className="flex items-start gap-2">
                  <Checkbox className="mt-1" checked={l.include} onCheckedChange={v => set(l.index, { include: v === true })} aria-label="Изпиши този ред" />
                  <button type="button" className="min-w-0 break-words text-left text-sm text-slate-600 hover:underline" onClick={() => onPoint(d, true)}>
                    {l.index + 1}. {d.name}{d.code ? ` · ${d.code}` : ''}
                  </button>
                </div>
                {l.include && (
                  <div className="space-y-2 pl-6">
                    {l.product && !l.picking ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="min-w-0 break-words font-medium">{l.product.name}</span>
                        {!l.sure && (
                          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => set(l.index, { sure: true })} data-testid="inbox-confirm-line">
                            <Check className="mr-1 h-3.5 w-3.5" />Да, това е
                          </Button>
                        )}
                        <button type="button" className="text-xs text-primary underline" onClick={() => set(l.index, { picking: true })}>Смени</button>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <ProductPicker placeholder="Търси продукт: име, код или баркод" onPick={pr => set(l.index, { product: { id: pr.id, name: pr.name }, match: 'none', picking: false, sure: true })} />
                        <div className="flex flex-wrap items-center gap-1.5">
                          {l.candidates.filter(c => c.id !== l.product?.id).map(c => (
                            <button key={c.id} type="button" className="rounded-full border px-2 py-0.5 text-xs hover:bg-slate-50"
                              onClick={() => set(l.index, { product: c, match: 'none', picking: false, sure: true })}>{c.name}</button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <label className="flex items-center gap-2 text-sm">Бройки
                        <Input inputMode="numeric" className="h-9 w-24" value={l.quantity} onChange={e => set(l.index, { quantity: e.target.value.replace(/[^\d]/g, '') })} />
                      </label>
                      {p && store && (
                        <Meta as="span" className={cn(p.missing ? 'text-red-700' : p.topup ? 'text-amber-800' : 'text-emerald-800')}>
                          В {store.name} има {p.have}
                          {p.topup ? ` · ${p.topup} от ${office?.name ?? 'Офис'}` : ''}
                          {p.missing ? ` · липсват ${p.missing}` : ''}
                        </Meta>
                      )}
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>

      <div className="space-y-1 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950" data-testid="inbox-summary">
        <SectionTitle className="text-sm">Какво ще стане</SectionTitle>
        <ul className="list-disc space-y-0.5 pl-5">
          {(store && plan.length
            ? dispatchSummary({ client: client.trim(), storeName: store.name, officeName: office?.name ?? null, plan })
            : ['Изберете склада и продуктите.']).map((t, i) => <li key={i}>{t}</li>)}
        </ul>
        <Meta>Записва се в Дневника, когато натиснете бутона.</Meta>
      </div>

      {error && <Note tone="danger">{error}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={dispatch} disabled={!!busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackageMinus className="mr-2 h-4 w-4" />}Изпиши към клиента
        </Button>
        {extraButtons}
      </div>
    </div>
  )
}
