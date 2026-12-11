/**
 * „Какво ще стане“: what confirming a document does to stock and sales, in plain
 * words, shown before the button and written to the Дневник after it
 * (Владимир, 11.12: „да дава като обобщение какво ще направи със стоката и продажбите“).
 * Pure, so the screen and the server say the same thing.
 */

import { documentAction, type Direction } from './direction'
import type { DocKind } from './types'

export type SummaryLine = { name: string; quantity: number; unit_cost: number | null; last_cost: number | null }

const money = (n: number) => n.toFixed(2).replace('.', ',')
/** A sentence ends with one full stop, also after a name that ends with one („20 бр.“). */
const end = (t: string) => t.replace(/[.\s]+$/, '') + '.'
const MAX_LISTED = 6

/** A delivery made from the document (a draft first: stock moves only on „Запиши и приеми“). */
export function deliverySummary(input: {
  supplierName: string | null
  orderNumber: number | null
  /** No order for the document: Prody makes one with its products. */
  madeOrder?: boolean
  lines: SummaryLine[]
  /** Lines of the document left out. */
  skipped: number
}): string[] {
  const out: string[] = []
  const order = input.orderNumber != null ? `ПР-${String(input.orderNumber).padStart(6, '0')}` : null
  if (input.madeOrder || (!order && input.madeOrder !== false)) {
    out.push(`Поръчка към ${input.supplierName ?? 'доставчика'} няма: Prody прави поръчка${order ? ` ${order}` : ''} с продуктите от документа и от нея чернова на доставка. Наличностите не се променят, докато не я приемете („Запиши и приеми“ в Доставки).`)
  } else {
    out.push(`Прави се чернова на доставка${input.supplierName ? ` от ${input.supplierName}` : ''}${order ? ` по поръчка ${order}` : ''}. Наличностите не се променят, докато не я приемете („Запиши и приеми“ в Доставки).`)
  }
  const units = input.lines.reduce((s, l) => s + l.quantity, 0)
  if (input.lines.length) {
    const listed = input.lines.slice(0, MAX_LISTED).map(l => `${l.quantity} × ${l.name}`).join('; ')
    const more = input.lines.length > MAX_LISTED ? ` и още ${input.lines.length - MAX_LISTED}` : ''
    out.push(end(`При приемане в Офис влизат ${units} бр. от ${input.lines.length} ${input.lines.length === 1 ? 'продукт' : 'продукта'}: ${listed}${more}`))
  }
  out.push(order && !input.madeOrder ? `Разпределението по обекти идва от ${order}; може да се промени в доставката.` : 'Разпределението по обекти се избира в доставката.')
  const changed = input.lines.filter(l => l.unit_cost != null && l.last_cost != null && Math.abs(l.unit_cost - l.last_cost) >= 0.005)
  if (changed.length) {
    const listed = changed.slice(0, 4).map(l => `${l.name} ${money(l.last_cost!)} → ${money(l.unit_cost!)}`).join('; ')
    out.push(end(`Доставната цена се сменя при ${changed.length} ${changed.length === 1 ? 'продукт' : 'продукта'}: ${listed}${changed.length > 4 ? ' …' : ''}`))
  }
  const total = input.lines.reduce((s, l) => s + l.quantity * (l.unit_cost ?? 0), 0)
  if (total > 0) out.push(`Общо ${money(total)} с ДДС.`)
  if (input.skipped) out.push(`${input.skipped} ${input.skipped === 1 ? 'ред от документа не влиза' : 'реда от документа не влизат'}.`)
  out.push('Продажбите не се променят.')
  return out
}

/**
 * A document closed with „Готово“ (no delivery). A document that could have been
 * a delivery says so, so the Дневник shows it was closed on purpose.
 */
export function doneSummary(kind: DocKind, direction: Direction): string[] {
  const action = documentAction(kind, direction)
  const first = action.delivery
    ? 'Отбелязан като готов без доставка: стоката не влиза в Prody от този документ.'
    : action.dispatch
      ? 'Отбелязан като готов без изписване: стоката не излиза от Prody по този документ.'
      : action.text
  return [first, 'Наличностите и продажбите не се променят.']
}
