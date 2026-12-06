/**
 * How deliveries read on screen: numbers, statuses, the line status computed
 * from its counters, and one sentence per log entry. Pure functions only.
 */

import { LABEL_KIND_LABEL, type LabelKind } from '@/lib/label-kind'

export type DeliveryStatus = 'draft' | 'expected' | 'in_progress' | 'completed' | 'cancelled'

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  draft: 'Чернова',
  expected: 'Очаква се',
  in_progress: 'В работа',
  completed: 'Завършена',
  cancelled: 'Отказана',
}

export const DELIVERY_STATUS_TONE: Record<DeliveryStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  expected: 'bg-amber-50 text-amber-800 border-amber-200',
  in_progress: 'bg-blue-50 text-blue-800 border-blue-200',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
}

export function deliveryStatusLabel(status: string): string {
  return DELIVERY_STATUS_LABEL[status as DeliveryStatus] ?? status
}

function pad(n: number): string {
  return String(n).padStart(6, '0')
}

/** Д-000124, or "Чернова" while the draft has no number yet. */
export function formatDeliveryNumber(number: number | null | undefined): string {
  return number == null ? 'Чернова' : `Д-${pad(number)}`
}

export function formatShipmentNumber(number: number | null | undefined): string {
  return number == null ? '' : `П-${pad(number)}`
}

export function formatTripNumber(number: number | null | undefined): string {
  return number == null ? '' : `К-${pad(number)}`
}

/** 1234.5 → "1 234,50 €" (two decimals; unit costs with more are rounded only for display). */
export function formatMoney(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
}

/** "120 бр." or "120 бр. (10 кутии по 12)" when the line came in boxes. */
export function formatQtyWithPacks(qty: number, packSize: number | null | undefined): string {
  const pack = packSize && packSize > 1 ? packSize : 1
  if (pack === 1) return `${qty} бр.`
  const boxes = Math.floor(qty / pack)
  const rest = qty - boxes * pack
  const boxWord = boxes === 1 ? 'кутия' : 'кутии'
  return rest === 0
    ? `${qty} бр. (${boxes} ${boxWord} по ${pack})`
    : `${qty} бр. (${boxes} ${boxWord} по ${pack} + ${rest} бр.)`
}

export type LineCounters = {
  quantity: number
  received_qty: number
  /** When given: received units still without a label make the line "Чака етикет". */
  labelled_qty?: number
  plan: { planned_qty: number; ready_qty: number; shipped_qty: number }[]
}

export type LineStatus =
  | 'expected'
  | 'partially_received'
  | 'received'
  | 'waiting_label'
  | 'ready'
  | 'partially_shipped'
  | 'shipped'

export const LINE_STATUS_LABEL: Record<LineStatus, string> = {
  expected: 'Очаква се',
  partially_received: 'Частично получен',
  received: 'Получен (остава в Офис)',
  waiting_label: 'Чака етикет',
  ready: 'Готов за изпращане',
  partially_shipped: 'Частично изпратен',
  shipped: 'Изпратен',
}

/**
 * The status of one line follows its counters; nobody picks it by hand.
 * Очаква се → Частично получен → Чака етикет → Готов за изпращане →
 * Частично изпратен → Изпратен. A line with no plan stays in Офис once received.
 */
export function lineStatus(line: LineCounters): LineStatus {
  if (line.received_qty <= 0) return 'expected'
  if (line.received_qty < line.quantity) return 'partially_received'
  const planned = line.plan.reduce((s, p) => s + p.planned_qty, 0)
  const ready = line.plan.reduce((s, p) => s + p.ready_qty, 0)
  const shipped = line.plan.reduce((s, p) => s + p.shipped_qty, 0)
  if (line.labelled_qty != null && line.labelled_qty < line.received_qty) return 'waiting_label'
  if (planned <= 0) return 'received'
  if (shipped >= planned) return 'shipped'
  if (shipped > 0) return 'partially_shipped'
  if (ready >= planned) return 'ready'
  return 'waiting_label'
}

export type SignalReason = 'short' | 'partial' | 'damaged' | 'wrong_product' | 'wrong_label' | 'missing' | 'other'

export const SIGNAL_REASON_LABEL: Record<SignalReason, string> = {
  short: 'По-малко',
  partial: 'Частично',
  damaged: 'Повредено',
  wrong_product: 'Грешен продукт',
  wrong_label: 'Грешен етикет',
  missing: 'Липсва изцяло',
  other: 'Друго',
}

export const SIGNAL_STEP_LABEL: Record<string, string> = {
  receive: 'Получаване',
  label: 'Етикетиране',
  pack: 'Опаковане',
  store_receive: 'Получаване в обекта',
}

export const SIGNAL_RESOLUTION_LABEL: Record<string, string> = {
  corrected: 'Поправени бройки',
  returned_to_supplier: 'Връщане към доставчика',
  found: 'Намерено',
  other: 'Друго',
  recounted: 'Грешно въведено при приемане, поправено',
}

