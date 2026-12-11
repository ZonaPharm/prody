'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Fold } from '@/components/ui/fold'
import { Empty, Hint, Meta, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { formatTripNumber } from '@/lib/deliveries/format'
import { whenText } from '@/lib/deliveries/notify-text'
import { REJECT_DAYS, linesText, planRows, type MoveSuggestion, type OrderSuggestion, type Suggestions } from '@/lib/ceo/suggestions'
import { showNextStep } from '@/components/next-step/next-step'
import { afterPickupApproved, afterSuggestedOrder } from '@/lib/next-step/ceo-suggestions'
import { formatPickupNumber, isOpen, pickupHref, stageLabel, units, type Pickup } from '@/lib/pickups/pickups'

type Proposal = { trip_id: string; trip_number: number; driver_id: string | null; driver_name: string | null; date: string | null } | null
type Move = MoveSuggestion & { proposal: Proposal }
type Data = Omit<Suggestions, 'moves'> & {
  moves: Move[]
  stores: { id: string; name: string }[]
  drivers: { id: string; name: string; driver: boolean }[]
  pickups: Pickup[]
  today: string
}

const daysText = (d: number) => (d <= 0 ? 'вече свърши' : d === 1 ? 'стига за 1 ден' : `стига за ${d} дни`)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

async function decide(body: unknown): Promise<{ ok: boolean; data: any }> {
  const res = await fetch('/api/ceo/suggestions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ok: res.ok, data: await res.json().catch(() => ({})) }
}

/**
 * „Предложения“ on „Развитие“ (Владимир, 2026-12-11): Prody proposes, the CEO
 * decides. A short line per proposal; opening it shows the products, a tick to
 * leave one out, and „Одобри“ / „Откажи“. Nothing is ordered or moved by itself.
 */
export function SuggestionsSection() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, React.ReactNode>>({})

  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    fetch('/api/ceo/suggestions', { cache: 'no-store' })
      .then(async res => {
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(d?.error || 'Предложенията не се заредиха')
        if (live) setData(d)
      })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Предложенията не се заредиха') })
    return () => { live = false }
  }, [round])
  const load = () => { setError(null); setRound(r => r + 1) }

  const storeName = useMemo(() => new Map((data?.stores ?? []).map(s => [s.id, s.name])), [data])
  const orders = (data?.orders ?? []).filter(o => !done[o.key])
  const moves = (data?.moves ?? []).filter(m => !done[m.key])
  const going = (data?.pickups ?? []).filter(isOpen)
  const count = data
    ? [orders.length ? plural(orders.length, 'поръчка', 'поръчки') : null,
       moves.length ? plural(moves.length, 'прехвърляне', 'прехвърляния') : null,
       going.length ? `${going.length} в движение` : null].filter(Boolean).join(' · ') || 'няма нови'
    : error ? 'не се заредиха' : 'зареждат се…'

  const finish = (key: string, node: React.ReactNode) => setDone(d => ({ ...d, [key]: node }))

  return (
    <Fold id="ceo-suggestions" defaultOpen title="Предложения" count={count}
      hint="Prody предлага поръчки към доставчици и прехвърляния между обекти. Вие одобрявате или отказвате.">
      <div className="space-y-4 px-3 pb-4 sm:px-4">
        {error && <Note tone="danger">{error} <button className="underline" onClick={load}>Опитай пак</button></Note>}
        {!data && !error && <Meta className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Смятам по продажбите и наличностите…</Meta>}

        {Object.entries(done).map(([k, node]) => <Note key={k} tone="success">{node}</Note>)}

        {data && (
          <>
            <section className="space-y-2" aria-labelledby="sg-orders">
              <h3 id="sg-orders" className="text-base font-semibold text-slate-900">Поръчки към доставчици</h3>
              {orders.length === 0
                ? <Empty className="py-3">Нищо не свършва в следващите 3 седмици.</Empty>
                : <ul className="space-y-2">{orders.map(o => (
                    <OrderCard key={o.key} s={o} storeName={storeName} onDone={node => finish(o.key, node)} />
                  ))}</ul>}
              {data.noSupplier.length > 0 && (
                <details className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-sm">
                  <summary className="cursor-pointer text-amber-900">
                    {plural(data.noSupplier.length, 'продукт свършва', 'продукта свършват')}, но не знам от кой доставчик
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {data.noSupplier.slice(0, 30).map(p => (
                      <li key={p.product_id} className="text-slate-700">{p.name} <span className="text-slate-500">· {daysText(p.days_left)}</span></li>
                    ))}
                  </ul>
                  <Hint small className="mt-2">Доставчикът идва от последната доставка или поръчка на продукта. Сложете го в поръчка веднъж и следващия път ще се предложи сам.</Hint>
                </details>
              )}
            </section>

            <section className="space-y-2" aria-labelledby="sg-moves">
              <h3 id="sg-moves" className="text-base font-semibold text-slate-900">Прехвърляния между обекти</h3>
              {moves.length === 0
                ? <Empty className="py-3">Няма стока, която стои в един обект, а свършва в друг.</Empty>
                : <ul className="space-y-2">{moves.map(m => (
                    <MoveCard key={m.key} s={m} drivers={data.drivers} today={data.today} onDone={node => finish(m.key, node)} />
                  ))}</ul>}
            </section>

            {data.pickups.length > 0 && (
              <section className="space-y-2" aria-labelledby="sg-going">
                <h3 id="sg-going" className="text-base font-semibold text-slate-900">Одобрени прехвърляния</h3>
                <ul className="divide-y rounded-lg border">
                  {data.pickups.map(p => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <Link href={pickupHref(p.id, true)} className="min-w-0 font-medium text-slate-900 hover:underline">
                        {formatPickupNumber(p.number)} {p.from_name} → {p.to_name}
                      </Link>
                      <span className="flex items-center gap-2 text-slate-600">
                        <span>{linesText(p.lines.length, units(p))}</span>
                        <span className={cn('rounded-full border px-2 py-0.5 text-xs',
                          p.status === 'cancelled' ? 'border-slate-200 text-slate-500'
                            : isOpen(p) ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
                          {stageLabel(p)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Fold>
  )
}

function Decision({ busy, onApprove, approveText, onReject, disabled }: {
  busy: string | null
  onApprove: () => void
  approveText: string
  onReject: (reason: string) => void
  disabled?: boolean
}) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  if (rejecting) {
    return (
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <label className="block space-y-1 text-sm">
          <span className="text-slate-700">Защо? (по желание)</span>
          <Input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="напр. ще поръчам по-късно" />
        </label>
        <Meta>Няма да се предлага пак {REJECT_DAYS} дни.</Meta>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!!busy} onClick={() => onReject(reason)}>
            {busy === 'reject' && <Loader2 className="h-4 w-4 animate-spin" />} Откажи
          </Button>
          <Button variant="ghost" onClick={() => setRejecting(false)}>Назад</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button className="min-h-11" disabled={!!busy || disabled} onClick={onApprove}>
        {busy === 'approve' && <Loader2 className="h-4 w-4 animate-spin" />} {approveText}
      </Button>
      <Button variant="outline" className="min-h-11" disabled={!!busy} onClick={() => setRejecting(true)}>Откажи</Button>
    </div>
  )
}

function useTicks(ids: string[]) {
  const [off, setOff] = useState<Set<string>>(new Set())
  return {
    on: (id: string) => !off.has(id),
    toggle: (id: string) => setOff(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }),
    chosen: ids.filter(id => !off.has(id)),
  }
}

function Card({ title, meta, children }: { title: React.ReactNode; meta: React.ReactNode; children: React.ReactNode }) {
  return (
    <li>
      <details className="group rounded-lg border bg-white">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-slate-900">{title}</span>
            <span className="block text-xs text-slate-500">{meta}</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-3 border-t px-3 py-3">{children}</div>
      </details>
    </li>
  )
}

function OrderCard({ s, storeName, onDone }: { s: OrderSuggestion; storeName: Map<string, string>; onDone: (n: React.ReactNode) => void }) {
  const ticks = useTicks(s.lines.map(l => l.product_id))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const chosen = s.lines.filter(l => ticks.on(l.product_id))

  const send = async (decision: 'approve' | 'reject', reason?: string) => {
    setBusy(decision); setError(null)
    const r = await decide({
      kind: 'order', decision, supplier_id: s.supplier_id, reason: reason || null,
      lines: chosen.map(l => ({ product_id: l.product_id, qty: l.qty, plan: planRows(l.plan) })),
    })
    setBusy(null)
    if (!r.ok) { setError(r.data?.error ?? 'Не мина. Опитайте пак.'); return }
    if (decision === 'approve') {
      showNextStep(afterSuggestedOrder({
        supplier: s.supplier_name, orderId: r.data?.order_id ?? null, number: r.data?.number ?? null,
        units: chosen.reduce((a, l) => a + l.qty, 0),
      }))
    }
    onDone(decision === 'approve'
      ? <>Чернова {r.data?.number ? `ПР-${r.data.number}` : ''} към {s.supplier_name} е готова.{' '}
          {r.data?.order_id && <Link className="underline" href={`/deliveries/orders/${r.data.order_id}`}>Отвори я</Link>}{' '}
          Админ я преглежда и я праща или отбелязва „Поръчах я сам“.</>
      : <>Отказано: {s.supplier_name}. Няма да се предлага {REJECT_DAYS} дни.</>)
  }

  return (
    <Card title={s.supplier_name}
      meta={`${linesText(s.lines.length, s.units)} · най-спешното ${daysText(s.days_left)}`}>
      <ul className="divide-y rounded-md border">
        {s.lines.map(l => {
          const split = Object.entries(l.plan).filter(([, n]) => n > 0)
          const office = l.qty - split.reduce((a, [, n]) => a + n, 0)
          return (
            <li key={l.product_id} className={cn('px-3 py-2', !ticks.on(l.product_id) && 'opacity-50')}>
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={ticks.on(l.product_id)} onChange={() => ticks.toggle(l.product_id)}
                  aria-label={`Включи ${l.name}`} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words text-sm text-slate-900">{l.name}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{l.qty} бр.</span>
                  </span>
                  <Meta>Продадени {l.sold} за 30 дни · има {l.have}{l.ordered ? ` · поръчани ${l.ordered}` : ''} · {daysText(l.days_left)}</Meta>
                  <Meta>За обектите: {[...split.map(([id, n]) => `${storeName.get(id) ?? '—'} ${n}`), office > 0 ? `Офис ${office}` : null].filter(Boolean).join(' · ') || 'всичко в Офис'}</Meta>
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <Hint small>„Одобри“ прави само чернова. Нищо не се праща на доставчика, докато админ не я прегледа.</Hint>
      {error && <Note tone="danger" small>{error}</Note>}
      <Decision busy={busy} disabled={chosen.length === 0} approveText={`Одобри: чернова ПР (${linesText(chosen.length, chosen.reduce((a, l) => a + l.qty, 0))})`}
        onApprove={() => send('approve')} onReject={r => send('reject', r)} />
    </Card>
  )
}

function MoveCard({ s, drivers, today, onDone }: { s: Move; drivers: Data['drivers']; today: string; onDone: (n: React.ReactNode) => void }) {
  const ticks = useTicks(s.lines.map(l => l.product_id))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [driver, setDriver] = useState(s.proposal?.driver_id ?? '')
  const [date, setDate] = useState(s.proposal?.date ?? '')
  const [withTrip, setWithTrip] = useState(!!s.proposal)
  const chosen = s.lines.filter(l => ticks.on(l.product_id))

  const send = async (decision: 'approve' | 'reject', reason?: string) => {
    setBusy(decision); setError(null)
    const r = await decide({
      kind: 'transfer', decision, from_store_id: s.from_store_id, to_store_id: s.to_store_id, reason: reason || null,
      lines: chosen.map(l => ({ product_id: l.product_id, qty: l.qty })),
      driver_id: driver || null, planned_date: date || null, trip_id: withTrip && s.proposal ? s.proposal.trip_id : null,
    })
    setBusy(null)
    if (!r.ok) { setError(r.data?.error ?? 'Не мина. Опитайте пак.'); return }
    if (decision === 'approve' && r.data?.pickup_id) {
      showNextStep(afterPickupApproved({
        id: r.data.pickup_id, number: r.data.number ?? null, from: s.from_name, to: s.to_name,
        units: chosen.reduce((a, l) => a + l.qty, 0),
        driver: drivers.find(d => d.id === driver)?.name ?? null, date: date || null,
        tripNumber: withTrip && s.proposal ? s.proposal.trip_number : null,
      }, today))
    }
    onDone(decision === 'approve'
      ? <>Одобрено: {s.from_name} → {s.to_name} ({formatPickupNumber(r.data?.number)}). {s.from_name} получава задача да отдели стоката{driver ? ', шофьорът да я вземе' : ', Офис да избере шофьор'}.{' '}
          {r.data?.pickup_id && <Link className="underline" href={pickupHref(r.data.pickup_id, true)}>Проследи</Link>}</>
      : <>Отказано: {s.from_name} → {s.to_name}. Няма да се предлага {REJECT_DAYS} дни.</>)
  }

  return (
    <Card title={`${s.from_name} → ${s.to_name}`} meta={linesText(s.lines.length, s.units)}>
      <ul className="divide-y rounded-md border">
        {s.lines.map(l => (
          <li key={l.product_id} className={cn('px-3 py-2', !ticks.on(l.product_id) && 'opacity-50')}>
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={ticks.on(l.product_id)} onChange={() => ticks.toggle(l.product_id)}
                aria-label={`Включи ${l.name}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words text-sm text-slate-900">{l.name}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{l.qty} бр.</span>
                </span>
                <Meta>{s.from_name}: има {l.from_qty}, продадени {l.from_sold} за 60 дни</Meta>
                <Meta>{s.to_name}: има {l.to_qty}, продадени {l.to_sold} за 30 дни{l.to_days_left != null ? ` · ${daysText(l.to_days_left)}` : ''}</Meta>
              </span>
            </label>
          </li>
        ))}
      </ul>

      <div className="space-y-2 rounded-md border bg-slate-50 p-3">
        <p className="text-sm font-medium text-slate-900">Кой и кога ще го вземе от {s.from_name}</p>
        {s.proposal ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={withTrip} onChange={e => setWithTrip(e.target.checked)} />
            <span>С курс {formatTripNumber(s.proposal.trip_number)}, който и без това ходи до {s.from_name}
              {s.proposal.driver_name ? ` (${s.proposal.driver_name}${s.proposal.date ? `, ${whenText(s.proposal.date, null, today)}` : ''})` : ''}</span>
          </label>
        ) : <Meta>Няма курс, който да ходи до {s.from_name}. Изберете шофьор и ден, или оставете празно и Офис ще избере.</Meta>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <select className="h-10 w-full min-w-0 rounded-md border bg-white px-2 text-sm" value={driver} onChange={e => setDriver(e.target.value)} aria-label="Шофьор">
            <option value="">Шофьор: Офис ще избере</option>
            {drivers.map(d => <option key={d.id} value={d.id}>{d.name}{d.driver ? ' (шофьор)' : ''}</option>)}
          </select>
          <Input type="date" className="h-10" value={date} min={today} onChange={e => setDate(e.target.value)} aria-label="Кога" />
        </div>
      </div>
      <Hint small>След одобрение: {s.from_name} отделя стоката, шофьорът я носи в Офис, Офис я праща към {s.to_name} заедно с друга пратка или отделно. Всяка стъпка е задача.</Hint>
      {error && <Note tone="danger" small>{error}</Note>}
      <Decision busy={busy} disabled={chosen.length === 0} approveText={`Одобри (${linesText(chosen.length, chosen.reduce((a, l) => a + l.qty, 0))})`}
        onApprove={() => send('approve')} onReject={r => send('reject', r)} />
    </Card>
  )
}
