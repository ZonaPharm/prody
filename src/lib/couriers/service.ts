import { CARRIER_NAME, isCarrier, type Carrier } from '@/lib/deliveries/carriers'
import { formatShipmentNumber } from '@/lib/deliveries/format'
import { courierClient, missingAddressText, partyOf, type StoreAddress } from './index'
import { CourierError, type CourierOffice } from './types'

/**
 * What the screens ask of a courier, with our data: make the waybill of a shipment,
 * print its label, ask the courier to come, list its offices, and follow the shipments
 * on the way. Each step checks what is missing first (keys, addresses, packing) and
 * says it in one line, so the person can go on by hand.
 */

type Admin = any

const STORE_COLS = 'id, name, city, post_code, street, phone, contact_name, is_warehouse, is_active'

/** What goes in the courier's "contents" field. */
export const CONTENTS = 'Аптечни и козметични продукти'

async function rpc(admin: Admin, fn: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(fn, args)
  if (error) throw new CourierError(error.message || `${fn} не мина`)
  return data
}

async function officeStore(admin: Admin): Promise<StoreAddress> {
  const { data } = await (admin.from('stores') as any)
    .select(STORE_COLS).eq('is_warehouse', true).eq('is_active', true).limit(1).maybeSingle()
  if (!data) throw new CourierError('Няма активен обект Офис')
  return data
}

async function shipmentFor(admin: Admin, shipmentId: string) {
  const { data } = await (admin.from('shipments') as any)
    .select(`id, number, status, box_count, waybill_number, arrived_at, trip_id, store:stores!shipments_store_id_fkey(${STORE_COLS}), ` +
      'trip:trips!shipments_trip_id_fkey(id, number, status, carrier, handover_mode, handover_office_code)')
    .eq('id', shipmentId)
    .maybeSingle()
  if (!data) throw new CourierError('Пратката не е намерена')
  return data
}

function clientOrThrow(carrier: string | null | undefined) {
  if (!isCarrier(carrier)) throw new CourierError('Курсът е с наш шофьор: няма куриер')
  const c = courierClient(carrier)
  if (!c.client) throw new CourierError(c.reason)
  return c.client
}

/** Default weight when nobody weighs the boxes: 2 kg a box. */
export function defaultWeight(boxes: number | null | undefined): number {
  return Math.max(1, boxes ?? 1) * 2
}

/**
 * "Създай товарителница": the courier makes the waybill of a packed shipment, and its
 * number and price are saved as if typed (set_shipment_waybill). If saving fails the
 * courier's waybill is cancelled again, so none is left behind.
 */
export async function createWaybill(admin: Admin, shipmentId: string, userId: string, weightKg?: number | null) {
  const ship = await shipmentFor(admin, shipmentId)
  const trip = ship.trip
  const client = clientOrThrow(trip?.carrier)
  const name = CARRIER_NAME[client.carrier]
  if (ship.waybill_number) throw new CourierError(`Пратка ${formatShipmentNumber(ship.number)} вече има товарителница ${ship.waybill_number}`)
  if (ship.status !== 'packed') {
    throw new CourierError(`Първо опаковайте ${formatShipmentNumber(ship.number)}: броят кашони влиза в товарителницата`)
  }
  if (trip.handover_mode === 'dropoff' && !trip.handover_office_code) {
    throw new CourierError(`Изберете офиса на ${name}, където ще занесете кашоните („Предаване“)`)
  }
  const office = await officeStore(admin)
  const missing = [missingAddressText(office), missingAddressText(ship.store)].filter(Boolean)
  if (missing.length) throw new CourierError(`Липсва адрес за куриера. ${missing.join('. ')}.`)

  const parcels = Math.max(1, ship.box_count ?? 1)
  const created = await client.createWaybill({
    sender: partyOf(office),
    receiver: partyOf(ship.store),
    parcels,
    weightKg: weightKg && weightKg > 0 ? weightKg : defaultWeight(parcels),
    description: CONTENTS,
    reference: formatShipmentNumber(ship.number),
    dropoffOffice: trip.handover_mode === 'dropoff' ? trip.handover_office_code : null,
  })

  const { error } = await admin.rpc('set_shipment_waybill', {
    p_shipment_id: shipmentId,
    p_user: userId,
    p_number: created.number,
    p_price: created.price,
  })
  if (error) {
    await client.cancelWaybill(created.number).catch(() => undefined)
    throw new CourierError(`Товарителница ${created.number} не беше записана и е отказана при ${name}: ${error.message}`)
  }
  return { number: created.number, price: created.price, currency: created.currency }
}

