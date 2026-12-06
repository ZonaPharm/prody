'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FileText, HandCoins, Loader2, MapPin, PhoneCall, Sparkles, Undo2 } from 'lucide-react'
import { Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { sofiaDateTime } from '@/lib/date-utils'
import { CARRIER_NAME, type Carrier } from '@/lib/deliveries/carriers'
import { formatShipmentNumber } from '@/lib/deliveries/format'
import { handoverMissing, handoverText } from '@/lib/couriers/handover'
import type { DriverOption, ShipmentView, TripDetail } from '@/lib/deliveries/work'
import { postJson } from './checklist-ui'

/**
 * The courier parts of a trip: how the boxes reach the courier ("Предаване"), the
 * waybill made through the courier's API with its label, what a store takes from the
 * courier at delivery, and the background check of where the shipments are.
 *
 * Without keys each part says so in one line and the person goes on by hand: nothing
 * here stops a trip from leaving.
 */

/** Why a courier cannot be used through its API on this server, or null when it can. */
export type CourierApi = Record<Carrier, string | null>

export type StorePick = { id: string; name: string }

function tomorrowOf(today: string): string {
  return new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)) + 86_400_000).toISOString().slice(0, 10)
}

/* ------------------------------------------------------------------ Предаване */

export function HandoverSection({ trip, carrier, drivers, today, api }: {
  trip: TripDetail
  carrier: Carrier
  drivers: DriverOption[]
  today: string
  api: string | null
}) {
  const router = useRouter()
  const h = trip.handover
  const missing = handoverMissing(h)
  const name = CARRIER_NAME[carrier]
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const live = trip.shipments.filter(s => s.status !== 'cancelled')
  const withoutWaybill = live.filter(s => !s.waybill_number).length
  const canOrder = trip.status === 'open' && h.mode === 'pickup' && missing.length === 0 && !h.pickup_request_id

  async function orderCourier() {
    setBusy(true)
    setError('')
    try {
      const out = await postJson<{ id: string | null; warning: string | null }>(`/api/deliveries/trips/${trip.id}/pickup`, {}, `${name} не беше поръчан`)
      setDone(`${name} е поръчан${out.id ? `, заявка ${out.id}` : ''}.${out.warning ? ` ${out.warning}` : ''}`)
      setBusy(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <section className={cn('flex flex-wrap items-center gap-3 rounded-lg border bg-white px-4 py-3', missing.length > 0 && 'border-amber-300 bg-amber-50')}>
      <MapPin className="h-5 w-5 shrink-0 text-slate-500" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{handoverText(h, carrier, today)}</p>
        <p className="text-muted-foreground">
          {missing.length > 0
            ? `Изберете ${missing.join(', ')}: отговорникът го вижда в „Задачи“.`
            : `${h.person ? `Отговаря ${h.person}` : ''}${h.mode === 'pickup'
              ? h.pickup_request_id ? ` · ${name} е поръчан (заявка ${h.pickup_request_id})` : api ? ` · поръчайте ${name} по телефона или от сайта им` : ` · ${name} още не е поръчан`
              : ''}`}
        </p>
        {canOrder && !api && withoutWaybill > 0 && (
          <p className="text-xs text-amber-700">Първо товарителници за всички пратки ({withoutWaybill} без), после „Поръчай {name}“.</p>
        )}
        {done && <p className="text-xs text-emerald-700">{done}</p>}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {canOrder && !api && (
          <Button variant="outline" onClick={orderCourier} disabled={busy || withoutWaybill > 0}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PhoneCall className="mr-2 h-4 w-4" />}Поръчай {name}
          </Button>
        )}
        {trip.status === 'open' && (
          <Button variant={missing.length > 0 ? 'default' : 'outline'} onClick={() => setEditing(true)}>
            {h.mode ? 'Промени' : 'Избери как стига до куриера'}
          </Button>
        )}
      </div>
      {editing && <HandoverDialog trip={trip} carrier={carrier} drivers={drivers} today={today} onClose={() => setEditing(false)} />}
    </section>
  )
}

type OfficeRow = { code: string; name: string; address: string; uses: number }

function HandoverDialog({ trip, carrier, drivers, today, onClose }: {
  trip: TripDetail
  carrier: Carrier
  drivers: DriverOption[]
  today: string
  onClose: () => void
}) {
  const router = useRouter()
  const h = trip.handover
  const name = CARRIER_NAME[carrier]
  const [mode, setMode] = useState<'dropoff' | 'pickup' | null>(h.mode)
  const [person, setPerson] = useState(h.person_id ?? '')
  const [date, setDate] = useState(h.date ?? trip.planned_date ?? '')
  const [from, setFrom] = useState(h.from ?? '')
  const [to, setTo] = useState(h.to ?? '')
  const [office, setOffice] = useState<{ code: string | null; name: string }>({ code: h.office_code, name: h.office ?? '' })
  const [offices, setOffices] = useState<OfficeRow[] | null>(null)
  const [officeNote, setOfficeNote] = useState('')
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tomorrow = tomorrowOf(today)

  useEffect(() => {
    if (mode !== 'dropoff' || offices) return
    let gone = false
    fetch(`/api/deliveries/couriers/offices?carrier=${carrier}`)
      .then(r => r.json())
      .then(j => {
        if (gone) return
        setOffices(Array.isArray(j?.offices) ? j.offices : [])
        setOfficeNote(j?.reason ?? '')
      })
      .catch(() => { if (!gone) { setOffices([]); setOfficeNote('Списъкът с офиси не се зареди: напишете офиса.') } })
    return () => { gone = true }
  }, [mode, offices, carrier])

  const shown = (offices ?? []).filter(o => {
    const q = filter.trim().toLowerCase()
    return !q || o.name.toLowerCase().includes(q) || o.address.toLowerCase().includes(q)
  }).slice(0, 30)
  const hoursOk = !from || !to || from < to

  async function save() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/trips/${trip.id}/handover`, {
        mode,
        person_id: person || null,
        date: date || null,
        from: from || null,
        to: to || null,
        office_code: mode === 'dropoff' ? office.code : null,
        office_name: mode === 'dropoff' ? office.name.trim() || null : null,
      }, 'Предаването не беше записано')
      onClose()
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Как кашоните стигат до {name}</DialogTitle></DialogHeader>

        {/* One body block: DialogContent has two rows (header, body); more children overlap when the dialog is taller than the screen. */}
        <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([['dropoff', 'Занасяме в офис', `Наш човек ги носи в офис на ${name}`], ['pickup', `${name} идва в Офис`, 'Куриерът ги взима от нас']] as const).map(([m, label, hint]) => (
            <button key={m} type="button" onClick={() => setMode(m)}
              className={cn('rounded-md border p-3 text-left text-sm', mode === m ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-white')}>
              <span className="block font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </button>
          ))}
        </div>

        {mode === 'dropoff' && (
          <div className="space-y-2 text-sm">
            <span className="block font-medium">Кой офис</span>
            {office.name && (
              <p className="rounded-md border bg-slate-50 px-3 py-2">Избран: <span className="font-medium">{office.name}</span></p>
            )}
            {offices == null ? (
              <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Зареждам офисите…</p>
            ) : (
              <>
                {offices.length > 5 && (
                  <Input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Търси офис или улица" aria-label="Търси офис" />
                )}
                {shown.length > 0 && (
                  <ul className="max-h-56 space-y-1 overflow-y-auto">
                    {shown.map(o => (
                      <li key={o.code}>
                        <button type="button" onClick={() => setOffice({ code: o.code, name: o.name })}
                          className={cn('w-full rounded-md border px-3 py-2 text-left', office.code === o.code ? 'border-primary bg-primary/5' : 'bg-white hover:bg-slate-50')}>
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-medium">{o.name}</span>
                            {o.uses > 0 && <span className="shrink-0 text-xs text-muted-foreground">ползван {o.uses}×</span>}
                          </span>
                          {o.address && <span className="block text-xs text-muted-foreground">{o.address}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {officeNote && <p className="text-xs text-muted-foreground">{officeNote}</p>}
                <label className="block space-y-1">
                  <span className="text-xs text-muted-foreground">Или напишете офиса</span>
                  <Input value={office.code ? '' : office.name} onChange={e => setOffice({ code: null, name: e.target.value })}
                    placeholder={`например ${name} София – Витоша`} aria-label="Офис на ръка" />
                </label>
              </>
            )}
          </div>
        )}

        {mode && (
          <>
            <div className="space-y-1 text-sm">
              <span className="block font-medium">{mode === 'dropoff' ? 'Кога ги занасяме' : 'Кога идва куриерът'}</span>
              <div className="flex flex-wrap items-center gap-2">
                {([[today, 'Днес'], [tomorrow, 'Утре']] as const).map(([d, label]) => (
                  <button key={label} type="button" onClick={() => setDate(d)}
                    className={cn('h-11 rounded-md border px-3 text-sm', date === d ? 'border-primary bg-primary text-primary-foreground' : 'bg-white')}>
                    {label}
                  </button>
                ))}
                <DateField className="h-11 w-auto min-w-[9.5rem] flex-1" value={date} allowEmpty onChange={setDate} aria-label="Ден" />
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-muted-foreground">от</span>
                <Input type="time" className="h-11 w-28" value={from} onChange={e => setFrom(e.target.value)} aria-label="От час" />
                <span className="text-muted-foreground">до</span>
                <Input type="time" className="h-11 w-28" value={to} onChange={e => setTo(e.target.value)} aria-label="До час" />
              </div>
              {!hoursOk && <p className="text-xs text-red-600">Часът „от“ трябва да е преди часа „до“.</p>}
              {mode === 'pickup' && <p className="text-xs text-muted-foreground">Куриерът идва в този интервал.</p>}
            </div>

            <label className="block space-y-1 text-sm">
              <span className="font-medium">{mode === 'dropoff' ? 'Кой ги занася' : 'Кой ги предава на куриера'}</span>
              <select className="h-11 w-full rounded-md border border-input bg-white px-2 text-sm" value={person} onChange={e => setPerson(e.target.value)} aria-label="Отговорник">
                <option value="">Не е избрано засега</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.driver ? `${d.name} (шофьор)` : d.name}</option>)}
              </select>
              <span className="block text-xs text-muted-foreground">Вижда го в „Задачи“ с деня и часа.</span>
            </label>
          </>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button onClick={save} disabled={busy || !hoursOk}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запиши
          </Button>
        </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ---------------------------------------------------- Товарителница през API */

/**
 * Next to the typed waybill: make it through the courier ("Създай товарителница"),
 * print its label, or cancel it at the courier. Without keys: the one line why.
 */
export function WaybillApi({ shipment, carrier, api, tripOpen }: {
  shipment: ShipmentView
  carrier: Carrier
  api: string | null
  tripOpen: boolean
}) {
  const router = useRouter()
  const [weight, setWeight] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const name = CARRIER_NAME[carrier]
  const weightValue = weight.trim() === '' ? null : Number(weight.replace(',', '.'))
  const weightOk = weightValue == null || (Number.isFinite(weightValue) && weightValue > 0 && weightValue <= 1000)

  if (api) {
    return !shipment.waybill_number && tripOpen ? <p className="w-full text-xs text-muted-foreground">{api}</p> : null
  }

  async function create() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/shipments/${shipment.id}/waybill/create`, { weight_kg: weightValue }, 'Товарителницата не беше създадена')
      setBusy(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  if (shipment.waybill_number) {
    return (
      <>
        <Button asChild size="sm" variant="outline">
          <a href={`/api/deliveries/shipments/${shipment.id}/waybill/label`} target="_blank" rel="noreferrer"><FileText className="mr-1 h-4 w-4" />Етикет</a>
        </Button>
        {tripOpen && shipment.status !== 'sent' && (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}><Undo2 className="mr-1 h-4 w-4" />Откажи при {name}</Button>
        )}
        {cancelling && (
          <SimpleConfirm
            title={`Откажи товарителница ${shipment.waybill_number}`}
            text={`Товарителницата се отказва при ${name} и номерът се маха от ${formatShipmentNumber(shipment.number)}. После може да създадете нова.`}
            confirmLabel="Откажи товарителницата"
            url={`/api/deliveries/shipments/${shipment.id}/waybill/cancel`}
            fallback="Товарителницата не беше отказана"
            onClose={() => setCancelling(false)}
          />
        )}
      </>
    )
  }

  if (!tripOpen || shipment.status === 'cancelled') return null
  if (shipment.status !== 'packed') {
    return <p className="w-full text-xs text-muted-foreground">След опаковането: „Създай товарителница“ при {name} (броят кашони влиза в нея).</p>
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        Тегло
        <Input value={weight} onChange={e => setWeight(e.target.value)} inputMode="decimal" className="h-9 w-20"
          placeholder={`${Math.max(1, shipment.box_count ?? 1) * 2}`} aria-label="Тегло, кг" />
        кг
      </label>
      <Button size="sm" onClick={create} disabled={busy || !weightOk}>
        {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}Създай товарителница при {name}
      </Button>
      {!weightOk && <span className="text-xs text-red-600">Теглото е число над 0, до 1000.</span>}
      {error && <span className="w-full text-xs text-red-600">{error}</span>}
    </div>
  )
}

