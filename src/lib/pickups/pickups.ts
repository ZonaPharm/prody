import type { Task } from '@/lib/deliveries/tasks'
import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { isLate, whenText } from '@/lib/deliveries/notify-text'
import { linesText } from '@/lib/ceo/suggestions'

/**
 * „Вземане“: goods taken from store A for store B after the CEO approved a move
 * (Владимир, 2026-12-11: every action is a task, clear to the one who does it).
 *
 *   approved  → store A sets the goods aside („Отделих ги“)
 *             → someone chooses the driver and the day (if the CEO did not)
 *   set_aside → the driver takes them to Офис („Взех ги“): stock A → Офис
 *   picked    → Офис puts them in a shipment for B: together with one that
 *               already goes there, or separately (new trip, own driver or courier)
 *   shipped   → the known path: pack, send, B accepts.
 *
 * Pure functions; pickups-data.ts reads. Migration 20270101_store_pickups.
 */

export type PickupStatus = 'approved' | 'set_aside' | 'picked' | 'shipped' | 'cancelled'

export type PickupLine = { product_id: string; name: string; qty: number; picked_qty: number | null }

export type Pickup = {
  id: string
  number: number
  status: PickupStatus
  from_store_id: string
  from_name: string
  to_store_id: string
  to_name: string
  lines: PickupLine[]
  driver_id: string | null
  driver_name: string | null
  planned_date: string | null
  trip_id: string | null
  trip_number: number | null
  shipment_id: string | null
  shipment_number: number | null
  /** Status of the shipment to B once it is in one. */
  shipment_status: string | null
  shipment_trip_id: string | null
  created_at: string
  cancel_reason: string | null
}

export const formatPickupNumber = (n: number | null | undefined) => (n == null ? '' : `В-${String(n).padStart(6, '0')}`)

export type Stage = { key: string; label: string }

export const STAGES: Stage[] = [
  { key: 'approved', label: 'Одобрено' },
  { key: 'set_aside', label: 'Отделено' },
  { key: 'picked', label: 'Взето' },
  { key: 'shipped', label: 'В пратка' },
  { key: 'sent', label: 'На път' },
  { key: 'received', label: 'Прието' },
]

/** Where the pickup is now, as an index into STAGES (cancelled: -1). */
export function stageIndex(p: Pick<Pickup, 'status' | 'shipment_status'>): number {
  switch (p.status) {
    case 'cancelled': return -1
    case 'approved': return 0
    case 'set_aside': return 1
    case 'picked': return 2
    case 'shipped': {
      const s = p.shipment_status
      if (s === 'received' || s === 'received_with_issues') return 5
      if (s === 'sent') return 4
      return 3
    }
  }
}

export function stageLabel(p: Pick<Pickup, 'status' | 'shipment_status'>): string {
  const i = stageIndex(p)
  return i < 0 ? 'Отказано' : STAGES[i].label
}

/** Still waits for someone at our end (not cancelled, not received in B). */
export function isOpen(p: Pick<Pickup, 'status' | 'shipment_status'>): boolean {
  const i = stageIndex(p)
  return i >= 0 && i < 5
}

export const units = (p: Pick<Pickup, 'lines'>, picked = false) =>
  p.lines.reduce((s, l) => s + (picked ? l.picked_qty ?? 0 : l.qty), 0)

export const itemsOf = (p: Pick<Pickup, 'lines'>, picked = false) =>
  p.lines.filter(l => !picked || (l.picked_qty ?? 0) > 0).map(l => `${l.name} — ${picked ? l.picked_qty : l.qty} бр.`)

// ---------------------------------------------------------------------------
// What Prody proposes
// ---------------------------------------------------------------------------

/** An open trip (not departed) with the stores it goes to. */
export type OpenTrip = {
  id: string
  number: number
  driver_id: string | null
  driver_name: string | null
  planned_date: string | null
  /** Own driver only: a courier trip does not come back with goods. */
  carrier: string | null
  shipments: { store_id: string; status: string }[]
}

const byDate = (a: OpenTrip, b: OpenTrip) =>
  (a.planned_date ?? '9999-12-31').localeCompare(b.planned_date ?? '9999-12-31') || a.number - b.number

/**
 * Who takes the goods from store A: a trip of our own driver that goes to A
 * anyway (the earliest from today on); null when none does.
 */
export function proposePickupTrip(trips: OpenTrip[], fromStore: string, today: string): OpenTrip | null {
  return trips
    .filter(t => !t.carrier && t.shipments.some(s => s.store_id === fromStore && s.status !== 'cancelled'))
    .filter(t => !t.planned_date || t.planned_date >= today)
    .sort(byDate)[0] ?? null
}

/**
 * Where the goods for B go from Офис: together with a shipment to B that is
 * still being packed (or packed, not sent: it is opened again), the earliest
 * first; none = separately, in a new trip.
 */
