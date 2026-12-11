import { loadActive as loadPriceItems } from '@/lib/price-changes/data'
import { adminTasks as priceAdminTasks, ceoTasks as priceCeoTasks, officeTasks as priceOfficeTasks, storeTasks as priceStoreTasks } from '@/lib/price-changes/model'
import { readOpenPickups } from '@/lib/pickups/pickups-data'
import { pickupTasks, type Pickup } from '@/lib/pickups/pickups'
import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { getOrderTaskRows, orderTasks, type OrderTaskRow } from '@/lib/supplier-orders/tasks'
import { getLeaveTaskRows } from '@/lib/leave/data'
import { leaveTasks } from '@/lib/leave/tasks'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { meetingTasks, type Meeting } from '@/lib/meetings/meetings'
import { invitedMeetings } from '@/lib/meetings/page-data'
import { readOpenTasks, readPeople } from '@/lib/ceo/reminders-db'
import { readSaleMarks } from '@/lib/ceo/store-owner-db'
import { storeOwner } from '@/lib/ceo/store-owner'
import { readManualFor } from '@/lib/ceo/manual-tasks-db'
import { manualCard } from '@/lib/ceo/manual-tasks'
import { formatHours } from '@/lib/ceo/tasks-report'
import { expiryTaskCards } from '@/lib/expiry/expiry-data'

/** YYYY-MM-DD of a moment in Europe/Sofia. */
const sofiaDayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
import { getStoreOptions } from './queries'
import { readyByStore, labelItems } from './queue'
import {
  countOpenProblems,
  getLabelItems,
  getOpenPlanRows,
  getTrips,
  getUnsentLines,
  getWaitingAtStores,
  getWaitingToReceive,
} from './work'
import {
  adminTasks,
  claimRefs,
  withClaims,
  withStoreOwner,
  collectTasks,
  handoverTasks,
  driverPoolTasks,
  driverTasks,
  sortTasks,
  storeTasks,
  withOverdue,
  type AdminTrip,
  type ClaimRow,
  type CollectRow,
  type DriverTrip,
  type HandoverTrip,
  type StorePlanned,
  type StoreShipment,
  type Task,
} from './tasks'

/**
 * Reads behind "Задачи" and the count beside it in the menu.
 *
 * Sellers may not read trips or plans (RLS), so the driver's trips and the
 * store's incoming goods are read with the service-role client, always filtered
 * to this person's own id or own store, on the server only. The Офис cards use
 * the admin's own session, like "За работа".
 */

type Db = any

const OPEN_DELIVERY = ['expected', 'in_progress']

function hhmm(t: string | null | undefined): string | null {
  return t ? String(t).slice(0, 5) : null
}

/** Trips this person is to drive (open) or drives now (departed). */
export async function getDriverTrips(db: Db, userId: string): Promise<DriverTrip[]> {
  const { data, error } = await db
    .from('trips')
    .select(
      'id, number, status, planned_date, planned_time, departed_at, notes, planned_driver_id, driver_id, carrier, ' +
        'shipments:shipments!shipments_trip_id_fkey(id, status, box_count, store:stores!shipments_store_id_fkey(name), ' +
        'lines:shipment_lines!shipment_lines_shipment_id_fkey(qty))',
    )
    .in('status', ['open', 'departed'])
    .or(`planned_driver_id.eq.${userId},driver_id.eq.${userId}`)
    .order('number')
    .limit(100)
  if (error) throw error
  return (data ?? [])
    // An open trip belongs to its planned driver; once it left, to who signed.
    // A courier trip is nobody's to drive: who handed it over is not its driver.
    .filter((t: any) => !t.carrier && (t.status === 'open' ? t.planned_driver_id === userId : t.driver_id === userId))
    .map((t: any) => ({
      id: t.id,
      number: t.number,
      status: t.status,
      planned_date: t.planned_date ?? null,
      planned_time: hhmm(t.planned_time),
      departed_at: t.departed_at,
      notes: t.notes,
      shipments: (t.shipments ?? [])
        .map((s: any) => ({
          store: s.store?.name ?? '?',
          status: s.status,
          boxes: s.box_count ?? null,
          units: (s.lines ?? []).reduce((n: number, l: any) => n + l.qty, 0),
        }))
        .sort((a: any, b: any) => a.store.localeCompare(b.store, 'bg')),
    }))
}