export type EventForText = {
  type: string
  qty: number | null
  details: Record<string, unknown> | null
  product_name?: string | null
  store_name?: string | null
  /** For plan_changed: store id → name, to say what moved. */
  store_names?: Map<string, string>
}

/** "Пловдив 20 → 0, Ботев 0 → 10" from a plan_changed event's before/after. */
function planChangeText(d: Record<string, unknown>, names?: Map<string, string>): string {
  const before = (d.before ?? {}) as Record<string, number>
  const after = (d.after ?? {}) as Record<string, number>
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(id => (before[id] ?? 0) !== (after[id] ?? 0))
    .map(id => `${names?.get(id) ?? '?'} ${before[id] ?? 0} → ${after[id] ?? 0}`)
    .join(', ')
}

function signalReasonText(reason: unknown): string {
  return SIGNAL_REASON_LABEL[reason as SignalReason] ?? String(reason ?? '')
}

/** "Само цена" for a label_kind event detail; null when there is none. */
function labelKindText(kind: unknown): string | null {
  return typeof kind === 'string' && kind in LABEL_KIND_LABEL ? LABEL_KIND_LABEL[kind as LabelKind] : null
}

/** One line of the delivery log, without who and when (shown beside it). */
export function eventText(e: EventForText): string {
  const product = e.product_name ? `„${e.product_name}“` : ''
  const store = e.store_name ?? ''
  const qty = e.qty ?? 0
  const d = e.details ?? {}
  switch (e.type) {
    case 'created':
      return 'Създадена чернова'
    case 'saved': {
      const items = typeof d.items === 'number' ? `, ${d.items} ${d.items === 1 ? 'ред' : 'реда'}` : ''
      return `Записана като ${formatDeliveryNumber(typeof d.number === 'number' ? d.number : null)}${items}`
    }
    case 'received':
      return `Получени ${qty} бр. ${product} в ${store || 'Офис'}`.trim()
    case 'plan_changed': {
      const change = planChangeText(d, e.store_names)
      return `Променено разпределение на ${product}${change ? `: ${change}` : ''}`.trim()
    }
    case 'ready':
      if (qty < 0) return `Махнати от готовите ${-qty} бр. ${product}${store ? ` за ${store}` : ''}${d.plan ? ' (променен план)' : d.label_kind ? ' (вече трябва етикет)' : ''}`
      return `${d.auto === true ? 'Готови без етикет' : 'Готови'} ${qty} бр. ${product}${store ? ` за ${store}` : ''}`
    case 'labelled': {
      const kind = labelKindText(d.label_kind)
      if (kind && qty < 0) return `Върнати за етикетиране ${-qty} бр. ${product}: видът етикет стана „${kind}“`.replace(/\s+/g, ' ')
      if (kind) return `Без етикетиране ${qty} бр. ${product}: видът етикет стана „${kind}“`.replace(/\s+/g, ' ')
      return `Етикетирани ${qty} бр. ${product}`.trim()
    }
    case 'trip_created':
      return 'Създаден курс'
    case 'packed':
      return 'Опакована пратка'
    case 'unpacked':
      return 'Опаковането е отворено отново'
    case 'trip_changed':
      return d.action === 'removed'
        ? `Пратката е махната от курса${store ? ` (${store})` : ''}${typeof d.reason === 'string' && d.reason ? `: ${d.reason}` : ''}`
        : `Добавени ${qty} бр. в курса`
    case 'sent':
      return `Изпратена пратка${store ? ` към ${store}` : ''}`
    case 'store_received':
      return `Пратката е приета${store ? ` в ${store}` : ''}`
    case 'signal_raised': {
      const step = SIGNAL_STEP_LABEL[String(d.step)] ?? ''
      const counts = d.qty_expected != null || d.qty_actual != null
        ? ` (очаквани ${d.qty_expected ?? '—'}, реално ${d.qty_actual ?? '—'})`
        : ''
      return `Не е наред${step ? ` при ${step.toLowerCase()}` : ''}: ${signalReasonText(d.reason)} ${product}${counts}`.replace(/\s+/g, ' ').trim()
    }
    case 'signal_resolved':
      return 'Решен сигнал'
    case 'receipt_corrected': {
      const why = typeof d.note === 'string' && d.note ? `: ${d.note}` : ''
      return `Поправено приемане${store ? ` в ${store}` : ''} ${product}: получени ${d.from ?? '—'} → ${d.to ?? '—'} от ${d.qty ?? '—'}${why}`.replace(/\s+/g, ' ').trim()
    }
    case 'cancelled': {
      const why = typeof d.reason === 'string' && d.reason ? `: ${d.reason}` : ''
      const out = qty > 0 ? `. Извадени ${qty} бр. от наличностите` : ''
      const short = typeof d.short_units === 'number' && d.short_units > 0
        ? `, ${d.short_units} бр. не са извадени (вече продадени)`
        : ''
      return `Отказана${why}${out}${short}`
    }
    case 'completed':
      return 'Завършена'
    default:
      return e.type
  }
}
