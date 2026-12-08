import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'

/**
 * A store request that travels in a shipment (approve_requests, migration
 * 20261222_request_auto_trip.sql) moves with that shipment: the trip sends it,
 * the store receives it in „Пратки“. The old single steps (Прехвърли и изпрати,
 * Маркирай като доставена, Приключи, the seller's „Потвърди“) would move the
 * stock a second time or close it beside the shipment, so they refuse it.
 */

type Admin = any

export type RequestShipment = {
  shipment_id: string
  shipment_number: number | null
  shipment_status: string
  trip_id: string | null
  trip_number: number | null
}

export type LinkedStep = 'ship' | 'deliver' | 'fulfill' | 'reject' | 'confirm'

/** The refusal for a step on a request that is in a shipment; null when the step is fine. */
export function linkedRefusal(step: LinkedStep, s: RequestShipment | null): string | null {
  if (!s || s.shipment_status === 'cancelled') return null
  const ship = formatShipmentNumber(s.shipment_number)
  const trip = formatTripNumber(s.trip_number)
  if (step === 'confirm') return `Тази заявка идва с пратка ${ship}: приемете пратката в „Пратки“.`
  if (step === 'reject') {
    return ['packing', 'packed'].includes(s.shipment_status)
      ? `Заявката е в курс ${trip}, пратка ${ship}: първо махнете пратката от курса.`
      : `Заявката вече тръгна с пратка ${ship}.`
  }
  return `Заявката е в курс ${trip}, пратка ${ship}: тя се движи с пратката, без отделна стъпка.`
}

/**
 * The shipment of one request, or null (none, or the database before the
 * migration: then the old steps work as before).
 */
export async function requestShipment(admin: Admin, requestId: string): Promise<RequestShipment | null> {
  const { data, error } = await (admin.from('stock_requests') as any)
    .select('shipment_id, shipment:shipments(number, status, trip_id, trip:trips(number))')
    .eq('id', requestId)
    .maybeSingle()
  if (error || !data?.shipment_id) return null
  const sh = Array.isArray(data.shipment) ? data.shipment[0] : data.shipment
  const trip = Array.isArray(sh?.trip) ? sh.trip[0] : sh?.trip
  return {
    shipment_id: data.shipment_id,
    shipment_number: sh?.number ?? null,
    shipment_status: sh?.status ?? 'packing',
    trip_id: sh?.trip_id ?? null,
    trip_number: trip?.number ?? null,
  }
}

/** For the route: a 409 message when this step may not run on this request. */
export async function linkedProblem(admin: Admin, requestId: string, step: LinkedStep): Promise<string | null> {
  return linkedRefusal(step, await requestShipment(admin, requestId))
}