/** Open courier trips this person takes to the courier (or hands over when it comes). */
export async function getHandoverTrips(db: Db, userId: string): Promise<HandoverTrip[]> {
  const { data, error } = await db
    .from('trips')
    .select('id, number, carrier, handover_mode, handover_date, handover_from, handover_to, handover_office_name, pickup_request_id, ' +
      'shipments:shipments!shipments_trip_id_fkey(status, box_count, waybill_number, store:stores!shipments_store_id_fkey(name))')
    .eq('status', 'open')
    .eq('handover_user_id', userId)
    .not('carrier', 'is', null)
    .order('number')
    .limit(50)
  if (error) throw error
  return (data ?? []).map((t: any) => ({
    id: t.id,
    number: t.number,
    carrier: t.carrier,
    mode: t.handover_mode ?? null,
    date: t.handover_date ?? null,
    from: hhmm(t.handover_from),
    to: hhmm(t.handover_to),
    office: t.handover_office_name ?? null,
    pickup_request_id: t.pickup_request_id ?? null,
    shipments: (t.shipments ?? [])
      .map((s: any) => ({ status: s.status, store: s.store?.name ?? '?', boxes: s.box_count ?? null, waybill: s.waybill_number ?? null }))
      .sort((a: any, b: any) => a.store.localeCompare(b.store, 'bg')),
  }))
}

const COLLECT_SELECT = 'id, number, status, carrier, store_id, collect_note, collect_to_store_id, collect_done_at, ' +
  'store:stores!shipments_store_id_fkey(name), collect_to:stores!shipments_collect_to_store_id_fkey(name)'

/**
 * "Вземи от куриера" for one store: what it is to take from the courier (shipments on
 * the way or just accepted, not yet ticked) and what others take for it (until 3 days
 * after they took it).
 */
export async function getCollectRows(db: Db, storeId: string | null): Promise<CollectRow[]> {
  if (!storeId) return []
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const [take, forUs] = await Promise.all([
    db.from('shipments').select(COLLECT_SELECT)
      .eq('store_id', storeId).in('status', ['sent', 'received'])
      .not('collect_note', 'is', null).is('collect_done_at', null)
      .order('number').limit(50),
    db.from('shipments').select(COLLECT_SELECT)
      .eq('collect_to_store_id', storeId).in('status', ['sent', 'received'])
      .or(`collect_done_at.is.null,collect_done_at.gte.${since}`)
      .order('number').limit(50),
  ])
  if (take.error) throw take.error
  if (forUs.error) throw forUs.error
  const seen = new Set<string>()
  return [...(take.data ?? []), ...(forUs.data ?? [])]
    .filter((r: any) => !seen.has(r.id) && seen.add(r.id))
    .map((r: any) => ({
      shipment_id: r.id,
      number: r.number,
      status: r.status,
      carrier: r.carrier ?? null,
      store_id: r.store_id,
      store: r.store?.name ?? '?',
      note: r.collect_note ?? '',
      to_store_id: r.collect_to_store_id,
      to_store: r.collect_to?.name ?? '?',
      done_at: r.collect_done_at ?? null,
    }))
}

async function warehouseId(db: Db): Promise<string | null> {
  const { data } = await db.from('stores').select('id').eq('is_warehouse', true).eq('is_active', true).limit(1).maybeSingle()
  return data?.id ?? null
}

