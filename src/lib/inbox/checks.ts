/**
 * The checks shown beside a read document, so a person sees at once what does
 * not add up. Pure: no database (tested in checks.test.ts).
 *
 *  - the lines add up to the document's total, and net + VAT = gross;
 *  - each line: quantity × price = line value;
 *  - the supplier is known (by ЕИК, sender or name) and its ЕИК matches;
 *  - every line has a product from the catalogue (a guess by name is amber);
 *  - quantities against the order (ПР);
 *  - the price against the last delivery (more than 15 % off is amber);
 *  - the same document was not already processed.
 */
import { documentAction, type DirectionInfo } from './direction'
import type { Check, DocLine, MatchResult, ReadDoc } from './types'

const round2 = (n: number) => Math.round(n * 100) / 100
const fmt = (n: number) => n.toFixed(2).replace('.', ',')

/** Allowed rounding difference for a sum of `count` rounded values. */
export function tolerance(total: number, count = 1): number {
  return Math.max(0.02, 0.01 * count, Math.abs(total) * 0.001)
}

/** Net value of a line: as printed, else quantity × price. */
export function lineNet(l: DocLine): number | null {
  if (l.line_total != null) return l.line_total
  if (l.quantity != null && l.unit_price != null) return l.quantity * l.unit_price
  if (l.quantity != null && l.unit_price_vat != null && l.vat_rate != null) return (l.quantity * l.unit_price_vat) / (1 + l.vat_rate / 100)
  return null
}

/**
 * Price per unit with VAT, as a delivery keeps it (Владимир: the supplier's price
 * with VAT becomes the purchase price). `defaultVat` when the line has no rate.
 */
export function unitCostWithVat(l: DocLine, defaultVat: number | null = null): number | null {
  if (l.unit_price_vat != null) return round4(l.unit_price_vat)
  const vat = l.vat_rate ?? defaultVat
  if (vat == null) return null
  if (l.unit_price != null) return round4(l.unit_price * (1 + vat / 100))
  if (l.line_total != null && l.quantity) return round4((l.line_total / l.quantity) * (1 + vat / 100))
  return null
}
const round4 = (n: number) => Math.round(n * 10000) / 10000

/** The VAT rate of the whole document when the lines do not carry one: from its totals. */
export function documentVatRate(doc: ReadDoc): number | null {
  const { net, vat } = doc.totals
  if (net && vat != null && net > 0) {
    const r = (vat / net) * 100
    for (const known of [20, 9, 0]) if (Math.abs(r - known) < 0.6) return known
  }
  const rates = [...new Set(doc.lines.map(l => l.vat_rate).filter((r): r is number => r != null))]
  return rates.length === 1 ? rates[0] : null
}

/** Lines whose quantity × price is not their printed value. */
export function badLineMath(doc: ReadDoc): number[] {
  const out: number[] = []
  doc.lines.forEach((l, i) => {
    if (l.quantity == null || l.unit_price == null || l.line_total == null) return
    // Prices are often printed to 4 or 5 places and line values rounded to 2.
    if (Math.abs(l.quantity * l.unit_price - l.line_total) > tolerance(l.line_total, 1) + 0.005 * Math.abs(l.quantity)) out.push(i)
  })
  return out
}

/** Checks that only mean something on a delivery (we receive the goods). */
const DELIVERY_ONLY = new Set(['supplier', 'products', 'guessed', 'order', 'price', 'cost'])

export function directionCheck(d: DirectionInfo): Check {
  const how = d.by === 'eik' ? ' (по ЕИК)' : d.by === 'name' ? ' (по името)' : d.by === 'person' ? ' (избрано от човек)' : ''
  if (d.value === 'in') return { key: 'direction', level: 'ok', text: `Входящ: получаваме стока${d.other ? ` от ${d.other}` : ''}${how}.` }
  if (d.value === 'out') return { key: 'direction', level: 'warn', text: `Изходящ: ние продаваме или предаваме стока${d.other ? ` на ${d.other}` : ''}${how}. Не е доставка.` }
  if (d.value === 'internal') return { key: 'direction', level: 'warn', text: `Документ между нашите фирми${how}. Не е доставка от доставчик.` }
  return { key: 'direction', level: 'warn', text: 'Не е ясно дали получаваме, или ние продаваме: нито една от страните не е наша фирма. Изберете посоката.' }
}

