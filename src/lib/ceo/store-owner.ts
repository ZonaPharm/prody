/**
 * Who has the acceptance of a shipment in a store when nobody took it with
 * „Поемам“ (Владимир, 2026-12-08): it stays with the store's people as they
 * are put on the stores, it does not wait for someone to take it.
 *
 *  1. Whoever sells in that store today (the latest sale of the Sofia day):
 *     the one on shift, and a substitute who works there today.
 *  2. Else the store's own sellers: the only one, or, when the store has more
 *     (Заимов: two who take turns), the one who sold there last.
 *  3. A store with nobody of its own stays with nobody: an admin takes it.
 *
 * Taking it with „Поемам“ or the CEO moving it on the board always wins
 * (that is task_claims, read before this). Labels, packing and problems keep
 * „Поемам“ as before. Pure: store-owner-db.ts reads the sales.
 */

import { worksInAdminArea, sofiaDay, type OpenTask, type Person } from './reminders'

/** One sale: where, by whom, when. */
export type SaleMark = { store_id: string; sold_by: string | null; created_at: string }

export type StoreOwner = {
  id: string
  /** today: sells there today; only: the store's only seller; last: of the store's sellers, sold there last. */
  why: 'today' | 'only' | 'last'
}

/** The store's own people: their store is it and they work in the till, not in the admin area. */
export function storePeople(storeId: string, people: Person[]): Person[] {
  return people.filter(p => p.active && p.store_id === storeId && !worksInAdminArea(p))
}

export function storeOwner(storeId: string, people: Person[], sales: SaleMark[], now: number): StoreOwner | null {
  const active = new Set(people.filter(p => p.active).map(p => p.id))
  const here = sales
    .filter(s => s.store_id === storeId && s.sold_by && active.has(s.sold_by))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const today = sofiaDay(now)
  const onShift = here.find(s => sofiaDay(s.created_at) === today)
  if (onShift) return { id: onShift.sold_by!, why: 'today' }

  const own = storePeople(storeId, people)
  if (own.length === 0) return null
  if (own.length === 1) return { id: own[0].id, why: 'only' }
  const mine = new Set(own.map(p => p.id))
  const last = here.find(s => mine.has(s.sold_by!))
  const id = last?.sold_by ?? [...own].sort((a, b) => a.name.localeCompare(b.name, 'bg'))[0].id
  return { id, why: 'last' }
}

/**
 * Puts each store acceptance nobody took on the name rule above gives; `auto`
 * marks it, so it is not released to „Никой“ and its reminder still reaches
 * the whole store (in the morning the one on shift is not known yet).
 */
export function withStoreOwners<T extends OpenTask>(tasks: T[], people: Person[], sales: SaleMark[], now: number): T[] {
  return tasks.map(t => {
    if (t.kind !== 'store' || t.ownerId || t.storeIds.length !== 1) return t
    const o = storeOwner(t.storeIds[0], people, sales, now)
    return o ? { ...t, ownerId: o.id, auto: o.why } : t
  })
}

/** The stores of the open store acceptances nobody took: the sales to read. */
export function unclaimedStores(tasks: Pick<OpenTask, 'kind' | 'ownerId' | 'storeIds'>[]): string[] {
  return [...new Set(tasks.filter(t => t.kind === 'store' && !t.ownerId && t.storeIds.length === 1).map(t => t.storeIds[0]))]
}
