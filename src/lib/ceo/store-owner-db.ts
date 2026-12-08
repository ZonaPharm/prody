import { fetchAll } from '@/lib/fetch-all'
import { unclaimedStores, withStoreOwners, type SaleMark } from './store-owner'
import type { OpenTask, Person } from './reminders'

type Admin = any

/** How far back „who sold there last“ looks (Заимов: the two take turns by days). */
export const STORE_OWNER_DAYS = 30

/**
 * The sales the store rule needs: these stores, the last STORE_OWNER_DAYS days,
 * only where, who and when (service-role client, server only).
 */
export async function readSaleMarks(admin: Admin, storeIds: string[], now: number): Promise<SaleMark[]> {
  if (storeIds.length === 0) return []
  const from = new Date(now - STORE_OWNER_DAYS * 86400000).toISOString()
  return fetchAll<SaleMark>(() => admin.from('sales')
    .select('id, store_id, sold_by, created_at')
    .in('store_id', storeIds)
    .gte('created_at', from)
    .order('id'))
}

/**
 * The open tasks with every store acceptance nobody took on the name of whoever
 * works in that store (store-owner.ts). If the sales cannot be read, the tasks
 * stay as they were: with nobody, as before this rule.
 */
export async function withStoreOwnersDb<T extends OpenTask>(admin: Admin, tasks: T[], people: Person[], now: number): Promise<T[]> {
  const stores = unclaimedStores(tasks)
  if (stores.length === 0) return tasks
  try {
    return withStoreOwners(tasks, people, await readSaleMarks(admin, stores, now), now)
  } catch (e) {
    console.error('store owners: sales not read:', e instanceof Error ? e.message : JSON.stringify(e))
    return tasks
  }
}