export function documentChecks(doc: ReadDoc, match: MatchResult, direction?: DirectionInfo): Check[] {
  const all = deliveryChecks(doc, match)
  if (!direction) return all
  const notDelivery = !documentAction(doc.kind, direction.value).delivery && direction.value !== 'unknown'
  return [directionCheck(direction), ...(notDelivery ? all.filter(c => !DELIVERY_ONLY.has(c.key)) : all)]
}

function deliveryChecks(doc: ReadDoc, match: MatchResult): Check[] {
  const checks: Check[] = []

  // --- Sums ---------------------------------------------------------------
  const nets = doc.lines.map(lineNet)
  const known = nets.filter((n): n is number => n != null)
  if (!doc.lines.length) {
    checks.push({ key: 'lines', level: 'bad', text: 'В документа не са разчетени редове със стока.' })
  } else if (doc.totals.net != null && known.length === nets.length) {
    const sum = known.reduce((s, n) => s + n, 0)
    const diff = round2(sum - doc.totals.net)
    checks.push(Math.abs(diff) <= tolerance(doc.totals.net, known.length)
      ? { key: 'sum', level: 'ok', text: `Сборът на редовете (${fmt(sum)}) е равен на общата сума без ДДС.` }
      : { key: 'sum', level: 'bad', text: `Сборът на редовете е ${fmt(sum)}, а в документа пише ${fmt(doc.totals.net)} без ДДС (разлика ${fmt(diff)}). Някой ред е разчетен грешно или липсва.` })
  } else if (doc.totals.gross != null && doc.lines.every(l => l.quantity != null && l.unit_price_vat != null)) {
    const sum = doc.lines.reduce((s, l) => s + l.quantity! * l.unit_price_vat!, 0)
    const diff = round2(sum - doc.totals.gross)
    checks.push(Math.abs(diff) <= tolerance(doc.totals.gross, doc.lines.length)
      ? { key: 'sum', level: 'ok', text: `Сборът на редовете (${fmt(sum)}) е равен на общата сума с ДДС.` }
      : { key: 'sum', level: 'bad', text: `Сборът на редовете с ДДС е ${fmt(sum)}, а в документа пише ${fmt(doc.totals.gross)} (разлика ${fmt(diff)}).` })
  } else if (doc.kind === 'invoice' || doc.kind === 'credit_note') {
    checks.push({ key: 'sum', level: 'warn', text: 'Общата сума или цените на редовете не са разчетени: сборът не може да се провери.' })
  }

  if (doc.totals.net != null && doc.totals.vat != null && doc.totals.gross != null) {
    const diff = round2(doc.totals.net + doc.totals.vat - doc.totals.gross)
    if (Math.abs(diff) > tolerance(doc.totals.gross)) {
      checks.push({ key: 'vat', level: 'bad', text: `Без ДДС ${fmt(doc.totals.net)} + ДДС ${fmt(doc.totals.vat)} не прави ${fmt(doc.totals.gross)}.` })
    }
  }

  const bad = badLineMath(doc)
  if (bad.length) {
    checks.push({ key: 'line_math', level: 'bad', text: `Количество × цена не е равно на стойността на ред ${bad.map(i => i + 1).join(', ')}.` })
  }

  // --- Supplier -------------------------------------------------------------
  const docEik = doc.supplier.eik
  if (!match.supplier) {
    checks.push({ key: 'supplier', level: 'bad', text: `Доставчикът „${doc.supplier.name ?? '?'}“${docEik ? ` (ЕИК ${docEik})` : ''} не е намерен в Prody. Изберете го.` })
  } else if (match.supplier.eik && docEik && match.supplier.eik !== docEik) {
    checks.push({ key: 'supplier', level: 'bad', text: `ЕИК в документа е ${docEik}, а на ${match.supplier.name} в Prody е ${match.supplier.eik}.` })
  } else if (match.supplier.by === 'eik') {
    checks.push({ key: 'supplier', level: 'ok', text: `Доставчик ${match.supplier.name}, познат по ЕИК.` })
  } else {
    checks.push({ key: 'supplier', level: 'warn', text: `Доставчик ${match.supplier.name}, познат по ${match.supplier.by === 'sender' ? 'подателя на писмото' : 'името'}${docEik ? `; ЕИК ${docEik} ще се запомни` : ''}.` })
  }

  // --- Products -------------------------------------------------------------
  const none = match.lines.filter(l => !l.product_id).length
  const guessed = match.lines.filter(l => l.product_id && l.match === 'name').length
  if (doc.lines.length) {
    if (none) checks.push({ key: 'products', level: 'bad', text: `${none} ${none === 1 ? 'ред няма' : 'реда нямат'} продукт от каталога: изберете или създайте.` })
    if (guessed) checks.push({ key: 'guessed', level: 'warn', text: `${guessed} ${guessed === 1 ? 'продукт е познат' : 'продукта са познати'} само по името: проверете ги.` })
    if (!none && !guessed) checks.push({ key: 'products', level: 'ok', text: 'Всички редове са свързани с продукти от каталога.' })
  }

  // --- Order (ПР) -----------------------------------------------------------
  if (match.order) {
    const diffs = match.lines.filter(l => l.ordered_qty != null && doc.lines[l.index]?.quantity != null && doc.lines[l.index].quantity !== l.ordered_qty)
    const notOrdered = match.lines.filter(l => l.product_id && l.ordered_qty == null).length
    const num = `ПР-${String(match.order.number).padStart(6, '0')}`
    if (!diffs.length && !notOrdered && !match.missing_from_doc.length) {
      checks.push({ key: 'order', level: 'ok', text: `Бройките съвпадат с поръчка ${num}.` })
    } else {
      const parts: string[] = []
      if (diffs.length) parts.push(`${diffs.length} ${diffs.length === 1 ? 'ред е' : 'реда са'} с други бройки`)
      if (notOrdered) parts.push(`${notOrdered} не ${notOrdered === 1 ? 'е поръчан' : 'са поръчани'}`)
      if (match.missing_from_doc.length) parts.push(`${match.missing_from_doc.length} поръчани ги няма в документа`)
      checks.push({ key: 'order', level: 'warn', text: `Спрямо поръчка ${num}: ${parts.join(', ')}.` })
    }
  } else if (match.supplier && doc.lines.length) {
    checks.push({ key: 'order', level: 'warn', text: 'Няма изпратена поръчка (ПР) към този доставчик, която да отговаря на документа.' })
  }

  // --- Price against the last delivery -------------------------------------
  const jumps = match.lines.filter(l => l.last_cost && l.unit_cost != null && Math.abs(l.unit_cost - l.last_cost) / l.last_cost > 0.15)
  if (jumps.length) {
    checks.push({ key: 'price', level: 'warn', text: `${jumps.length} ${jumps.length === 1 ? 'цена се различава' : 'цени се различават'} с над 15 % от последната доставка.` })
  }
  if (doc.lines.length && match.lines.some(l => l.unit_cost == null)) {
    checks.push({ key: 'cost', level: 'warn', text: 'При някои редове няма цена с ДДС: попълнете я преди доставката.' })
  }

  // --- Already processed ---------------------------------------------------
  if (match.duplicate_of) {
    checks.push({ key: 'duplicate', level: 'bad', text: `Този документ вече е обработен: ${match.duplicate_of.label}.` })
  }


  return checks
}

/** The worst level, for the badge in the list. */
export function worstLevel(checks: Check[]): Check['level'] {
  if (checks.some(c => c.level === 'bad')) return 'bad'
  if (checks.some(c => c.level === 'warn')) return 'warn'
  return 'ok'
}
