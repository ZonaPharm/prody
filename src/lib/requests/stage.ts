/**
 * Where a store request is on its way, in the words people use (Владимир,
 * 2026-12-08: „статусите и последователността не е ок“). The database keeps its
 * statuses; what people read follows the real path:
 *
 *   Заявена → Одобрена → В курс → На път → Получена
 *
 * „В курс“ is a request that travels in a shipment still being packed (its
 * stock_requests.shipment_id, migration 20261222_request_auto_trip.sql); the
 * trip sends it („На път“) and the store's receipt closes it („Получена“).
 * Requests from before the trips keep their old words („Доставена“, „Изпълнена“).
 */

export type Stage =
  | 'waiting' | 'approved' | 'in_trip' | 'on_way' | 'arrived'
  | 'received' | 'received_short' | 'rejected'

export const STAGE_LABEL: Record<Stage, string> = {
  waiting: 'Чака одобрение',
  approved: 'Одобрена',
  in_trip: 'В курс',
  on_way: 'На път',
  arrived: 'Доставена',
  received: 'Получена',
  received_short: 'Получена частично',
  rejected: 'Отказана',
}

export const STAGE_COLOR: Record<Stage, string> = {
  waiting: 'bg-amber-100 text-amber-800 border-amber-200',
  approved: 'bg-sky-100 text-sky-800 border-sky-200',
  in_trip: 'bg-violet-100 text-violet-800 border-violet-200',
  on_way: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  arrived: 'bg-teal-100 text-teal-800 border-teal-200',
  received: 'bg-green-100 text-green-800 border-green-200',
  received_short: 'bg-orange-100 text-orange-800 border-orange-200',
  rejected: 'bg-red-100 text-red-800 border-red-200',
}

/** The stage of a request from its status and, when it has one, its shipment's status. */
export function requestStage(status: string, shipmentStatus?: string | null): Stage {
  switch (status) {
    case 'pending': return 'waiting'
    case 'accepted':
      return shipmentStatus && shipmentStatus !== 'cancelled' ? 'in_trip' : 'approved'
    case 'in_transit': return 'on_way'
    case 'delivered': return 'arrived'
    case 'confirmed':
    case 'fulfilled': return 'received'
    case 'partial': return 'received_short'
    case 'rejected': return 'rejected'
    default: return 'waiting'
  }
}

/** The path shown as steps. */
export const STEPS = ['Заявена', 'Одобрена', 'В курс', 'На път', 'Получена'] as const

/** How many of STEPS are done (1–5); a rejected request stops after the first. */
export function stepsDone(stage: Stage): number {
  switch (stage) {
    case 'waiting': case 'rejected': return 1
    case 'approved': return 2
    case 'in_trip': return 3
    case 'on_way': case 'arrived': return 4
    case 'received': case 'received_short': return 5
  }
}
