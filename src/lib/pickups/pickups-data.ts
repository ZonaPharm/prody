import { fetchByIds } from '@/lib/fetch-all'
import { isMissingDbObject } from '@/lib/ceo/gate'
import type { OpenTrip, Pickup, PickupStatus } from './pickups'

/**
 * Reads of „Вземане“ (service-role client, server only; the pages and routes
 * check who may). A missing table (migration 20270101 not run) reads as none.
 */

type Admin = any

const COLS = 'id, number, status, from_store_id, to_store_id, lines, driver_id, planned_date, trip_id, shipment_id, created_at, cancel_reason'

async function hydrate(admin: Admin, rows: any[]): Promise<Pickup[]> {
  if (rows.length === 0) return []
  const productIds = [...new Set(rows.flatMap(r => (Array.isArray(r.lines) ? r.lines : []).map((l: any) => l.product_id)))]
  const userIds = [...new Set(rows.map(r => r.driver_id).filter(Boolean))]
  const tripIds = [...new Set(rows.map(r => r.trip_id).filter(Boolean))]
  const shipmentIds = [...new Set(rows.map(r => r.shipment_id).filter(Boolean))]
  const [products, stores, users, trips, shipments] = await Promise.all([
    fetchByIds<any>(chunk => admin.from('products').select('id, name').in('id', chunk), productIds),
    admin.from('stores').select('id, name').limit(1000),
    userIds.length ? admin.from('users').select('id, display_name, email').in('id', userIds) : Promise.resolve({ data: [] }),
    tripIds.length ? admin.from('trips').select('id, number').in('id', tripIds) : Promise.resolve({ data: [] }),
    shipmentIds.length ? admin.from('shipments').select('id, number, status, trip_id').in('id', shipmentIds) : Promise.resolve({ data: [] }),
  ])
  const pname = new Map(products.map((p: any) => [p.id, p.name]))
  const sname = new Map((stores.data ?? []).map((s: any) => [s.id, s.name]))
  const uname = new Map((users.data ?? []).map((u: any) => [u.id, u.display_name || u.email || '—']))
  const tnum = new Map((trips.data ?? []).map((t: any) => [t.id, t.number]))
  const ship = new Map((shipments.data ?? []).map((s: any) => [s.id, s]))
  return rows.map(r => {
    const sh = r.shipment_id ? ship.get(r.shipment_id) as any : null
    return {
      id: r.id,
      number: r.number,
      status: r.status as PickupStatus,
      from_store_id: r.from_store_id,
      from_name: (sname.get(r.from_store_id) as string) ?? '—',
      to_store_id: r.to_store_id,
      to_name: (sname.get(r.to_store_id) as string) ?? '—',
      lines: (Array.isArray(r.lines) ? r.lines : []).map((l: any) => ({
        product_id: l.product_id,
        name: (pname.get(l.product_id) as string) ?? 'Продукт',
        qty: Number(l.qty) || 0,
        picked_qty: l.picked_qty == null ? null : Number(l.picked_qty),
      })),
      driver_id: r.driver_id ?? null,
      driver_name: r.driver_id ? (uname.get(r.driver_id) as string) ?? '—' : null,
      planned_date: r.planned_date ?? null,
      trip_id: r.trip_id ?? null,
      trip_number: r.trip_id ? (tnum.get(r.trip_id) as number) ?? null : null,
      shipment_id: r.shipment_id ?? null,
      shipment_number: sh?.number ?? null,
      shipment_status: sh?.status ?? null,
      shipment_trip_id: sh?.trip_id ?? null,
      created_at: r.created_at,
      cancel_reason: r.cancel_reason ?? null,
    }
  })
}

/** Pickups that still wait for someone here (before „В пратка“), oldest first. */
export async function readOpenPickups(admin: Admin): Promise<Pickup[]> {
  const { data, error } = await admin.from('store_pickups').select(COLS)
    .in('status', ['approved', 'set_aside', 'picked']).order('created_at').limit(500)
  if (error) {
    if (isMissingDbObject(error)) return []
    throw error
  }
  return hydrate(admin, data ?? [])
}

/** The latest ones for the CEO's overview: open, plus those finished in the last `days` days. */
export async function readRecentPickups(admin: Admin, days = 14, now = Date.now()): Promise<Pickup[]> {
  const since = new Date(now - days * 86400000).toISOString()
  const { data, error } = await admin.from('store_pickups').select(COLS)
    .or(`status.in.(approved,set_aside,picked),created_at.gte.${since}`)
    .order('created_at', { ascending: false }).limit(200)
  if (error) {
    if (isMissingDbObject(error)) return []
    throw error
  }
  return hydrate(admin, data ?? [])
}

export async function readPickup(admin: Admin, id: string): Promise<Pickup | null> {
  const { data, error } = await admin.from('store_pickups').select(COLS).eq('id', id).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) return null
    throw error
  }
  return data ? (await hydrate(admin, [data]))[0] : null
}

/** Trips not yet gone, with their stores: for the proposals (whom to send, what to join). */
export async function readOpenTrips(admin: Admin): Promise<OpenTrip[]> {
  // '*': carrier and planned_* come with later migrations.
  const { data, error } = await admin.from('trips')
    .select('*, shipments:shipments!shipments_trip_id_fkey(store_id, status)')
    .eq('status', 'open').order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  const rows = (data ?? []).filter((t: any) => !t.cancelled_at)
  const ids = [...new Set(rows.map((t: any) => t.planned_driver_id ?? t.driver_id).filter(Boolean))]
  const { data: users } = ids.length ? await admin.from('users').select('id, display_name, email').in('id', ids) : { data: [] }
  const uname = new Map((users ?? []).map((u: any) => [u.id, u.display_name || u.email || '—']))
  return rows.map((t: any) => {
    const driver = t.planned_driver_id ?? t.driver_id ?? null
    return {
      id: t.id,
      number: t.number,
      driver_id: driver,
      driver_name: driver ? (uname.get(driver) as string) ?? '—' : null,
      planned_date: t.planned_date ?? null,
      carrier: t.carrier ?? null,
      shipments: (t.shipments ?? []).map((s: any) => ({ store_id: s.store_id, status: s.status })),
    }
  })
}

/** Active people for the driver list (anyone may drive; Шофьор first). */
export async function readDrivers(admin: Admin): Promise<{ id: string; name: string; driver: boolean }[]> {
  const { data, error } = await admin.from('users').select('*').limit(1000)
  if (error) throw error
  return (data ?? [])
    .filter((u: any) => u.is_active !== false)
    .map((u: any) => ({
      id: u.id,
      name: u.display_name || u.email || '—',
      driver: Array.isArray(u.roles) ? u.roles.includes('driver') : u.role === 'driver',
    }))
    .sort((a: any, b: any) => Number(b.driver) - Number(a.driver) || a.name.localeCompare(b.name, 'bg'))
}