export function proposeShipTrip(trips: OpenTrip[], toStore: string): OpenTrip | null {
  return trips
    .filter(t => t.shipments.some(s => s.store_id === toStore && (s.status === 'packing' || s.status === 'packed')))
    .sort(byDate)[0] ?? null
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export type PickupWho = {
  userId: string
  /** Sellers: their store. */
  storeId: string | null
  /** Admins and Офис: choose the driver, put the goods in a shipment. */
  office: boolean
}

/** Where each person opens a pickup: sellers in their own area. */
export const pickupHref = (id: string, office: boolean) => (office ? `/deliveries/pickups/${id}` : `/my-pickups/${id}`)

export function pickupTasks(rows: Pickup[], who: PickupWho, today: string): Task[] {
  const out: Task[] = []
  for (const p of rows) {
    const label = `Вземане ${formatPickupNumber(p.number)}`
    const n = linesText(p.lines.length, units(p))
    const late = isLate(p.planned_date, today)
    const driverText = p.driver_name
      ? `Взима ${p.driver_name}, ${whenText(p.planned_date, null, today)}${p.trip_number ? ` (курс ${formatTripNumber(p.trip_number)})` : ''}`
      : 'Още няма кой да го вземе'

    // 1. Store A: set the goods aside.
    if (p.status === 'approved' && who.storeId === p.from_store_id) {
      out.push({
        key: `pickup-aside-${p.id}`, tone: 'do', icon: 'package', label,
        title: `Отделете за ${p.to_name}: ${n}`,
        detail: `Сложете ги настрана, за да не се продадат. ${driverText}.`,
        items: itemsOf(p), href: pickupHref(p.id, who.office), cta: 'Отделих ги',
      })
    }
    // 2. Nobody chosen to take it: Офис and admins choose.
    if ((p.status === 'approved' || p.status === 'set_aside') && !p.driver_id && who.office) {
      out.push({
        key: `pickup-plan-${p.id}`, tone: 'do', icon: 'user', label,
        title: `Изберете кой и кога ще вземе от ${p.from_name}`,
        detail: `За ${p.to_name}: ${n}.`,
        href: pickupHref(p.id, true), cta: 'Избери шофьор',
      })
    }
    // 3. The driver: take it to Офис.
    if ((p.status === 'approved' || p.status === 'set_aside') && p.driver_id === who.userId) {
      out.push({
        key: `pickup-take-${p.id}`, tone: late ? 'late' : 'do', icon: 'truck', label,
        title: `Вземете от ${p.from_name}: ${n}`,
        when: whenText(p.planned_date, null, today),
        detail: [
          p.trip_number ? `С курс ${formatTripNumber(p.trip_number)}.` : null,
          `Занесете ги в Офис (те са за ${p.to_name}).`,
          p.status === 'set_aside' ? 'Отделени са.' : 'Още не са отделени: попитайте в обекта.',
        ].filter(Boolean).join(' '),
        items: itemsOf(p), href: pickupHref(p.id, who.office), cta: 'Взех ги',
      })
    }
    // 4. Офис: into a shipment for B.
    if (p.status === 'picked' && who.office) {
      out.push({
        key: `pickup-ship-${p.id}`, tone: 'do', icon: 'route', label,
        title: `Донесено от ${p.from_name} за ${p.to_name}: сложете в пратка`,
        detail: `${linesText(p.lines.filter(l => (l.picked_qty ?? 0) > 0).length, units(p, true))}. Prody предлага заедно с пратка за ${p.to_name} или отделно.`,
        items: itemsOf(p, true), href: pickupHref(p.id, true), cta: 'Към пратка',
      })
    }
  }
  return out
}

/** One line for the CEO: „Ботев → Варна · 3 продукта, 14 бр. · Взето“. */
export function pickupSummary(p: Pickup): string {
  const shipped = p.shipment_number ? ` · ${formatShipmentNumber(p.shipment_number)}` : ''
  return `${p.from_name} → ${p.to_name} · ${linesText(p.lines.length, units(p))} · ${stageLabel(p)}${shipped}`
}

// ---------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------

export type PickupAction = 'set_aside' | 'plan' | 'picked' | 'ship' | 'cancel'

/**
 * Store A's people set the goods aside; the chosen driver takes them; Офис and
 * admins may do every step (someone is ill, the driver forgot to press).
 */
export function mayDo(action: PickupAction, p: Pick<Pickup, 'status' | 'from_store_id' | 'driver_id'>, who: PickupWho): boolean {
  const before = p.status === 'approved' || p.status === 'set_aside'
  switch (action) {
    case 'set_aside': return p.status === 'approved' && (who.office || who.storeId === p.from_store_id)
    case 'plan': return before && who.office
    case 'picked': return before && (who.office || (!!p.driver_id && p.driver_id === who.userId))
    case 'ship': return p.status === 'picked' && who.office
    case 'cancel': return before && who.office
  }
}
