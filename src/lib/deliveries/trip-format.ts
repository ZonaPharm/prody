import type { ShipmentStatus, TripStatus } from './work'
import { isCarrier, sentLabel } from './carriers'

/** How trips (К-…) and shipments (П-…) read on screen. */

export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  open: 'Събира се',
  departed: 'Тръгнал',
  completed: 'Завършен',
  cancelled: 'Отказан',
}

export const TRIP_STATUS_TONE: Record<TripStatus, string> = {
  open: 'bg-amber-50 text-amber-800 border-amber-200',
  departed: 'bg-blue-50 text-blue-800 border-blue-200',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
}

export const SHIPMENT_STATUS_LABEL: Record<ShipmentStatus, string> = {
  packing: 'Опакова се',
  packed: 'Чака шофьора',
  sent: 'На път',
  received: 'Приета',
  received_with_issues: 'Приета с проблем',
  cancelled: 'Отказана',
}

export const SHIPMENT_STATUS_TONE: Record<ShipmentStatus, string> = {
  packing: 'bg-amber-50 text-amber-800 border-amber-200',
  packed: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  sent: 'bg-blue-50 text-blue-800 border-blue-200',
  received: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  received_with_issues: 'bg-red-50 text-red-700 border-red-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
}

/**
 * The trip can leave when it has shipments and every one is packed. With a courier
 * every shipment also needs its waybill (send_trip checks the same).
 */
export function tripReadyToSend(shipments: { status: ShipmentStatus; waybill_number?: string | null }[], carrier?: string | null): boolean {
  const live = shipments.filter(s => s.status !== 'cancelled')
  return live.length > 0 && live.every(s => s.status === 'packed' && (!isCarrier(carrier) || !!s.waybill_number))
}

/** Shipments of a courier trip that still have no waybill. */
export function missingWaybills<S extends { status: ShipmentStatus; waybill_number?: string | null }>(shipments: S[], carrier?: string | null): S[] {
  if (!isCarrier(carrier)) return []
  return shipments.filter(s => s.status !== 'cancelled' && !s.waybill_number)
}

/**
 * A shipment's status as people read it, with the courier in mind: "Чака куриера"
 * when packed, then "Изпратена · Еконт" while the courier has it and "Получена ·
 * за проверка" once it reached the store; our own driver reads as before.
 */
export function shipmentLabel(s: { status: ShipmentStatus; carrier?: string | null; arrived_at?: string | null }): string {
  if (s.status === 'packed' && isCarrier(s.carrier)) return 'Чака куриера'
  if (s.status === 'sent') return sentLabel(s)
  return SHIPMENT_STATUS_LABEL[s.status]
}

/**
 * The trip's status as people read it: an open trip whose shipments are all packed
 * is not "Събира се" any more, it waits only for the driver to sign and leave.
 */
export function tripStatusLabel(status: TripStatus, shipments: { status: ShipmentStatus; waybill_number?: string | null }[], carrier?: string | null): string {
  if (isCarrier(carrier)) {
    if (status === 'open' && tripReadyToSend(shipments)) return tripReadyToSend(shipments, carrier) ? 'Чака куриера' : 'Чака товарителници'
    if (status === 'departed') return 'Изпратен с куриер'
  }
  if (status === 'open' && tripReadyToSend(shipments)) return 'Чака шофьора'
  return TRIP_STATUS_LABEL[status]
}

/** "2 кашона", "1 кашон" */
export function boxesText(n: number | null | undefined): string {
  if (!n) return ''
  return `${n} ${n === 1 ? 'кашон' : 'кашона'}`
}
