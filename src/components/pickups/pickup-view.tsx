'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Loader2, Truck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { whenText } from '@/lib/deliveries/notify-text'
import { showNextStep } from '@/components/next-step/next-step'
import { afterPickupStep, type PickupStep } from '@/lib/next-step/ceo-suggestions'
import { STAGES, formatPickupNumber, stageIndex, units, type OpenTrip, type Pickup, type PickupAction } from '@/lib/pickups/pickups'

export type PickupCan = Partial<Record<PickupAction, boolean>>

/** The steps one under the other, the current one marked (phone and desktop). */
export function PickupStages({ pickup }: { pickup: Pick<Pickup, 'status' | 'shipment_status'> }) {
  const at = stageIndex(pickup)
  if (at < 0) return <Note tone="warn" small>Вземането е отказано.</Note>
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Докъде е стигнало">
      {STAGES.map((s, i) => (
        <li key={s.key} aria-current={i === at ? 'step' : undefined}
          className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
            i < at ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : i === at ? 'border-sky-300 bg-sky-50 font-semibold text-sky-900'
                : 'border-slate-200 bg-white text-slate-400')}>
          {i < at && <Check className="h-3 w-3" aria-hidden />}{s.label}
        </li>
      ))}
    </ol>
  )
}

async function post(id: string, body: unknown): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(`/api/pickups/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, data }
}

/**
 * One „Вземане“ with only the next step its viewer can do: store A „Отделих ги“,
 * the driver „Взех ги“, Офис the driver and day, then where it goes from Офис.
 */
export function PickupView({ pickup: p, can, drivers = [], trips = [], pickupTrip, shipTrip, today, office }: {
  pickup: Pickup
  can: PickupCan
  drivers?: { id: string; name: string; driver: boolean }[]
  /** Open own trips (for „with a trip that goes to A anyway“). */
  trips?: OpenTrip[]
  pickupTrip?: OpenTrip | null
  shipTrip?: OpenTrip | null
  today: string
  office: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [took, setTook] = useState<Record<string, string>>(() => Object.fromEntries(p.lines.map(l => [l.product_id, String(l.qty)])))
  const [driver, setDriver] = useState(p.driver_id ?? pickupTrip?.driver_id ?? '')
  const [date, setDate] = useState(p.planned_date ?? pickupTrip?.planned_date ?? '')
  const [trip, setTrip] = useState(p.trip_id ?? pickupTrip?.id ?? '')
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')

  const ownTrips = trips.filter(t => !t.carrier)
  const tookUnits = () => p.lines.reduce((a, l) => a + Math.max(0, Math.floor(Number(took[l.product_id]) || 0)), 0)

  /** „Какво следва“ after a step, with what this screen knows. */
  const nextStep = (key: string) => {
    const step: PickupStep | null = key === 'aside' ? 'set_aside' : key === 'plan' ? 'plan' : key === 'picked' ? 'picked'
      : key === 'together' || key === 'alone' ? 'ship' : key === 'cancel' ? 'cancel' : null
    if (!step) return
    const planTrip = ownTrips.find(t => t.id === trip)
    showNextStep(afterPickupStep(step, {
      id: p.id, number: p.number, from: p.from_name, to: p.to_name,
      units: step === 'picked' ? tookUnits() : step === 'ship' ? units(p, true) : units(p),
      driver: step === 'plan' ? (drivers.find(d => d.id === driver)?.name ?? null) : p.driver_name,
      date: step === 'plan' ? (date || null) : p.planned_date,
      tripNumber: step === 'plan' ? (planTrip?.number ?? null) : p.trip_number,
    }, today, { office, together: key === 'together' }))
  }

  const run = async (key: string, body: unknown, message: string) => {
    setBusy(key); setError(null); setDone(null)
    const r = await post(p.id, body)
    setBusy(null)
    if (!r.ok) { setError(r.data?.error ?? 'Не мина. Опитайте пак.'); return null }
    setDone(message)
    nextStep(key)
    router.refresh()
    return r.data
  }

  const picked = p.status === 'picked' || p.status === 'shipped'

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-2xl font-bold text-slate-900">Вземане {formatPickupNumber(p.number)}</h1>
          <span className="text-lg text-slate-700">{p.from_name} → {p.to_name}</span>
        </div>
        <PickupStages pickup={p} />
        <Meta>
          {p.driver_name
            ? <>Взима {p.driver_name}, {whenText(p.planned_date, null, today)}{p.trip_number ? <> · курс {formatTripNumber(p.trip_number)}</> : null}</>
            : 'Още няма избран шофьор'}
        </Meta>
      </div>

      <section className="rounded-xl border bg-white">
        <SectionTitle className="px-4 pt-3" count={`${units(p, picked)} бр.`}>Какво</SectionTitle>
        <ul className="divide-y">
          {p.lines.map(l => (
            <li key={l.product_id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 break-words text-sm text-slate-900">{l.name}</span>
              {can.picked ? (
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <span className="text-slate-500">от {l.qty}</span>
                  <Input type="number" inputMode="numeric" min={0} max={9999} className="h-10 w-20 text-right"
                    aria-label={`Взети бройки: ${l.name}`}
                    value={took[l.product_id] ?? ''} onChange={e => setTook(v => ({ ...v, [l.product_id]: e.target.value }))} />
                </label>
              ) : (
                <span className="shrink-0 text-sm font-medium tabular-nums text-slate-900">
                  {picked && l.picked_qty !== l.qty ? <>{l.picked_qty ?? 0} <span className="font-normal text-slate-400">от {l.qty}</span></> : l.qty} бр.
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      {error && <Note tone="danger">{error}</Note>}
      {done && <Note tone="success">{done}</Note>}

      {can.set_aside && (
        <section className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
          <SectionTitle>Следваща стъпка: отделете стоката</SectionTitle>
          <Hint>Сложете тези бройки настрана и не ги продавайте: шофьорът ще дойде да ги вземе за {p.to_name}.</Hint>
          <Button className="min-h-11" disabled={!!busy} onClick={() => run('aside', { action: 'set_aside' }, 'Отбелязано: отделени са. Шофьорът вижда това.')}>
            {busy === 'aside' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Отделих ги
          </Button>
        </section>
      )}

      {can.picked && (
        <section className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
          <SectionTitle>Следваща стъпка: вземете стоката</SectionTitle>
          <Hint>Проверете бройките горе: ако сте взели по-малко, поправете числото. Бройките минават от {p.from_name} в Офис, когато натиснете бутона.</Hint>
          <Button className="min-h-11" disabled={!!busy}
            onClick={() => run('picked', {
              action: 'picked',
              lines: p.lines.map(l => ({ product_id: l.product_id, qty: Math.max(0, Math.floor(Number(took[l.product_id]) || 0)) })),
            }, 'Отбелязано: взети са. Занесете ги в Офис.')}>
            {busy === 'picked' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />} Взех ги, занасям в Офис
          </Button>
        </section>
      )}

      {can.plan && (
        <section className="space-y-3 rounded-xl border bg-white p-4">
          <SectionTitle>{p.driver_id ? 'Кой и кога ще вземе' : 'Следваща стъпка: кой и кога ще вземе'}</SectionTitle>
          {pickupTrip && !p.driver_id && (
            <Hint>Предложение: курс {formatTripNumber(pickupTrip.number)} и без това ходи до {p.from_name}
              {pickupTrip.driver_name ? ` (${pickupTrip.driver_name}, ${whenText(pickupTrip.planned_date, null, today)})` : ''}.</Hint>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="min-w-0 space-y-1 text-sm">
              <span className="text-slate-600">С курс (по желание)</span>
              <select className="h-10 w-full rounded-md border bg-white px-2" value={trip}
                onChange={e => {
                  setTrip(e.target.value)
                  const t = ownTrips.find(x => x.id === e.target.value)
                  if (t?.driver_id) setDriver(t.driver_id)
                  if (t?.planned_date) setDate(t.planned_date)
                }}>
                <option value="">Отделно, без курс</option>
                {ownTrips.map(t => (
                  <option key={t.id} value={t.id}>
                    {formatTripNumber(t.number)}{t.planned_date ? `, ${whenText(t.planned_date, null, today)}` : ''}{t.shipments.some(s => s.store_id === p.from_store_id) ? ` · ходи до ${p.from_name}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm">
              <span className="text-slate-600">Шофьор</span>
              <select className="h-10 w-full rounded-md border bg-white px-2" value={driver} onChange={e => setDriver(e.target.value)}>
                <option value="">— изберете —</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.name}{d.driver ? ' (шофьор)' : ''}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm">
              <span className="text-slate-600">Кога</span>
              <Input type="date" className="h-10" value={date} min={today} onChange={e => setDate(e.target.value)} />
            </label>
          </div>
          <Button className="min-h-11" disabled={!!busy || !driver}
            onClick={() => run('plan', { action: 'plan', driver_id: driver || null, planned_date: date || null, trip_id: trip || null },
              'Записано. Шофьорът го вижда в „Задачи“.')}>
            {busy === 'plan' && <Loader2 className="h-4 w-4 animate-spin" />} Запиши
          </Button>
        </section>
      )}

      {can.ship && (
        <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
          <SectionTitle>Следваща стъпка: в пратка за {p.to_name}</SectionTitle>
          {shipTrip ? (
            <>
              <Hint>Предложение: <b>заедно</b> с курс {formatTripNumber(shipTrip.number)}: там вече има пратка за {p.to_name}
                {shipTrip.planned_date ? ` (${whenText(shipTrip.planned_date, null, today)})` : ''}. Ако е опакована, ще се опакова наново.</Hint>
              <div className="flex flex-wrap gap-2">
                <Button className="min-h-11" disabled={!!busy}
                  onClick={async () => {
                    const d = await run('together', { action: 'ship', trip_id: shipTrip.id }, `Сложено в курс ${formatTripNumber(shipTrip.number)}.`)
                    if (d?.trip_id) router.push(`/deliveries/trips/${d.trip_id}`)
                  }}>
                  {busy === 'together' && <Loader2 className="h-4 w-4 animate-spin" />} Заедно с {formatTripNumber(shipTrip.number)}
                </Button>
                <Button variant="outline" className="min-h-11" disabled={!!busy}
                  onClick={async () => {
                    const d = await run('alone', { action: 'ship', trip_id: null }, 'Направен е нов курс.')
                    if (d?.trip_id) router.push(`/deliveries/trips/${d.trip_id}`)
                  }}>
                  {busy === 'alone' && <Loader2 className="h-4 w-4 animate-spin" />} Отделно, нов курс
                </Button>
              </div>
            </>
          ) : (
            <>
              <Hint>Сега няма пратка за {p.to_name} в Офис. Предложение: <b>отделно</b>, в нов курс. В курса избирате собствен шофьор или куриер.</Hint>
              <Button className="min-h-11" disabled={!!busy}
                onClick={async () => {
                  const d = await run('alone', { action: 'ship', trip_id: null }, 'Направен е нов курс.')
                  if (d?.trip_id) router.push(`/deliveries/trips/${d.trip_id}`)
                }}>
                {busy === 'alone' && <Loader2 className="h-4 w-4 animate-spin" />} Нов курс за {p.to_name}
              </Button>
            </>
          )}
        </section>
      )}

      {p.status === 'shipped' && (
        <Note tone="success">
          В пратка {formatShipmentNumber(p.shipment_number)} за {p.to_name}.
          {office && p.shipment_trip_id ? <> <Link className="underline" href={`/deliveries/trips/${p.shipment_trip_id}`}>Отвори курса</Link></> : null}
        </Note>
      )}
      {p.status === 'cancelled' && p.cancel_reason && <Note tone="warn">Отказано: {p.cancel_reason}</Note>}

      {can.cancel && (
        <div className="space-y-2">
          {!cancelOpen ? (
            <Button variant="ghost" className="text-red-700" onClick={() => setCancelOpen(true)}>Откажи вземането</Button>
          ) : (
            <div className="space-y-2 rounded-xl border border-red-200 bg-red-50/40 p-3">
              <label className="block space-y-1 text-sm">
                <span className="text-slate-700">Защо се отказва? Нищо не е мръднало още.</span>
                <Input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="напр. вече се продадоха" />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={!!busy || reason.trim().length < 3}
                  onClick={() => run('cancel', { action: 'cancel', reason }, 'Вземането е отказано.')}>
                  {busy === 'cancel' && <Loader2 className="h-4 w-4 animate-spin" />} Откажи
                </Button>
                <Button variant="ghost" onClick={() => setCancelOpen(false)}>Назад</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