/** Cancel the courier's waybill and clear the number (only before the trip leaves). */
export async function cancelWaybill(admin: Admin, shipmentId: string, userId: string) {
  const ship = await shipmentFor(admin, shipmentId)
  const client = clientOrThrow(ship.trip?.carrier)
  if (!ship.waybill_number) throw new CourierError('Пратката няма товарителница')
  if (ship.trip.status !== 'open') throw new CourierError('Курсът е тръгнал: товарителницата не се отказва оттук')
  await client.cancelWaybill(ship.waybill_number)
  await rpc(admin, 'set_shipment_waybill', { p_shipment_id: shipmentId, p_user: userId, p_number: '', p_price: null })
}

/** The label PDF of a shipment's waybill. */
export async function waybillLabel(admin: Admin, shipmentId: string) {
  const ship = await shipmentFor(admin, shipmentId)
  const client = clientOrThrow(ship.trip?.carrier)
  if (!ship.waybill_number) throw new CourierError('Пратката няма товарителница')
  return { number: ship.waybill_number as string, label: await client.label(ship.waybill_number) }
}

/**
 * "Поръчай куриер": the courier comes to Офис on the trip's handover day and hours
 * and takes every shipment of the trip.
 */
export async function requestPickup(admin: Admin, tripId: string, userId: string) {
  const { data: trip } = await (admin.from('trips') as any)
    .select('id, number, status, carrier, handover_mode, handover_date, handover_from, handover_to, ' +
      'shipments:shipments!shipments_trip_id_fkey(status, box_count, waybill_number)')
    .eq('id', tripId)
    .maybeSingle()
  if (!trip) throw new CourierError('Курсът не е намерен')
  const client = clientOrThrow(trip.carrier)
  const name = CARRIER_NAME[client.carrier]
  if (!client.requestPickup) throw new CourierError(`${name} не приема поръчка на куриер през API: обадете се или поръчайте от сайта им`)
  if (trip.status !== 'open') throw new CourierError('Курсът вече е тръгнал')
  if (trip.handover_mode !== 'pickup') throw new CourierError(`В „Предаване“ изберете „${name} идва в Офис“`)
  if (!trip.handover_date || !trip.handover_from || !trip.handover_to) throw new CourierError('В „Предаване“ изберете ден и часове')
  const live = (trip.shipments ?? []).filter((s: any) => s.status !== 'cancelled')
  const without = live.filter((s: any) => !s.waybill_number).length
  if (live.length === 0) throw new CourierError('Курсът няма пратки')
  if (without > 0) throw new CourierError(`${without === 1 ? '1 пратка няма' : `${without} пратки нямат`} товарителница`)
  const office = await officeStore(admin)
  const missing = missingAddressText(office)
  if (missing) throw new CourierError(`Липсва адрес за куриера. ${missing}.`)

  const parcels = live.reduce((n: number, s: any) => n + Math.max(1, s.box_count ?? 1), 0)
  const out = await client.requestPickup({
    sender: partyOf(office),
    numbers: live.map((s: any) => s.waybill_number),
    parcels,
    weightKg: defaultWeight(parcels),
    date: trip.handover_date,
    from: String(trip.handover_from).slice(0, 5),
    to: String(trip.handover_to).slice(0, 5),
  })
  await rpc(admin, 'set_trip_pickup_request', { p_trip_id: tripId, p_user: userId, p_request_id: out.id })
  return out
}

