/**
 * Reads the state right after a step, for „Какво следва“
 * (GET /api/next-step). Read only. Admin-area steps read with the person's own
 * session (admins and Офис may read deliveries and trips); a store's steps read
 * one shipment with the service role, only after checking it is the person's
 * own store.
 */

import { sofiaToday } from '@/lib/date-utils'
import { getDeliveryDetail, getStoreOptions } from '@/lib/deliveries/queries'
import { getShipment, getTripDetail } from '@/lib/deliveries/work'
import { getAdminState } from '@/lib/deliveries/tasks-data'
import {
  afterAccepted,
  afterCollected,
  afterDelivery,
  afterLabelling,
  afterTrip,
  tripSnap,
  type NextViewer,
  type TripStep,
} from './build'
import type { NextStepInfo } from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase types are out of date (CLAUDE.md)
type Db = any

/** The steps the server knows the next part of. Others are said by the screen itself. */
export const SERVER_KINDS = ['delivery-saved', 'labelled', 'trip-created', 'packed', 'trip-sent', 'handover-set', 'store-accepted', 'collected'] as const
export type ServerKind = (typeof SERVER_KINDS)[number]

export function isServerKind(k: string): k is ServerKind {
  return (SERVER_KINDS as readonly string[]).includes(k)
}

/** Admin-area steps: only admins and Офис do them. */
export const ADMIN_KINDS: ReadonlySet<ServerKind> = new Set(['delivery-saved', 'labelled', 'trip-created', 'packed', 'trip-sent', 'handover-set'])

export type LoadArgs = {
  kind: ServerKind
  id: string | null
  /** labelled: what the signature returned (labelled, ready, signals). */
  counts: { labelled: number; ready: number; signals: number }
  viewer: NextViewer & { storeId: string | null; deliveries: boolean }
}

export class NotYours extends Error {}

export async function loadNextStep(session: Db, admin: Db, a: LoadArgs): Promise<NextStepInfo | null> {
  const today = sofiaToday()
  const v = a.viewer

  switch (a.kind) {
    case 'delivery-saved': {
      if (!a.id) return null
      const [d, stores] = await Promise.all([getDeliveryDetail(session, a.id), getStoreOptions(session)])
      if (!d) return null
      const shop = new Map(stores.filter(s => !s.is_warehouse).map(s => [s.id, s.name]))
      const planned = new Set<string>()
      for (const i of d.items) for (const p of i.plan) if (p.planned_qty - p.shipped_qty > 0 && shop.has(p.store_id)) planned.add(shop.get(p.store_id)!)
      return afterDelivery({
        id: d.id,
        number: d.number,
        units: d.items.reduce((n, i) => n + i.quantity, 0),
        received: d.items.reduce((n, i) => n + i.received_qty, 0),
        toLabel: d.items.reduce((n, i) => n + (i.needs_label === false ? 0 : Math.max(0, i.received_qty - i.labelled_qty)), 0),
        stores: [...planned].sort((x, y) => x.localeCompare(y, 'bg')),
      }, v)
    }

    case 'labelled': {
      const s = await getAdminState(session)
      return afterLabelling({
        ...a.counts,
        leftToLabel: s.labelDeliveries.reduce((n, d) => n + d.units, 0),
        nextDeliveryId: s.labelDeliveries[0]?.id ?? null,
        readyStores: s.readyStores,
      }, v)
    }

    case 'trip-created':
    case 'trip-sent':
    case 'handover-set': {
      if (!a.id) return null
      const t = await getTripDetail(session, a.id)
      return t ? afterTrip(a.kind as TripStep, tripSnap(t, today), v) : null
    }

    case 'packed': {
      if (!a.id) return null
      const s = await getShipment(session, a.id)
      if (!s) return null
      const t = await getTripDetail(session, s.trip_id)
      return t ? afterTrip('packed', tripSnap(t, today), v, { packedStore: s.store_name }) : null
    }

    case 'store-accepted':
    case 'collected': {
      if (!a.id) return null
      const s = await getShipment(admin, a.id, { store: true })
      if (!s) return null
      const own = !!v.storeId && s.store_id === v.storeId
      if (!own && !v.deliveries) throw new NotYours()
      if (a.kind === 'collected') {
        return afterCollected({ id: s.id, number: s.number, accepted: s.status === 'received' || s.status === 'received_with_issues' })
      }
      let otherWaiting: { id: string; number: number }[] = []
      if (own) {
        const { data } = await admin
          .from('shipments')
          .select('id, number')
          .eq('store_id', s.store_id)
          .eq('status', 'sent')
          .neq('id', s.id)
          .order('number')
          .limit(20)
        otherWaiting = ((data ?? []) as { id: string; number: number }[]).map(r => ({ id: r.id, number: r.number }))
      }
      const info = afterAccepted({
        id: s.id,
        number: s.number,
        differences: s.lines.filter(l => l.received_qty != null && l.received_qty !== l.qty).length,
        collect: own && s.collect_note && !s.collect_done_at ? { note: s.collect_note, carrier: s.carrier } : null,
        otherWaiting,
      })
      // An admin accepting for the store („Приеми вместо обекта“): the store's own
      // buttons are not theirs, and the stock is the store's, not theirs.
      return own ? info : { ...info, done: `Стоката е в наличността на ${s.store_name}.`, expected: null, action: null }
    }
  }
}