/** Shipments to this store that are on a trip or on the way (not yet accepted). */
export async function getStoreIncoming(db: Db, storeId: string): Promise<StoreShipment[]> {
  const rows = await fetchAll<any>(() =>
    db
      .from('shipments')
      .select(
        'id, number, status, box_count, carrier, waybill_number, arrived_at, ' +
          'trip:trips!shipments_trip_id_fkey!inner(number, status, planned_date, planned_time, carrier, ' +
          'planned_driver:users!trips_planned_driver_id_fkey(display_name), driver:users!trips_driver_id_fkey(display_name)), ' +
          'lines:shipment_lines!shipment_lines_shipment_id_fkey(qty, plan_id, product_id, product:products!shipment_lines_product_id_fkey(name))',
      )
      .eq('store_id', storeId)
      .in('status', ['packing', 'packed', 'sent'])
      .in('trip.status', ['open', 'departed'])
      .order('number'),
  )
  return rows
    .filter(s => s.trip && s.trip.status !== 'cancelled')
    .map(s => ({
      id: s.id,
      number: s.number,
      status: s.status,
      boxes: s.box_count ?? null,
      trip_number: s.trip?.number ?? null,
      planned_date: s.trip?.planned_date ?? null,
      planned_time: hhmm(s.trip?.planned_time),
      driver: s.trip?.carrier ? null : s.trip?.driver?.display_name ?? s.trip?.planned_driver?.display_name ?? null,
      carrier: s.carrier ?? s.trip?.carrier ?? null,
      waybill: s.waybill_number ?? null,
      arrived_at: s.arrived_at ?? null,
      lines: (s.lines ?? []).map((l: any) => ({
        product_id: l.product_id,
        product_name: l.product?.name ?? '—',
        qty: l.qty,
        plan_id: l.plan_id ?? null,
      })),
    }))
}

/**
 * What open deliveries plan for this store and no trip carries yet: planned −
 * shipped − what sits on a trip that has not left (taken from `incoming`).
 */
export async function getStorePlanned(db: Db, storeId: string, incoming: StoreShipment[]): Promise<StorePlanned[]> {
  const rows = await fetchAll<any>(() =>
    db
      .from('delivery_item_plan')
      .select(
        'id, planned_qty, shipped_qty, ' +
          'item:delivery_items!delivery_item_plan_delivery_item_id_fkey!inner(product_id, ' +
          'delivery:deliveries!delivery_items_delivery_id_fkey!inner(status), product:products(name))',
      )
      .eq('store_id', storeId)
      .in('item.delivery.status', OPEN_DELIVERY)
      .order('id'),
  )
  const onTrip = new Map<string, number>()
  for (const s of incoming) {
    if (s.status === 'sent') continue
    for (const l of s.lines) if (l.plan_id) onTrip.set(l.plan_id, (onTrip.get(l.plan_id) ?? 0) + l.qty)
  }
  return rows
    .filter(r => r.item?.delivery && OPEN_DELIVERY.includes(r.item.delivery.status))
    .map(r => ({
      product_id: r.item.product_id,
      product_name: r.item.product?.name ?? '—',
      qty: Math.max(0, r.planned_qty - r.shipped_qty - (onTrip.get(r.id) ?? 0)),
    }))
    .filter(r => r.qty > 0)
}

/** The store's incoming goods in one read: shipments and what is being prepared. */
export async function getStoreIncomingAll(db: Db, storeId: string | null) {
  if (!storeId) return { ships: [] as StoreShipment[], planned: [] as StorePlanned[] }
  const ships = await getStoreIncoming(db, storeId)
  const planned = await getStorePlanned(db, storeId, ships)
  return { ships, planned }
}

export async function getAdminState(supabase: Db) {
  const [toReceive, plan, toLabel, unsent, trips, atStores, stores, problems] = await Promise.all([
    getWaitingToReceive(supabase),
    getOpenPlanRows(supabase),
    getLabelItems(supabase),
    getUnsentLines(supabase),
    getAdminTrips(supabase),
    getWaitingAtStores(supabase),
    getStoreOptions(supabase),
    countOpenProblems(supabase),
  ])
  const storeName = new Map(stores.map((s: any) => [s.id, s.name]))
  const warehouse = new Set(stores.filter((s: any) => s.is_warehouse).map((s: any) => s.id))
  const label = labelItems(toLabel, id => storeName.get(id) ?? '?')
  return {
    toReceive: toReceive.map(d => ({ id: d.id, number: d.number, units: d.units })),
    labelDeliveries: labelByDelivery(label),
    readyStores: readyByStore(plan, unsent)
      .filter(r => storeName.has(r.store_id) && !warehouse.has(r.store_id))
      .map(r => ({ name: storeName.get(r.store_id) as string, units: r.units }))
      .sort((a, b) => a.name.localeCompare(b.name, 'bg')),
    trips,
    problems,
    atStores: atStores.length,
  }
}

