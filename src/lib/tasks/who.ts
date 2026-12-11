import type { TasksFor } from '@/lib/deliveries/tasks-data'
import { canWorkDeliveries, hasRole, isCeo } from '@/lib/roles'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import type { Viewer } from './waiting'

type Person = {
  id: string
  email?: string | null
  role?: unknown
  roles?: unknown
  store_id?: string | null
}

export type TaskArea = 'admin' | 'seller'

/**
 * Which „Задачи“ a person gets in each part of the app: the admin area (/tasks:
 * admins and Офис) or the seller area (/my-tasks: the store, the driver). The
 * two pages and the strip on top of every screen ask the same way.
 */
export function tasksFor(user: Person, area: TaskArea): TasksFor {
  if (area === 'admin') {
    return {
      role: 'admin',
      userId: user.id,
      storeId: null,
      officeOnly: user.role !== 'admin',
      isDriver: hasRole(user, 'driver'),
      isCeo: isCeo(user),
    }
  }
  return {
    role: 'seller',
    userId: user.id,
    storeId: user.store_id ?? null,
    isDriver: hasRole(user, 'driver'),
  }
}

/**
 * The area a request may ask for: the admin area only for who the admin
 * layout lets in (an admin not looking as a seller, or Офис with deliveries on).
 */
export function allowedArea(user: Person, asked: TaskArea, viewAsSeller: boolean): TaskArea {
  if (asked !== 'admin') return 'seller'
  if (user.role === 'admin') return viewAsSeller ? 'seller' : 'admin'
  return canWorkDeliveries(user) && deliveriesEnabledFor(user.email ?? null) ? 'admin' : 'seller'
}

export function viewerOf(user: Person): Viewer {
  return { id: user.id, admin: hasRole(user, 'admin'), office: hasRole(user, 'office'), ceo: isCeo(user) }
}