/**
 * Offices of a courier for "занасяме в офис": in Офис's town, the ones we used most
 * first. Without keys: only the ones we used before (typed by hand then).
 */
export async function officesFor(admin: Admin, carrier: Carrier): Promise<{ offices: (CourierOffice & { uses: number })[]; reason: string | null }> {
  const { data: used } = await (admin.from('trips') as any)
    .select('handover_office_code, handover_office_name')
    .eq('carrier', carrier)
    .eq('handover_mode', 'dropoff')
    .not('handover_office_name', 'is', null)
    .limit(1000)
  const uses = new Map<string, { name: string; n: number }>()
  for (const t of (used ?? []) as any[]) {
    const key = t.handover_office_code || t.handover_office_name
    const x = uses.get(key) ?? { name: t.handover_office_name, n: 0 }
    x.n += 1
    uses.set(key, x)
  }

  const c = courierClient(carrier)
  let list: CourierOffice[] = []
  let reason: string | null = c.reason
  if (c.client) {
    try {
      const office = await officeStore(admin)
      list = await c.client.offices(String(office.city ?? ''))
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e)
    }
  }
  const byCode = new Map(list.map(o => [o.code, { ...o, uses: uses.get(o.code)?.n ?? 0 }]))
  // Used before but not in the courier's list (typed by hand, or another town): still offered.
  for (const [key, u] of uses) {
    if (!byCode.has(key)) byCode.set(key, { code: key, name: u.name, address: '', uses: u.n })
  }
  const offices = [...byCode.values()].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'bg'))
  return { offices, reason }
}

export type SyncResult = { checked: number; arrived: number; errors: string[] }

/**
 * Follow the shipments that are with a courier: save the courier's last step, and the
 * ones it delivered become "Получена" (mark_shipment_arrived, source 'courier'), so
 * their stock is in the store. A courier without keys or tracking is skipped.
 */
export async function syncCourierStatuses(admin: Admin, opts: { userId?: string | null; limit?: number } = {}): Promise<SyncResult> {
  const { data: rows } = await (admin.from('shipments') as any)
    .select('id, number, carrier, waybill_number, sent_by')
    .eq('status', 'sent')
    .is('arrived_at', null)
    .not('carrier', 'is', null)
    .not('waybill_number', 'is', null)
    .order('sent_at')
    .limit(opts.limit ?? 200)
  const result: SyncResult = { checked: 0, arrived: 0, errors: [] }
  const byCarrier = new Map<Carrier, any[]>()
  for (const r of (rows ?? []) as any[]) {
    if (!isCarrier(r.carrier)) continue
    byCarrier.set(r.carrier, [...(byCarrier.get(r.carrier) ?? []), r])
  }
  for (const [carrier, list] of byCarrier) {
    const c = courierClient(carrier)
    if (!c.client?.track) continue
    let tracked
    try {
      tracked = await c.client.track(list.map(r => r.waybill_number))
    } catch (e) {
      result.errors.push(e instanceof Error ? e.message : String(e))
      continue
    }
    const byNumber = new Map(tracked.map(t => [t.number, t]))
    for (const r of list) {
      const t = byNumber.get(r.waybill_number)
      if (!t) continue
      result.checked += 1
      await (admin.from('shipments') as any)
        .update({ carrier_status: t.status.slice(0, 200) || null, carrier_status_at: t.at ?? new Date().toISOString() })
        .eq('id', r.id)
      if (!t.delivered) continue
      const by = opts.userId ?? r.sent_by
      const { data, error } = await admin.rpc('mark_shipment_arrived', { p_shipment_id: r.id, p_user: by, p_source: 'courier' })
      if (error) result.errors.push(`${formatShipmentNumber(r.number)}: ${error.message}`)
      else if (data?.arrived) result.arrived += 1
    }
  }
  return result
}
