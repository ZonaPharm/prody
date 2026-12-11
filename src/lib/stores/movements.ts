import { formatDeliveryNumber, formatShipmentNumber } from '@/lib/deliveries/format'

/**
 * „Наличност и движения“ of one place (Владимир, 2026-12-11, за Телекомплект:
 * „винаги да знаем какво имаме при тях като бройка и да има отчетност кое кога е
 * занесено, изнесено“). Every line of stock_movements of the place, in words.
 *
 * A transfer is two movements with the same counterpart: transfer_in at the place
 * that got the units (source_store_id = where from) and transfer_out at the place that
 * gave them (source_store_id = where to).
 */
export type StoreMovement = {
  id: string
  type: string
  quantity: number
  unit_cost: number | string | null
  product_id: string
  source_store_id: string | null
  shipment_id: string | null
  delivery_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

export type StoreMovementLine = {
  id: string
  at: string
  productId: string
  /** Signed: + came in, − went out. */
  qty: number
  /** „Пратка П-000038 от Офис“, „Изнесено към Варна“, „Ревизия“… */
  what: string
  who: string | null
  note: string | null
}

export type MovementNames = {
  store: (id: string | null) => string | null
  person: (id: string | null) => string | null
  shipmentNumber: (id: string | null) => number | null
  deliveryNumber: (id: string | null) => number | null
}

export function describeStoreMovement(m: StoreMovement, names: MovementNames): StoreMovementLine {
  const other = names.store(m.source_store_id)
  const ship = m.shipment_id ? formatShipmentNumber(names.shipmentNumber(m.shipment_id)) : ''
  const delivery = m.delivery_id ? formatDeliveryNumber(names.deliveryNumber(m.delivery_id)) : ''
  const qty = Number(m.quantity) || 0
  let what: string
  switch (m.type) {
    case 'transfer_in':
      what = [ship ? `Пратка ${ship}` : 'Получено', other ? `от ${other}` : null].filter(Boolean).join(' ')
      break
    case 'transfer_out':
      what = [ship ? `Пратка ${ship}` : 'Изнесено', other ? `към ${other}` : null].filter(Boolean).join(' ')
      break
    case 'restock':
      what = delivery ? `Доставка ${delivery}` : 'Зареждане'
      break
    case 'sell':
      what = 'Продажба'
      break
    case 'void':
      what = 'Сторно'
      break
    case 'correction':
      what = /^Ревизия/.test(m.notes ?? '') ? (m.notes as string) : 'Корекция'
      break
    case 'delivery_cancel':
      what = delivery ? `Отказана доставка ${delivery}` : 'Отказана доставка'
      break
    case 'reversal':
      what = 'Поправка'
      break
    case 'client_dispatch':
      // The note already says it all: „Изписване И-000007 към Фирма“ / „Отменено изписване И-000007: …“.
      what = m.notes || (qty < 0 ? 'Изписване към клиент' : 'Отменено изписване към клиент')
      break
    default:
      what = qty >= 0 ? 'Внесено' : 'Изнесено'
  }
  const note = m.notes && m.notes !== what ? m.notes : null
  return { id: m.id, at: m.created_at, productId: m.product_id, qty, what, who: names.person(m.created_by), note }
}

/** Brought in and taken out over the lines (both as positive numbers). */
export function movementTotals(lines: { qty: number }[]): { in: number; out: number } {
  let inQty = 0
  let outQty = 0
  for (const l of lines) {
    if (l.qty > 0) inQty += l.qty
    else outQty -= l.qty
  }
  return { in: inQty, out: outQty }
}