/** The label rows grouped per delivery, oldest delivery first. */
function labelByDelivery(rows: { delivery_id: string; delivery_number: number | null; expected: number }[]) {
  const m = new Map<string, { id: string; number: number | null; rows: number; units: number }>()
  for (const r of rows) {
    const d = m.get(r.delivery_id) ?? { id: r.delivery_id, number: r.delivery_number, rows: 0, units: 0 }
    d.rows++
    d.units += r.expected
    m.set(r.delivery_id, d)
  }
  return [...m.values()].sort((a, b) => (a.number ?? 0) - (b.number ?? 0))
}

/**
 * Who has taken which of these tasks („Поемам“). Server only (service role);
 * before migration 20261209_task_claims the table is missing and nobody has any.
 */
export async function getClaims(admin: Db, refs: string[]): Promise<ClaimRow[]> {
  if (refs.length === 0) return []
  const rows = await fetchByIds<any>(
    ids => admin.from('task_claims').select('kind, ref_id, user_id, user:users!task_claims_user_id_fkey(display_name)').in('ref_id', ids),
    refs,
  )
  return rows.map(r => ({ kind: r.kind, ref_id: r.ref_id, user_id: r.user_id, name: r.user?.display_name ?? null }))
}

export async function getAdminTrips(supabase: Db): Promise<AdminTrip[]> {
  const { data, error } = await supabase
    .from('trips')
    .select('id, number, status, planned_date, planned_time, planned_driver_id, carrier, planned_driver:users!trips_planned_driver_id_fkey(display_name), ' +
      'shipments:shipments!shipments_trip_id_fkey(status, waybill_number, store:stores!shipments_store_id_fkey(name))')
    .eq('status', 'open')
    .order('number')
    .limit(200)
  if (error) throw error
  return (data ?? []).map((t: any) => ({
    id: t.id,
    number: t.number,
    status: t.status,
    planned_driver_id: t.planned_driver_id ?? null,
    planned_driver: t.planned_driver?.display_name ?? null,
    planned_date: t.planned_date ?? null,
    planned_time: hhmm(t.planned_time),
    carrier: t.carrier ?? null,
    shipments: (t.shipments ?? []).map((s: any) => ({ status: s.status, waybill_number: s.waybill_number ?? null, store: s.store?.name ?? undefined })),
  }))
}

export type NotificationRow = {
  id: string
  kind: string
  title: string
  body: string | null
  link: string | null
  created_at: string
  read_at: string | null
}

