'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ArrowLeft, CalendarClock, ClipboardCheck, ExternalLink, Loader2, MapPinCheck, PackageCheck, PackageOpen, PackagePlus, PenLine, Printer, Truck, X, XCircle } from 'lucide-react'
import { formatDeliveryNumber, formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import {
  SHIPMENT_STATUS_TONE,
  shipmentLabel,
  tripStatusLabel,
  TRIP_STATUS_TONE,
  boxesText,
  tripReadyToSend,
} from '@/lib/deliveries/trip-format'
import type { DriverOption, ShipmentView, TripDetail } from '@/lib/deliveries/work'
import { storeReadyText } from '@/lib/deliveries/queue'
import type { StoreReadyView } from './trips-board'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { postJson, useNow } from './checklist-ui'
import { tripJourney } from '@/lib/deliveries/journey'
import { whenText } from '@/lib/deliveries/notify-text'
import { NextStep, StepTrail } from './step-trail'
import { OfficeStockButton, type StoreChoice } from './office-stock-dialog'
import { Meta, Note, PageHeader } from '@/components/ui/text'
import { CARRIERS, CARRIER_NAME, isCarrier, normaliseWaybill, trackingUrl, type Carrier } from '@/lib/deliveries/carriers'
import { CollectRow, CourierSync, HandoverSection, WaybillApi, type CourierApi, type StorePick } from './courier-parts'
import { afterStep } from '@/components/next-step/next-step'

/**
 * One trip: its shipments by store, each packed with its own checklist; then
 * the driver signs for the boxes with their own password and the trip leaves
 * Офис in one go. Before it leaves the trip can change: what became ready later
 * is added, one store's shipment is taken out (its units wait for the next trip),
 * a packed shipment is opened to be packed and signed again, or the whole trip
 * is taken back.
 *
 * A trip can go with a courier (Спиди, Еконт, Пиджън) instead of our driver: each
 * shipment gets its waybill, the person in Офис hands the boxes over, and the stock
 * waits "при куриера" until it reaches the store ("Получена").
 */
export function TripView({ trip, drivers, ready = [], today, stores = [], api, collectStores = [], canCorrect = false }: {
  trip: TripDetail
  drivers: DriverOption[]
  ready?: StoreReadyView[]
  today: string
  /** Stores that can get a shipment, for "Добави от Офис". */
  stores?: StoreChoice[]
  /** Per courier: why its API cannot be used here (no keys), or null when it can. */
  api?: CourierApi
  /** Where things taken from the courier can go (active stores and Офис). */
  collectStores?: StorePick[]
  /** An admin: "Поправи приемането" on accepted shipments. */
  canCorrect?: boolean
}) {
  const live = trip.shipments.filter(s => s.status !== 'cancelled')
  const courier = isCarrier(trip.carrier) ? trip.carrier : null
  const canSend = trip.status === 'open' && tripReadyToSend(live, courier)
  const boxes = live.reduce((n, s) => n + (s.box_count ?? 0), 0)
  const units = live.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.qty, 0), 0)
  const [sendOpen, setSendOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [removing, setRemoving] = useState<ShipmentView | null>(null)
  const [reopening, setReopening] = useState<ShipmentView | null>(null)
  const [arriving, setArriving] = useState<ShipmentView | null>(null)
  const [planOpen, setPlanOpen] = useState(false)
  const open = trip.status === 'open'
  const journey = tripJourney(trip)
  const courierApi = courier ? (api ? api[courier] : 'Няма връзка с куриера: въведете товарителницата на ръка.') : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          back={<Button asChild variant="ghost" size="icon"><Link href="/deliveries/trips" aria-label="Назад"><ArrowLeft className="h-4 w-4" /></Link></Button>}
          title={<span className="inline-flex flex-wrap items-center gap-3">Курс {formatTripNumber(trip.number)}
            <span className={cn('rounded-full border px-2 py-0.5 text-xs font-medium tracking-normal', TRIP_STATUS_TONE[trip.status])}>{tripStatusLabel(trip.status, trip.shipments, courier)}</span></span>}
          intro={<>
            Създаден {sofiaDateTime(trip.created_at)}{trip.creator ? ` от ${trip.creator}` : ''}
            {trip.departed_at ? ` · тръгнал ${sofiaDateTime(trip.departed_at)}` : ''}
            {courier ? ` · с ${CARRIER_NAME[courier]}${trip.driver ? `, предаде ${trip.driver}` : ''}` : trip.driver ? ` · шофьор ${trip.driver}` : ''}
          </>}
        />
        <div className="flex flex-wrap gap-2">
          {trip.status !== 'cancelled' && (
            <Button asChild variant="outline">
              <Link href={`/print/trip/${trip.id}`} target="_blank"><Printer className="mr-2 h-4 w-4" />Лист за курса</Link>
            </Button>
          )}
          {trip.status === 'open' && stores.length > 0 && (
            <OfficeStockButton tripId={trip.id} stores={stores} size="default" label="Добави от Офис" />
          )}
          {trip.status === 'open' && (
            <Button variant="outline" onClick={() => setCancelOpen(true)}><XCircle className="mr-2 h-4 w-4" />Откажи курса</Button>
          )}
        </div>
      </div>
      {trip.notes && <Note>Бележка: {trip.notes}</Note>}
      {trip.status === 'cancelled' && (
        <Note tone="danger">Отказан{trip.canceller ? ` от ${trip.canceller}` : ''}{trip.cancelled_at ? `, ${sofiaDateTime(trip.cancelled_at)}` : ''}: {trip.cancel_reason}</Note>
      )}

      {trip.status !== 'cancelled' && (
        <div className="space-y-2">
          <StepTrail steps={journey.steps} />
          {canSend ? (
            <button
              type="button"
              onClick={() => setSendOpen(true)}
              className="flex w-full items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-left text-primary-foreground shadow-sm hover:opacity-95"
            >
              <span>
                <span className="block text-xs uppercase tracking-wide opacity-75">Следваща стъпка</span>
                <span className="block text-base font-semibold">
                  {courier ? `Предай на ${CARRIER_NAME[courier]}` : 'Шофьорът подписва и тръгва'} ({boxes ? boxesText(boxes) : `${units} бр.`})
                </span>
              </span>
              <Truck className="h-5 w-5 shrink-0" />
            </button>
          ) : (
            <NextStep
              next={journey.next}
              doneText={trip.status === 'departed'
                ? courier
                  ? `Пратките са при ${CARRIER_NAME[courier]}. Щом пристигне, всеки магазин отмята своята пратка в „Пратки“.`
                  : 'Курсът е на път. Всеки магазин приема своята пратка от „Пратки“.'
                : journey.finished ? 'Курсът е завършен: всички пратки са приети.' : undefined}
            />
          )}
        </div>
      )}

      {open && (
        <section className={cn('flex flex-wrap items-center gap-3 rounded-lg border bg-white px-4 py-3', ((!trip.planned_driver && !courier) || !trip.planned_date) && 'border-amber-300 bg-amber-50')}>
          <CalendarClock className="h-5 w-5 shrink-0 text-slate-500" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold">
              {trip.planned_date ? `Тръгва ${whenText(trip.planned_date, trip.planned_time, today)}` : 'Денят не е избран'}
              {' · '}
              {courier ? `носи ${CARRIER_NAME[courier]}` : trip.planned_driver ? `шофьор ${trip.planned_driver}` : 'без шофьор'}
            </p>
            <p className="text-muted-foreground">
              {courier
                ? 'Въведете товарителницата на всяка пратка. Стоката е „при куриера“, докато не стигне до магазина.'
                : trip.planned_driver && trip.planned_date
                  ? 'Шофьорът е получил известие, а магазините виждат кога идва стоката.'
                  : 'Изберете кой носи и ден: шофьорът получава известие, а магазините виждат кога идва стоката.'}
            </p>
          </div>
          <Button variant={(trip.planned_driver || courier) && trip.planned_date ? 'outline' : 'default'} onClick={() => setPlanOpen(true)}>
            {trip.planned_driver || courier || trip.planned_date ? 'Промени' : 'Избери кой носи и ден'}
          </Button>
        </section>
      )}

      {open && courier && <HandoverSection trip={trip} carrier={courier} drivers={drivers} today={today} api={courierApi} />}
      {courier && trip.status === 'departed' && <CourierSync />}

      {open && ready.length > 0 && <AddToTrip trip={trip} ready={ready} />}

      <div className="space-y-3">
        {trip.shipments.map(s => {
          const sUnits = s.lines.reduce((n, l) => n + l.qty, 0)
          return (
            <section key={s.id} className={cn('rounded-lg border bg-white', s.status === 'cancelled' && 'opacity-60')}>
              <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
                <span className="font-semibold">{s.store_name}</span>
                <span className="text-sm tabular-nums text-muted-foreground">{formatShipmentNumber(s.number)}</span>
                <span className={cn('rounded-full border px-2 py-0.5 text-xs', SHIPMENT_STATUS_TONE[s.status])}>{shipmentLabel({ ...s, carrier: s.carrier ?? courier })}</span>
                <span className="text-sm text-muted-foreground">
                  {s.lines.length} {s.lines.length === 1 ? 'ред' : 'реда'}, {sUnits} бр.{s.box_count ? `, ${boxesText(s.box_count)}` : ''}
                </span>
                <span className="ml-auto flex flex-wrap gap-2">
                  {s.status === 'packing' && open && (
                    <Button asChild size="sm"><Link href={`/deliveries/shipments/${s.id}/pack`}><PackageCheck className="mr-1 h-4 w-4" />Опаковай</Link></Button>
                  )}
                  {(s.status === 'packing' || s.status === 'packed') && open && (
                    <OfficeStockButton tripId={trip.id} stores={stores} store={{ id: s.store_id, name: s.store_name }} packed={s.status === 'packed'} variant="ghost" />
                  )}
                  {s.status === 'packed' && open && (
                    <Button size="sm" variant="outline" onClick={() => setReopening(s)}><PackageOpen className="mr-1 h-4 w-4" />Отвори опаковането</Button>
                  )}
                  {(s.status === 'packing' || s.status === 'packed') && open && live.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(s)}><X className="mr-1 h-4 w-4" />Махни от курса</Button>
                  )}
                  {s.status === 'sent' && isCarrier(s.carrier) && !s.arrived_at && (
                    <Button size="sm" variant="outline" onClick={() => setArriving(s)}><MapPinCheck className="mr-1 h-4 w-4" />Куриерът я достави</Button>
                  )}
                  {s.status === 'sent' && (
                    <Button asChild size="sm" variant="outline"><Link href={`/deliveries/shipments/${s.id}/confirm`}><ClipboardCheck className="mr-1 h-4 w-4" />Приеми вместо обекта</Link></Button>
                  )}
                  {canCorrect && (s.status === 'received' || s.status === 'received_with_issues') && (
                    <Button asChild size="sm" variant="outline"><Link href={`/deliveries/shipments/${s.id}/correct`}><PenLine className="mr-1 h-4 w-4" />Поправи приемането</Link></Button>
                  )}
                  {s.status !== 'cancelled' && (
                    <Button asChild size="sm" variant="ghost"><Link href={`/print/trip/${trip.id}?shipment=${s.id}`} target="_blank"><Printer className="mr-1 h-4 w-4" />Печат</Link></Button>
                  )}
                </span>
              </header>
              <div className="px-4 py-2 text-xs text-muted-foreground flex flex-wrap gap-x-4">
                {s.packer && <span>Опаковал: {s.packer}{s.packed_at ? `, ${sofiaDateTime(s.packed_at)}` : ''}</span>}
                {s.sender && <span>{isCarrier(s.carrier) ? 'Предаде на куриера' : 'Шофьор'}: {s.sender}{s.sent_at ? `, ${sofiaDateTime(s.sent_at)}` : ''}</span>}
                {isCarrier(s.carrier) && s.carrier_status && !s.arrived_at && (
                  <span>{CARRIER_NAME[s.carrier]}: {s.carrier_status}{s.carrier_status_at ? `, ${sofiaDateTime(s.carrier_status_at)}` : ''}</span>
                )}
                {isCarrier(s.carrier) && s.arrived_at && <span>Получена: {sofiaDateTime(s.arrived_at)}{ARRIVAL_SOURCE[s.arrival_source ?? ''] ? ` (${ARRIVAL_SOURCE[s.arrival_source ?? '']})` : ''}</span>}
                {s.receiver && <span>Приел: {s.receiver}{s.received_at ? `, ${sofiaDateTime(s.received_at)}` : ''}</span>}
              </div>
              {courier && s.status !== 'cancelled' && (
                <WaybillRow shipment={s} carrier={courier} api={courierApi} editable={s.status === 'packing' || s.status === 'packed' || (s.status === 'sent' && !s.arrived_at)} tripOpen={open} />
              )}
              {courier && s.status !== 'cancelled' && (
                <CollectRow shipment={s} stores={collectStores} editable={s.status !== 'received' && !s.collect_done_at} />
              )}
              {s.lines.length > 0 && (
                <table className="w-full text-sm">
                  <tbody>
                    {s.lines.map(l => (
                      <tr key={l.id} className="border-t">
                        <td className="px-4 py-1.5">{l.product_name}</td>
                        <td className="px-2 py-1.5 text-xs text-muted-foreground whitespace-nowrap">
                          {l.delivery_id
                            ? <Link href={`/deliveries/${l.delivery_id}`} className="hover:underline">{formatDeliveryNumber(l.delivery_number)}</Link>
                            : l.plan_id == null ? 'от Офис' : ''}
                        </td>
                        <td className="px-4 py-1.5 text-right tabular-nums whitespace-nowrap">
                          {l.qty} бр.
                          {l.received_qty != null && l.received_qty < l.qty && <span className="ml-1 text-red-700">(приети {l.received_qty})</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )
        })}
      </div>

      {sendOpen && (courier
        ? <CourierSendDialog trip={trip} carrier={courier} boxes={boxes} units={units} onClose={() => setSendOpen(false)} />
        : <SendDialog trip={trip} drivers={drivers} boxes={boxes} units={units} onClose={() => setSendOpen(false)} />)}
      {planOpen && <PlanDialog trip={trip} drivers={drivers} today={today} onClose={() => setPlanOpen(false)} />}
      {cancelOpen && <CancelTripDialog tripId={trip.id} number={trip.number} onClose={() => setCancelOpen(false)} />}
      {removing && (
        <ActionDialog
          title={`Махни ${removing.store_name} от курса`}
          text={`Пратка ${formatShipmentNumber(removing.number)} остава в курса като „Отказана“, без редове. Готовата стока за ${removing.store_name} остава в Офис за следващ курс. Наличността не се променя.`}
          reason
          confirmLabel="Махни от курса"
          destructive
          url={`/api/deliveries/shipments/${removing.id}/remove`}
          fallback="Пратката не беше махната"
          onClose={() => setRemoving(null)}
        />
      )}
      {arriving && (
        <ActionDialog
          title={`${formatShipmentNumber(arriving.number)} пристигна в ${arriving.store_name}`}
          text={`Куриерът я е доставил (вижте проследяването). Стоката влиза в наличността на ${arriving.store_name} и се продава оттам. Магазинът после отмята пратката в „Пратки“, както досега.`}
          confirmLabel="Да, получена е"
          url={`/api/deliveries/shipments/${arriving.id}/arrived`}
          fallback="Пратката не беше отбелязана като получена"
          onClose={() => setArriving(null)}
        />
      )}
      {reopening && (
        <ActionDialog
          title={`Отвори опаковането на ${formatShipmentNumber(reopening.number)}`}
          text={`Пратката за ${reopening.store_name} се връща в опаковане: броят кашони и подписът за опаковане се махат (остават в историята). После я опаковайте и подпишете отново. Курсът не тръгва, докато не е опакована.`}
          confirmLabel="Отвори опаковането"
          url={`/api/deliveries/shipments/${reopening.id}/reopen`}
          fallback="Опаковането не беше отворено"
          onClose={() => setReopening(null)}
        />
      )}
    </div>
  )
}

function SendDialog({ trip, drivers, boxes, units, onClose }: {
  trip: TripDetail
  drivers: DriverOption[]
  boxes: number
  units: number
  onClose: () => void
}) {
  const router = useRouter()
  const now = useNow()
  // The driver chosen for the trip is already selected; another person can still sign.
  const [driver, setDriver] = useState(trip.planned_driver_id && drivers.some(d => d.id === trip.planned_driver_id) ? trip.planned_driver_id : '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stores = trip.shipments.filter(s => s.status !== 'cancelled').map(s => s.store_name)
  const driverName = drivers.find(d => d.id === driver)?.name ?? ''

  async function send() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/trips/${trip.id}/send`, { driver_id: driver, password }, 'Курсът не тръгна')
      afterStep('trip-sent', { id: trip.id })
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
        <DialogHeader><DialogTitle>Подпис на шофьора</DialogTitle></DialogHeader>
        <p className="text-sm">
          С подписа си шофьорът казва: „Взех {boxesText(boxes)} за {stores.join(', ')}.“
        </p>
        <Note small>
          {units} бр. излизат от Офис и влизат в магазините веднага. Продават се оттам, преди продавачът да е отметнал пратката.
        </Note>
        <label className="block text-sm space-y-1">
          <span>Шофьор</span>
          <select className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm" value={driver} onChange={e => setDriver(e.target.value)} aria-label="Шофьор">
            <option value="">Изберете…</option>
            {drivers.map(d => <option key={d.id} value={d.id}>{d.driver ? `${d.name} (шофьор)` : d.name}</option>)}
          </select>
        </label>
        <label className="block text-sm space-y-1">
          <span>Паролата на шофьора (пише я самият той)</span>
          <Input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} aria-label="Парола на шофьора" />
        </label>
        {driverName && <Meta>{driverName} · {sofiaDateTime(now)}</Meta>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button onClick={send} disabled={!driver || !password || busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PenLine className="mr-2 h-4 w-4" />}Подписвам и тръгвам
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Who said a courier shipment reached the store. */
const ARRIVAL_SOURCE: Record<string, string> = {
  courier: 'по куриера',
  store: 'отметната от магазина',
  admin: 'отбелязана от Офис',
}

/**
 * The waybill of one courier shipment: typed from the courier's paper or site, with
 * its price. It can be corrected until the shipment reaches the store; the number then
 * links to the courier's tracking page.
 */
function WaybillRow({ shipment, carrier, api, editable, tripOpen }: {
  shipment: ShipmentView
  carrier: Carrier
  api: string | null
  editable: boolean
  tripOpen: boolean
}) {
  const router = useRouter()
  // With the courier's API the waybill is made by a button; typing stays one click away.
  const [editing, setEditing] = useState(!shipment.waybill_number && editable && !!api)
  const [number, setNumber] = useState(shipment.waybill_number ?? '')
  const [price, setPrice] = useState(shipment.carrier_price != null ? String(shipment.carrier_price) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const url = trackingUrl(carrier, shipment.waybill_number)
  const cleanNumber = normaliseWaybill(number)
  const priceValue = price.trim() === '' ? null : Number(price.replace(',', '.'))
  const priceOk = priceValue == null || (Number.isFinite(priceValue) && priceValue >= 0)
  // Clearing is allowed only while the trip has not left (set_shipment_waybill says the same).
  const canSave = priceOk && (cleanNumber != null || (number.trim() === '' && tripOpen))

  async function save() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/shipments/${shipment.id}/waybill`, { number: cleanNumber ?? '', price: priceValue }, 'Товарителницата не беше записана')
      setEditing(false)
      setBusy(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <div id={`waybill-${shipment.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2 text-sm">
        <span className="text-muted-foreground">{CARRIER_NAME[carrier as keyof typeof CARRIER_NAME]}:</span>
        {shipment.waybill_number ? (
          <>
            <span className="font-medium tabular-nums">товарителница {shipment.waybill_number}</span>
            {shipment.carrier_price != null && <span className="tabular-nums text-muted-foreground">{Number(shipment.carrier_price).toFixed(2)} €</span>}
            {url && (
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Проследи<ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </>
        ) : <span className="text-amber-700">няма товарителница</span>}
        {editable && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing(true)}>{shipment.waybill_number ? 'Поправи' : 'Въведи на ръка'}</Button>}
        <WaybillApi shipment={shipment} carrier={carrier} api={api} tripOpen={tripOpen} />
      </div>
    )
  }

  return (
    <div id={`waybill-${shipment.id}`} className="space-y-2 border-t bg-amber-50/50 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1 space-y-1">
          <span className="block font-medium">Товарителница от {CARRIER_NAME[carrier as keyof typeof CARRIER_NAME]}</span>
          <Input value={number} onChange={e => setNumber(e.target.value)} inputMode="text" autoComplete="off" placeholder="номер" aria-label="Номер на товарителницата" />
        </label>
        <label className="w-28 space-y-1">
          <span className="block font-medium">Цена, €</span>
          <Input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" placeholder="по избор" aria-label="Цена на товарителницата" />
        </label>
        <Button onClick={save} disabled={!canSave || busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запиши
        </Button>
        {shipment.waybill_number && <Button variant="ghost" onClick={() => { setEditing(false); setNumber(shipment.waybill_number ?? ''); setError('') }}>Назад</Button>}
      </div>
      {number.trim() !== '' && cleanNumber == null && <p className="text-xs text-red-600">Само цифри, латински букви и тире, до 40 знака.</p>}
      {!priceOk && <p className="text-xs text-red-600">Цената е число, например 6.50.</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      {api && !shipment.waybill_number && <p className="text-xs text-muted-foreground">{api}</p>}
    </div>
  )
}

/**
 * A courier trip leaves when the person in Офис hands the boxes over. No password of a
 * driver: the courier signs on their own paper. The stock waits "при куриера".
 */
function CourierSendDialog({ trip, carrier, boxes, units, onClose }: {
  trip: TripDetail
  carrier: keyof typeof CARRIER_NAME
  boxes: number
  units: number
  onClose: () => void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = trip.shipments.filter(s => s.status !== 'cancelled')
  const name = CARRIER_NAME[carrier]

  async function send() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/trips/${trip.id}/send`, {}, 'Курсът не тръгна')
      afterStep('trip-sent', { id: trip.id })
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
        <DialogHeader><DialogTitle>Предай на {name}</DialogTitle></DialogHeader>
        <p className="text-sm">Предавате {boxes ? boxesText(boxes) : `${units} бр.`} на куриера:</p>
        <ul className="space-y-1 text-sm">
          {live.map(s => (
            <li key={s.id} className="flex flex-wrap justify-between gap-2 rounded-md border px-3 py-1.5">
              <span>{s.store_name} <span className="text-muted-foreground">{formatShipmentNumber(s.number)}</span></span>
              <span className="tabular-nums text-muted-foreground">{s.waybill_number}</span>
            </li>
          ))}
        </ul>
        <Note small>
          {units} бр. излизат от Офис и са „при куриера“. Влизат в наличността на магазина, щом пристигнат: когато {name} я достави или магазинът отметне пратката.
        </Note>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button onClick={send} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Truck className="mr-2 h-4 w-4" />}Предадох на куриера
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** "Шофьор и ден" of a trip that has not left. The driver and the stores are told. */
function PlanDialog({ trip, drivers, today, onClose }: { trip: TripDetail; drivers: DriverOption[]; today: string; onClose: () => void }) {
  const router = useRouter()
  // One choice "Кой носи": our driver (driver:<id>), a courier (carrier:<name>) or nobody yet.
  const [who, setWho] = useState(isCarrier(trip.carrier) ? `carrier:${trip.carrier}` : trip.planned_driver_id ? `driver:${trip.planned_driver_id}` : '')
  const carrier = who.startsWith('carrier:') ? who.slice(8) : null
  const driver = who.startsWith('driver:') ? who.slice(7) : ''
  const [date, setDate] = useState(trip.planned_date ?? '')
  const [time, setTime] = useState(trip.planned_time ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tomorrow = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10)) + 86_400_000).toISOString().slice(0, 10)

  async function save() {
    setBusy(true)
    setError('')
    try {
      if ((trip.carrier ?? null) !== carrier) {
        await postJson(`/api/deliveries/trips/${trip.id}/carrier`, { carrier }, 'Не беше записано кой носи курса')
      }
      await postJson(`/api/deliveries/trips/${trip.id}/plan`, {
        driver_id: driver || null,
        planned_date: date || null,
        planned_time: date && time ? time : null,
      }, 'Шофьорът и денят не бяха записани')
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
        <DialogHeader><DialogTitle>Кой носи и кога: {formatTripNumber(trip.number)}</DialogTitle></DialogHeader>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Кой носи</span>
          <select className="h-11 w-full rounded-md border border-input bg-white px-2 text-sm" value={who} onChange={e => setWho(e.target.value)} aria-label="Кой носи">
            <option value="">Не е избрано засега</option>
            <optgroup label="Наш шофьор">
              {drivers.map(d => <option key={d.id} value={`driver:${d.id}`}>{d.driver ? `${d.name} (шофьор)` : d.name}</option>)}
            </optgroup>
            <optgroup label="Куриер">
              {CARRIERS.map(c => <option key={c} value={`carrier:${c}`}>{CARRIER_NAME[c]}</option>)}
            </optgroup>
          </select>
        </label>
        {carrier && (
          <Note small>
            С куриер всяка пратка получава товарителница. Стоката е „при куриера“, докато не стигне до магазина; после магазинът я отмята, както досега.
          </Note>
        )}
        <div className="space-y-1 text-sm">
          <span className="block font-medium">Кога тръгва</span>
          <div className="flex flex-wrap items-center gap-2">
            {([[today, 'Днес'], [tomorrow, 'Утре']] as const).map(([d, label]) => (
              <button key={label} type="button" onClick={() => setDate(d)}
                className={cn('h-11 rounded-md border px-3 text-sm', date === d ? 'border-primary bg-primary text-primary-foreground' : 'bg-white')}>
                {label}
              </button>
            ))}
            <DateField className="h-11 w-auto min-w-[9.5rem] flex-1" value={date} allowEmpty onChange={setDate} aria-label="Ден" />
            <Input type="time" className="h-11 w-28" value={time} onChange={e => setTime(e.target.value)} disabled={!date} aria-label="Час (по избор)" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Нов шофьор получава известие; предишният научава, че курсът вече не е за него. Ако денят се смени, магазините също научават.
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запиши
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function CancelTripDialog({ tripId, number, onClose }: { tripId: string; number: number; onClose: () => void }) {
  const router = useRouter()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/trips/${tripId}/cancel`, { reason }, 'Курсът не беше отказан')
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
        <DialogHeader><DialogTitle>Откажи курс {formatTripNumber(number)}</DialogTitle></DialogHeader>
        <Note>
          Пратките се махат, а готовата стока остава в Офис за следващ курс. Наличността не се променя. Курсът остава в списъка като „Отказан“.
        </Note>
        <label className="block text-sm space-y-1">
          <span>Причина</span>
          <Input value={reason} onChange={e => setReason(e.target.value)} autoFocus aria-label="Причина" />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button variant="destructive" onClick={submit} disabled={reason.trim().length < 3 || busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Откажи курса
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * "Добави в курса": what became ready after the trip was made (labelled later)
 * goes into this trip. A packed shipment must be opened first, so its packer
 * signs again for what is in the boxes.
 */
function AddToTrip({ trip, ready }: { trip: TripDetail; ready: StoreReadyView[] }) {
  const router = useRouter()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shipmentOf = (storeId: string) => trip.shipments.find(s => s.store_id === storeId)

  async function add() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/trips/${trip.id}/add`, { store_ids: [...picked] }, 'Нищо не беше добавено')
      setPicked(new Set())
      setBusy(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border bg-white">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <PackagePlus className="h-4 w-4" />
        <h2 className="text-base font-semibold text-slate-900">Готово след създаването на курса</h2>
        <span className="text-sm text-slate-500">Още не е в нито един курс.</span>
      </header>
      <div className="p-4 space-y-3">
        <ul className="grid gap-2 sm:grid-cols-2">
          {ready.map(r => {
            const sh = shipmentOf(r.store_id)
            const packed = sh?.status === 'packed'
            const note = !sh || sh.status === 'cancelled'
              ? 'нова пратка в този курс'
              : packed ? `${formatShipmentNumber(sh.number)} е опакована: първо „Отвори опаковането“` : `добавя се към ${formatShipmentNumber(sh.number)}`
            return (
              <li key={r.store_id}>
                <label className={cn('flex items-start gap-3 rounded-md border p-3', packed ? 'opacity-60' : 'cursor-pointer', picked.has(r.store_id) && 'border-slate-900 bg-slate-50')}>
                  <input type="checkbox" className="mt-0.5 h-5 w-5" disabled={packed} checked={picked.has(r.store_id)} aria-label={r.name}
                    onChange={e => setPicked(prev => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(r.store_id)
                      else next.delete(r.store_id)
                      return next
                    })} />
                  <span>
                    <span className="font-medium">{r.name}</span>
                    <span className="block text-sm text-muted-foreground">{storeReadyText(r)}</span>
                    <span className="block text-xs text-muted-foreground">{note}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={add} disabled={picked.size === 0 || busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackagePlus className="mr-2 h-4 w-4" />}Добави в курса
          </Button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>
    </section>
  )
}

/** A yes/no step on the trip, with a reason when the log needs one. */
function ActionDialog({ title, text, reason: needsReason, confirmLabel, destructive, url, fallback, onClose }: {
  title: string
  text: string
  reason?: boolean
  confirmLabel: string
  destructive?: boolean
  url: string
  fallback: string
  onClose: () => void
}) {
  const router = useRouter()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await postJson(url, needsReason ? { reason } : {}, fallback)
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
        {needsReason && (
          <label className="block text-sm space-y-1">
            <span>Причина</span>
            <Input value={reason} onChange={e => setReason(e.target.value)} autoFocus aria-label="Причина" />
          </label>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={submit} disabled={(needsReason && reason.trim().length < 3) || busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