/* ------------------------------------------------------- Вземи от куриера */

/** What the store takes from the courier at delivery, and where it goes. */
export function CollectRow({ shipment, stores, editable }: {
  shipment: ShipmentView
  stores: StorePick[]
  editable: boolean
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(shipment.collect_note ?? '')
  const [toStore, setToStore] = useState(shipment.collect_to_store_id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canSave = note.trim() === '' || !!toStore

  async function save(clear = false) {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/shipments/${shipment.id}/collect`, clear ? { note: '', to_store_id: null } : { note: note.trim(), to_store_id: toStore || null }, 'Не беше записано')
      setEditing(false)
      setBusy(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  if (!editing) {
    if (!shipment.collect_note) {
      return editable ? (
        <div className="border-t px-4 py-2">
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><HandCoins className="mr-1 h-4 w-4" />Да вземат ли нещо от куриера?</Button>
        </div>
      ) : null
    }
    return (
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2 text-sm', shipment.collect_done_at ? 'bg-emerald-50/60' : 'bg-sky-50/60')}>
        <HandCoins className="h-4 w-4 shrink-0 text-slate-500" />
        <span>
          При доставка вземат от куриера: <span className="font-medium">{shipment.collect_note}</span>
          {shipment.collect_to_store && <> → за <span className="font-medium">{shipment.collect_to_store}</span></>}
        </span>
        {shipment.collect_done_at
          ? <span className="text-xs text-emerald-700">взето {sofiaDateTime(shipment.collect_done_at)}</span>
          : <span className="text-xs text-muted-foreground">магазинът отмята „Взех го“</span>}
        {editable && !shipment.collect_done_at && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing(true)}>Промени</Button>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-2 border-t bg-sky-50/50 px-4 py-3 text-sm">
      <label className="block space-y-1">
        <span className="block font-medium">Какво взимат от куриера при доставка</span>
        <Input value={note} onChange={e => setNote(e.target.value)} maxLength={300} autoFocus
          placeholder="например кашон от Арома, документи, наложен платеж" aria-label="Какво взимат" />
      </label>
      <label className="block space-y-1">
        <span className="block font-medium">Къде отива взетото</span>
        <select className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm" value={toStore} onChange={e => setToStore(e.target.value)} aria-label="Къде отива взетото">
          <option value="">Изберете…</option>
          {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {!canSave && <p className="text-xs text-red-600">Изберете къде отива взетото.</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => save()} disabled={busy || !canSave}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Запиши
        </Button>
        {shipment.collect_note && <Button size="sm" variant="ghost" onClick={() => save(true)} disabled={busy}>Няма нищо за взимане</Button>}
        <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setNote(shipment.collect_note ?? ''); setToStore(shipment.collect_to_store_id ?? ''); setError('') }}>Назад</Button>
      </div>
    </div>
  )
}

/* --------------------------------------------- Магазинът: „Взех го“ */

/** On the store's shipment: what to take from the courier, and "Взех го". */
export function CollectCard({ shipmentId, note, toStore, carrierName, doneAt, mine }: {
  shipmentId: string
  note: string
  toStore: string | null
  carrierName: string
  doneAt: string | null
  /** The thing stays in this store (no need to send it on). */
  mine: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function done() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/shipments/${shipmentId}/collected`, {}, 'Не беше отбелязано')
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm', doneAt ? 'border-emerald-200 bg-emerald-50' : 'border-sky-200 bg-sky-50')}>
      <HandCoins className="h-5 w-5 shrink-0 text-slate-600" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">При доставка вземете от {carrierName}: {note}</p>
        <p className="text-muted-foreground">
          {doneAt
            ? `Взето ${sofiaDateTime(doneAt)}.`
            : mine ? 'Остава при вас.' : `Отива за ${toStore ?? 'друг обект'}: пратете го с първия курс или го дайте на шофьора.`}
        </p>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
      {!doneAt && (
        <Button onClick={done} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Взех го
        </Button>
      )}
    </div>
  )
}

/* ---------------------------------------------------------- Проследяване */

const SYNC_KEY = 'prody.courierSyncAt'
const SYNC_EVERY_MS = 30 * 60_000

/**
 * Asks the couriers where our shipments are when Курсове or a trip is opened, at most
 * every 30 minutes per browser. Delivered ones become "Получена" and the page refreshes.
 */
export function CourierSync({ enabled = true }: { enabled?: boolean }) {
  const router = useRouter()
  useEffect(() => {
    if (!enabled) return
    let last = 0
    try {
      last = Number(window.localStorage.getItem(SYNC_KEY) ?? 0) || 0
    } catch {
      // storage blocked: check anyway
    }
    if (Date.now() - last < SYNC_EVERY_MS) return
    try {
      window.localStorage.setItem(SYNC_KEY, String(Date.now()))
    } catch {
      // ignore
    }
    let gone = false
    fetch('/api/deliveries/couriers/sync', { method: 'POST' })
      .then(r => r.json())
      .then(j => { if (!gone && (j?.arrived ?? 0) > 0) router.refresh() })
      .catch(() => undefined)
    return () => { gone = true }
  }, [enabled, router])
  return null
}

/* ------------------------------------------------------------------ helpers */

function SimpleConfirm({ title, text, confirmLabel, url, fallback, onClose }: {
  title: string
  text: string
  confirmLabel: string
  url: string
  fallback: string
  onClose: () => void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await postJson(url, {}, fallback)
      onClose()
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <Note>{text}</Note>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button variant="destructive" onClick={submit} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