/** The person's latest notifications (RLS: only their own). */
export async function getNotifications(supabase: Db, userId: string, limit = 30): Promise<NotificationRow[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('id, kind, title, body, link, created_at, read_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return data ?? []
}

export async function countUnread(supabase: Db, userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .is('read_at', null)
  if (error) throw error
  return count ?? 0
}

export type TasksFor = {
  role: 'admin' | 'seller'
  userId: string
  storeId: string | null
  /** Офис without Администратор: no receiving, problems or stores cards. */
  officeOnly?: boolean
  /**
   * Has the Шофьор role: also sees every trip packed and waiting for transport,
   * not only the ones chosen for them (set from the roles, PR #11).
   */
  isDriver?: boolean
  /** CEO: also every leave waiting for approval (Отпуски). */
  isCeo?: boolean
}

/** Where the leave cards open: sellers have their own area. */
export function leaveHref(who: Pick<TasksFor, 'role'>): string {
  return who.role === 'admin' ? '/leave' : '/my-leave'
}

/**
 * Everything on "Задачи" for one person. Each part fails on its own: a missing
 * table (migration not run yet) leaves that part empty instead of the page.
 */
export async function loadTasks(supabase: Db, admin: Db, who: TasksFor): Promise<{ tasks: Task[]; notifications: NotificationRow[] }> {
  const today = sofiaToday()
  // Admins see "чака шофьора" on their own Офис cards; the pool is for the other drivers.
  const pool = who.isDriver && who.role !== 'admin'
  // Orders to suppliers: admins only (Офис does not order).
  const ordersFor = who.role === 'admin' && !who.officeOnly
  const [driving, store, office, notifications, poolTrips, orders, handover, collects, manual, meetings, leave, expiry, pickups, prices] = await Promise.all([
    getDriverTrips(admin, who.userId).catch(logEmpty<DriverTrip[]>('driver trips', [])),
    who.role === 'seller'
      ? getStoreIncomingAll(admin, who.storeId).catch(logEmpty('store incoming', { ships: [] as StoreShipment[], planned: [] as StorePlanned[] }))
      : Promise.resolve({ ships: [] as StoreShipment[], planned: [] as StorePlanned[] }),
    who.role === 'admin' ? getAdminState(supabase).catch(logEmpty('admin state', null)) : Promise.resolve(null),
    getNotifications(supabase, who.userId).catch(logEmpty<NotificationRow[]>('notifications', [])),
    pool ? getAdminTrips(admin).catch(logEmpty<AdminTrip[]>('driver pool', [])) : Promise.resolve([] as AdminTrip[]),
    ordersFor ? getOrderTaskRows(supabase).catch(logEmpty<OrderTaskRow[]>('supplier orders', [])) : Promise.resolve([] as OrderTaskRow[]),
    getHandoverTrips(admin, who.userId).catch(logEmpty<HandoverTrip[]>('courier handover', [])),
    (async () => {
      // Sellers: their store; Офис and admins: what is taken from a courier for Офис.
      const storeId = who.role === 'seller' ? who.storeId : await warehouseId(admin)
      return { storeId, rows: await getCollectRows(admin, storeId) }
    })().catch(logEmpty('courier collect', { storeId: null as string | null, rows: [] as CollectRow[] })),
    manualTasks(admin, who.userId).catch(logEmpty<Task[]>('manual tasks', [])),
    myMeetings(admin, who.userId),
    getLeaveTaskRows(admin, who.userId, !!who.isCeo).catch(logEmpty('leave', { leaves: [], people: [] })),
    // Срок на годност: the seller's store; Офис in the admin area.
    (async () => {
      const storeId = who.role === 'seller' ? who.storeId : await warehouseId(admin)
      if (!storeId) return [] as Task[]
      const { data } = await admin.from('stores').select('id, name, is_warehouse').eq('id', storeId).maybeSingle()
      return expiryTaskCards(admin, data ? { id: data.id, name: data.name, warehouse: !!data.is_warehouse } : null, today,
        who.role === 'seller' ? '/my-expiry' : '/expiry')
    })().catch(logEmpty<Task[]>('expiry', [])),
    readOpenPickups(admin).catch(logEmpty<Pickup[]>('store pickups', [])),
    priceTasks(admin, who).catch(logEmpty<Task[]>('price changes', [])),
  ])
  const all = sortTasks([
    ...manual,
    ...driverTasks(driving, today, { admin: who.role === 'admin' }),
    ...storeTasks(store.ships, store.planned, today),
    ...(office ? adminTasks(office, today, { office: who.officeOnly }) : []),
    ...driverPoolTasks(poolTrips, who.userId, today),
    ...orderTasks(orders, today, sofiaDayOf),
    ...handoverTasks(handover, today, { admin: who.role === 'admin' }),
    ...collectTasks(collects.rows, collects.storeId, { admin: who.role !== 'seller' }),
    ...leaveTasks({ me: who.userId, ceo: !!who.isCeo, today, leaves: leave.leaves, people: leave.people, href: leaveHref(who) }),
    ...meetingTasks(meetings, Date.now(), today, who.role === 'admin' ? 'admin' : 'seller'),
    ...expiry,
    ...prices,
    ...pickupTasks(pickups, { userId: who.userId, storeId: who.role === 'seller' ? who.storeId : null, office: who.role === 'admin' }, today),
  ])
  const refs = claimRefs(all)
  const [claims, over] = await Promise.all([
    getClaims(admin, refs).catch(logEmpty<ClaimRow[]>('task claims', [])),
    refs.length ? overdueRefs(admin).catch(logEmpty('overdue', new Map<string, number>())) : new Map<string, number>(),
  ])
  const claimed = withClaims(all, claims)
  const owned = who.role === 'seller' && who.storeId && claimed.some(t => t.claim?.kind === 'store' && !t.claim.by)
    ? withStoreOwner(claimed, await storeOwnerOf(admin, who.storeId).catch(logEmpty('store owner', null)))
    : claimed
  return { tasks: withOverdue(owned, over, formatHours), notifications }
}

/**
 * Смяна на цена: the seller's store (new prices to acknowledge, labels to swap or
 * coming); Офис and admins: labels to print, send, swap in Офис; admins: the choice
 * for a price written outside the form; the CEO: proposals to approve.
 */
async function priceTasks(admin: Db, who: TasksFor): Promise<Task[]> {
  if (who.role === 'seller') {
    if (!who.storeId) return []
    const [{ data: me }, { data: store }] = await Promise.all([
      admin.from('users').select('created_at').eq('id', who.userId).maybeSingle(),
      admin.from('stores').select('id, name').eq('id', who.storeId).maybeSingle(),
    ])
    if (!store) return []
    const { items } = await loadPriceItems(admin, { id: who.userId, since: me?.created_at ?? null }, who.storeId)
    return priceStoreTasks(items, store, '/my-price-changes')
  }
  const { items, changes } = await loadPriceItems(admin, { id: who.userId }, null)
  return [
    ...(who.isCeo ? priceCeoTasks(changes, '/price-changes') : []),
    ...(who.officeOnly ? [] : priceAdminTasks(changes, items, '/price-changes')),
    ...priceOfficeTasks(items, '/price-changes'),
  ]
}

/** Who works in this store by the store rule (src/lib/ceo/store-owner.ts), with the name. */
async function storeOwnerOf(admin: Db, storeId: string) {
  const now = Date.now()
  const [people, sales] = await Promise.all([readPeople(admin), readSaleMarks(admin, [storeId], now)])
  const o = storeOwner(storeId, people, sales, now)
  return o ? { ...o, name: people.find(p => p.id === o.id)?.name ?? '—' } : null
}

/** Tasks the CEO gave this person directly (migration 20261212_manual_tasks). */
async function manualTasks(admin: Db, userId: string): Promise<Task[]> {
  const rows = await readManualFor(admin, userId)
  if (rows.length === 0) return []
  const ids = [...new Set(rows.map(r => r.created_by).filter(Boolean) as string[])]
  const { data } = await admin.from('users').select('id, display_name, email').in('id', ids)
  const names = new Map<string, string | null>((data ?? []).map((u: any) => [u.id, u.display_name || u.email || null]))
  const now = Date.now()
  return rows.map(r => manualCard(r, (r.created_by && names.get(r.created_by)) || null, now))
}

/** Open tasks past the CEO's deadline: hours past it, by `${kind}:${ref}` (as on the cards). */
async function overdueRefs(admin: Db): Promise<Map<string, number>> {
  const open = await readOpenTasks(admin, Date.now())
  return new Map(open.filter(t => t.over != null).map(t => [t.key, t.over!]))
}

/** „Срещи“ this person is invited to; none while meetings are not set up or the tables are missing. */
function myMeetings(admin: Db, userId: string): Promise<Meeting[]> {
  if (!meetingsEnabled()) return Promise.resolve([])
  return invitedMeetings(admin, userId).catch(logEmpty<Meeting[]>('meetings', []))
}

function logEmpty<T>(what: string, empty: T) {
  return (e: unknown): T => {
    console.error(`tasks: ${what} failed:`, e instanceof Error ? e.message : JSON.stringify(e))
    return empty
  }
}
