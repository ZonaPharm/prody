import { hasRole } from '@/lib/roles'

type Person = { role?: unknown; roles?: unknown; store_id?: string | null; is_active?: boolean | null }

/**
 * Who may mark or take out expiring units of a store: an admin anywhere; Офис
 * in Офис; a seller in their own store. Same stores as the cards they see.
 */
export function mayActOn(person: Person | null | undefined, storeId: string, warehouseId: string | null): boolean {
  if (!person || person.is_active === false || !storeId) return false
  if (person.role === 'admin' || hasRole(person, 'admin')) return true
  if (warehouseId && storeId === warehouseId && hasRole(person, 'office')) return true
  return !!person.store_id && person.store_id === storeId
}

/** The stores a person can open on the „Срок на годност“ page, first the default one. */
export function storesFor<T extends { id: string }>(person: Person, stores: T[], warehouseId: string | null): T[] {
  return stores.filter(s => mayActOn(person, s.id, warehouseId))
}
