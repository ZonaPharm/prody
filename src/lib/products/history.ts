/**
 * „История“ of one product: every change of its stock on one line, oldest to
 * newest, with when, who, where, what, and how many were left there after it.
 *
 * Two sources make up the history:
 * - stock_movements: every change since the batches came in (sales since
 *   30.08.2026, deliveries, shipments, transfers, corrections, сторно…);
 * - sales that have no 'sell' movement: the till wrote none before 30.08.2026,
 *   but those sales took the units all the same. Read from `sales`, they close
 *   the gap: together the two explain the stock in the batches to the unit
 *   (staging, 06.12.2026: 1923 of 1925 product/store pairs).
 *
 * Pure functions only: the rows come in already read (src/lib/products/history-load.ts).
 */

import { formatDeliveryNumber, formatShipmentNumber } from '@/lib/deliveries/format'

export type MovementRow = {
  id: string
  type: string
  quantity: number
  unit_cost: number | string | null
  unit_price: number | string | null
  store_id: string
  source_store_id: string | null
  sale_id: string | null
  delivery_id: string | null
  shipment_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  /** Set on the 'reversal' movements of a fix (migration 20261217). */
  fix_id?: string | null
}

export type SaleRow = {
  id: string
  store_id: string
  sold_by: string | null
  quantity: number
  sale_price: number | string | null
  payment_method: string | null
  sale_group_id: string | null
  voided: boolean | null
  voided_at: string | null
  voided_by: string | null
  created_at: string
  /** Units returned by a partial сторно: the row they were split from (migration 20261221). */
  split_from?: string | null
}

export type CorrectionRow = {
  movement_id: string | null
  reason: string | null
  old_quantity: number | null
  new_quantity: number | null
  notes: string | null
}

/** A fix of a line (stock_movement_fixes, migration 20261217). */
export type FixRow = {
  id: string
  kind: 'restock' | 'transfer' | 'correction'
  original_ids: string[]
  store_id: string
  to_store_id: string | null
  old_qty: number
  new_qty: number
  reason: string
  created_by: string | null
  created_at: string
}

export type HistoryKind =
  | 'sale'
  | 'void'
  | 'restock'
  | 'delivery'
  | 'shipment'
  | 'transfer'
  | 'correction'
  | 'delivery_cancel'
  | 'fix'
  | 'other'

/** The kinds in the filter, in the order people look for them. */
export const HISTORY_KIND_LABEL: Record<HistoryKind, string> = {
  sale: 'Продажба',
  void: 'Сторно',
  delivery: 'Доставка',
  shipment: 'Пратка към обект',
  transfer: 'Трансфер',
  restock: 'Зареждане',
  correction: 'Корекция',
  delivery_cancel: 'Отказана доставка',
  fix: 'Поправка',
  other: 'Друго',
}

export const CORRECTION_REASON_LABEL: Record<string, string> = {
  wrong_entry: 'Грешно въвеждане',
  damaged: 'Повреден продукт',
  expired: 'Изтекъл срок',
  inventory_count: 'Установено при инвентаризация',
  other: 'Друго',
}

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'в брой',
  card: 'с карта',
  transfer: 'по превод',
}

/** One store's stock change on a line. A transfer touches two stores. */
export type HistoryChange = { storeId: string; qty: number; after: number }

export type HistoryEntry = {
  key: string
  at: string
  kind: HistoryKind
  /** „Продажба“, „Доставка Д-000060“, „Пратка П-000047“… */
  title: string
  /** Who did it (the seller for a sale). */
  person: string | null
  /** Price, payment, reason, note: what else there is to say, or null. */
  detail: string | null
  /** Transfers: from → to. */
  fromStoreId: string | null
  toStoreId: string | null
  changes: HistoryChange[]
  /** Where the row leads: the delivery, the shipment's trip… */
  href: string | null
  /** The movements behind the line (empty for a sale from before 30.08.2026). */
  movementIds: string[]
  saleId: string | null
  /** A sale from before 30.08.2026, read from the sales table. */
  fromSalesTable: boolean
  /** The line can be undone or corrected (restock, transfer, correction), and what it is now. */
  fixable: Fixable | null
  /** Fixes made to this line, oldest first. */
  fixes: { person: string | null; at: string; oldQty: number; newQty: number; reason: string }[]
}

/**
 * What „Поправи“ works on. current: units of a restock or transfer, the
 * signed change of a correction, after every earlier fix of the line.
 */
export type Fixable = {
  kind: 'restock' | 'transfer' | 'correction'
  movementIds: string[]
  current: number
  storeId: string
  toStoreId: string | null
}

export type HistoryLookups = {
  userName: (id: string | null) => string | null
  deliveryNumber: (id: string) => number | null
  shipmentNumber: (id: string) => number | null
  /** Trip of a shipment, for the link. */
  shipmentTrip: (id: string) => string | null
  receiptNumber: (saleGroupId: string | null) => string | null
}

export type StockGap = { storeId: string; history: number; actual: number }

export type ProductHistory = {
  /** Newest first. */
  entries: HistoryEntry[]
  /** Stores where the history does not add up to the units in the batches. */
  gaps: StockGap[]
  /** Units in the batches now, per store id. */
  stockNow: Record<string, number>
}

const num = (v: number | string | null | undefined): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const money = (v: number | null) =>
  v == null ? null : `${v.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`

/**
 * A function moves one product through several batches, one movement per
 * batch, all at the same moment (now() is the start of the transaction). They
 * are one thing to the person reading: one line.
 */
function groupKey(m: MovementRow): string {
  return [m.created_at, m.type, m.store_id, m.source_store_id ?? '', m.sale_id ?? '', m.delivery_id ?? '',
    m.shipment_id ?? '', m.created_by ?? '', m.notes ?? ''].join('|')
}

/** The two halves of a transfer (out of A to B, into B from A) share this key. */
function transferKey(m: MovementRow): string {
  const out = m.type === 'transfer_out'
  const from = out ? m.store_id : m.source_store_id
  const to = out ? m.source_store_id : m.store_id
  return [m.created_at, from ?? '', to ?? '', m.delivery_id ?? '', m.shipment_id ?? '', m.created_by ?? ''].join('|')
}

/** Seconds apart the two halves of a transfer written from the browser can be. */
const OLD_TRANSFER_GAP_S = 10

/**
 * Transfers before 10.11.2026 were written from the browser, the two halves in
 * separate calls, a second or two apart (staging: 460 of 483). Join each half
 * that has no partner at the same moment with the nearest unused other half:
 * same stores the other way round, same person, same units, within seconds.
 */
function pairOldTransfers(groups: Map<string, MovementRow[]>): void {
  type Half = { key: string; rows: MovementRow[]; t: number; from: string; to: string; who: string; units: number }
  const halves = (type: string): Half[] => {
    const out: Half[] = []
    for (const [key, rows] of groups) {
      if (!key.startsWith('T|') || rows.some(r => r.type !== type)) continue
      const r = rows[0]
      const isOut = type === 'transfer_out'
      out.push({
        key, rows, t: Date.parse(r.created_at),
        from: (isOut ? r.store_id : r.source_store_id) ?? '',
        to: (isOut ? r.source_store_id : r.store_id) ?? '',
        who: r.created_by ?? '',
        units: Math.abs(rows.reduce((s, x) => s + x.quantity, 0)),
      })
    }
    return out
  }
  const outs = halves('transfer_out')
  const ins = halves('transfer_in')
  const used = new Set<string>()
  for (const o of outs) {
    let best: Half | null = null
    for (const i of ins) {
      if (used.has(i.key) || i.from !== o.from || i.to !== o.to || i.who !== o.who || i.units !== o.units) continue
      const gap = Math.abs(i.t - o.t)
      if (gap > OLD_TRANSFER_GAP_S * 1000) continue
      if (!best || gap < Math.abs(best.t - o.t)) best = i
    }
    if (!best) continue
    used.add(best.key)
    groups.set(o.key, [...o.rows, ...best.rows])
    groups.delete(best.key)
  }
}

type Draft = Omit<HistoryEntry, 'changes' | 'fixable' | 'fixes'> & {
  deltas: { storeId: string; qty: number }[]
  order: number
  /** Set on lines „Поправи“ works on. */
  fixKind?: Fixable['kind'] | null
}

function joinDetail(parts: (string | null | undefined | false)[]): string | null {
  const list = parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
  return list.length > 0 ? list.join(' · ') : null
}

export function buildProductHistory(input: {
  movements: MovementRow[]
  sales: SaleRow[]
  corrections: CorrectionRow[]
  fixes?: FixRow[]
  /** Units in the batches now, per store. */
  stockNow: Map<string, number>
  lookups: HistoryLookups
}): ProductHistory {
  const { movements, sales, corrections, stockNow, lookups } = input
  const fixes = input.fixes ?? []
  const fixById = new Map(fixes.map(f => [f.id, f]))
  const saleById = new Map(sales.map(s => [s.id, s]))
  const correctionByMovement = new Map<string, CorrectionRow>()
  for (const c of corrections) if (c.movement_id) correctionByMovement.set(c.movement_id, c)

  const drafts: Draft[] = []

  // 1. Movements, one line per group; the two halves of a transfer on one line.
  const groups = new Map<string, MovementRow[]>()
  for (const m of movements) {
    const k = m.fix_id
      ? `F|${m.fix_id}`
      : m.type === 'transfer_out' || m.type === 'transfer_in' ? `T|${transferKey(m)}` : `M|${groupKey(m)}`
    const list = groups.get(k)
    if (list) list.push(m)
    else groups.set(k, [m])
  }
  pairOldTransfers(groups)

  const salesWithMovement = new Set<string>()
  for (const m of movements) if (m.type === 'sell' && m.sale_id) salesWithMovement.add(m.sale_id)
  // Rows with units returned later by a partial сторно (their units left with this row's sale).
  const partlyVoided = new Set<string>()
  for (const s of sales) if (s.split_from) partlyVoided.add(s.split_from)

  for (const [k, rows] of groups) {
    const first = rows[0]
    const ids = rows.map(r => r.id)
    const deltas = new Map<string, number>()
    for (const r of rows) deltas.set(r.store_id, (deltas.get(r.store_id) ?? 0) + r.quantity)
    const deltaList = [...deltas].map(([storeId, qty]) => ({ storeId, qty }))
    const person = lookups.userName(first.created_by)
    const deliveryNo = first.delivery_id ? lookups.deliveryNumber(first.delivery_id) : null
    const shipmentNo = first.shipment_id ? lookups.shipmentNumber(first.shipment_id) : null
    const deliveryHref = first.delivery_id ? `/deliveries/${first.delivery_id}` : null
    const tripId = first.shipment_id ? lookups.shipmentTrip(first.shipment_id) : null
    const shipmentHref = tripId ? `/deliveries/trips/${tripId}` : deliveryHref
    const base = {
      key: k,
      at: first.created_at,
      person,
      fromStoreId: null as string | null,
      toStoreId: null as string | null,
      movementIds: ids,
      saleId: null as string | null,
      fromSalesTable: false,
      fixKind: null as Fixable['kind'] | null,
      order: drafts.length,
    }

    if (k.startsWith('F|')) {
      const fix = fixById.get(first.fix_id ?? '')
      const lost = deltaList.find(d => d.qty < 0)?.storeId ?? null
      const got = deltaList.find(d => d.qty > 0)?.storeId ?? null
      const twoStores = deltaList.length > 1
      drafts.push({
        ...base,
        kind: 'fix',
        title: 'Поправка',
        detail: joinDetail([
          fix && `${FIX_WHAT[fix.kind]}: ${fix.old_qty} → ${fix.new_qty}${fix.new_qty === 0 ? ' (отменено)' : ''}`,
          fix?.reason ?? first.notes,
        ]),
        fromStoreId: twoStores ? lost : null,
        toStoreId: twoStores ? got : null,
        href: null,
        deltas: deltaList,
      })
      continue
    }

    if (k.startsWith('T|')) {
      const out = rows.find(r => r.type === 'transfer_out')
      const inn = rows.find(r => r.type === 'transfer_in')
      const from = out?.store_id ?? inn?.source_store_id ?? null
      const to = inn?.store_id ?? out?.source_store_id ?? null
      const viaShipment = first.shipment_id != null
      drafts.push({
        ...base,
        kind: viaShipment ? 'shipment' : 'transfer',
        title: viaShipment ? `Пратка ${formatShipmentNumber(shipmentNo)}`.trim() : 'Трансфер',
        detail: joinDetail([
          deliveryNo != null && `от доставка ${formatDeliveryNumber(deliveryNo)}`,
          rows.find(r => r.notes)?.notes,
          !out && 'липсва изходящата половина',
          !inn && 'липсва входящата половина',
        ]),
        fromStoreId: from,
        toStoreId: to,
        href: viaShipment ? shipmentHref : null,
        fixKind: out && inn && !viaShipment && !first.delivery_id ? 'transfer' : null,
        deltas: deltaList,
      })
      continue
    }

    switch (first.type) {
      case 'sell': {
        const sale = first.sale_id ? saleById.get(first.sale_id) : undefined
        const price = num(sale?.sale_price ?? first.unit_price)
        const receipt = lookups.receiptNumber(sale?.sale_group_id ?? null)
        drafts.push({
          ...base,
          kind: 'sale',
          title: 'Продажба',
          person: lookups.userName(sale?.sold_by ?? first.created_by),
          detail: joinDetail([
            price != null && `${money(price)} за бр.`,
            sale?.payment_method && PAYMENT_LABEL[sale.payment_method],
            receipt && `бон ${receipt}`,
            sale?.voided && 'сторнирана по-късно',
            !sale?.voided && first.sale_id && partlyVoided.has(first.sale_id) && 'част сторнирана по-късно',
          ]),
          saleId: first.sale_id,
          href: null,
          deltas: deltaList,
        })
        break
      }
      case 'void': {
        const sale = first.sale_id ? saleById.get(first.sale_id) : undefined
        drafts.push({
          ...base,
          kind: 'void',
          title: 'Сторно',
          detail: joinDetail([
            sale && `продажба от ${sale.created_at.slice(8, 10)}.${sale.created_at.slice(5, 7)}.${sale.created_at.slice(0, 4)}`,
            sale && lookups.userName(sale.sold_by) && `продавач ${lookups.userName(sale.sold_by)}`,
            sale?.split_from && 'частично сторно',
            first.notes,
          ]),
          saleId: first.sale_id,
          href: null,
          deltas: deltaList,
        })
        break
      }
      case 'restock': {
        const cost = num(first.unit_cost)
        drafts.push({
          ...base,
          kind: first.delivery_id ? 'delivery' : 'restock',
          title: first.delivery_id ? `Доставка ${formatDeliveryNumber(deliveryNo)}` : 'Зареждане',
          detail: joinDetail([cost != null && cost > 0 && `доставна ${money(cost)}`, first.delivery_id ? null : first.notes]),
          href: deliveryHref,
          fixKind: first.delivery_id ? null : 'restock',
          deltas: deltaList,
        })
        break
      }
      case 'correction': {
        const c = rows.map(r => correctionByMovement.get(r.id)).find(Boolean)
        drafts.push({
          ...base,
          kind: 'correction',
          title: first.shipment_id
            ? `Корекция по пратка ${formatShipmentNumber(shipmentNo)}`
            : first.delivery_id
              ? `Корекция по доставка ${formatDeliveryNumber(deliveryNo)}`
              : 'Корекция',
          detail: joinDetail([
            c?.reason && (CORRECTION_REASON_LABEL[c.reason] ?? c.reason),
            c && c.old_quantity != null && c.new_quantity != null && `беше ${c.old_quantity}, стана ${c.new_quantity}`,
            c?.notes ?? first.notes,
          ]),
          href: first.shipment_id ? shipmentHref : deliveryHref,
          fixKind: first.shipment_id || first.delivery_id ? null : 'correction',
          deltas: deltaList,
        })
        break
      }
      case 'delivery_cancel':
        drafts.push({
          ...base,
          kind: 'delivery_cancel',
          title: `Отказана доставка ${formatDeliveryNumber(deliveryNo)}`,
          detail: joinDetail([first.notes]),
          href: deliveryHref,
          deltas: deltaList,
        })
        break
      case 'client_dispatch':
        drafts.push({
          ...base,
          kind: 'other',
          title: first.notes || 'Изписване към клиент',
          detail: null,
          href: '/deliveries/client-dispatch',
          deltas: deltaList,
        })
        break
      default:
        drafts.push({
          ...base,
          kind: 'other',
          title: first.type,
          detail: joinDetail([first.notes]),
          href: deliveryHref,
          deltas: deltaList,
        })
    }
  }

  // 2. Sales with no 'sell' movement (before 30.08.2026): they took the units too.
  for (const s of sales) {
    if (salesWithMovement.has(s.id)) continue
    // Returned by a partial сторно: the units left with the original row's 'sell'
    // movement. Only a split of an old sale (no movement) took them here.
    if (s.split_from && salesWithMovement.has(s.split_from)) continue
    const price = num(s.sale_price)
    drafts.push({
      key: `S|${s.id}`,
      at: s.created_at,
      kind: 'sale',
      title: 'Продажба',
      person: lookups.userName(s.sold_by),
      detail: joinDetail([
        price != null && `${money(price)} за бр.`,
        s.payment_method && PAYMENT_LABEL[s.payment_method],
        lookups.receiptNumber(s.sale_group_id) && `бон ${lookups.receiptNumber(s.sale_group_id)}`,
        s.voided && 'сторнирана по-късно',
        !s.voided && partlyVoided.has(s.id) && 'част сторнирана по-късно',
      ]),
      fromStoreId: null,
      toStoreId: null,
      href: null,
      movementIds: [],
      saleId: s.id,
      fromSalesTable: true,
      fixKind: null,
      order: drafts.length,
      deltas: [{ storeId: s.store_id, qty: -s.quantity }],
    })
  }

  // 3. Oldest first, a running count per store.
  drafts.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order))
  const running = new Map<string, number>()
  const entries: HistoryEntry[] = drafts.map(({ deltas, ...rest }) => {
    const { order: _order, fixKind, ...d } = rest // eslint-disable-line @typescript-eslint/no-unused-vars
    const changes = deltas.map(({ storeId, qty }) => {
      const after = (running.get(storeId) ?? 0) + qty
      running.set(storeId, after)
      return { storeId, qty, after }
    })
    // A transfer reads from → to.
    if (d.fromStoreId || d.toStoreId) {
      changes.sort((a, b) => (a.storeId === d.fromStoreId ? -1 : b.storeId === d.fromStoreId ? 1 : 0))
    }
    // Fixes of this line, and what it is now.
    const lineFixes = d.movementIds.length > 0
      ? fixes.filter(f => f.original_ids.some(id => d.movementIds.includes(id))).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      : []
    let fixable: Fixable | null = null
    if (fixKind) {
      const original = fixKind === 'transfer'
        ? (changes.find(c => c.storeId === d.toStoreId)?.qty ?? 0)
        : changes.reduce((sum, c) => sum + c.qty, 0)
      fixable = {
        kind: fixKind,
        movementIds: d.movementIds,
        current: lineFixes.length > 0 ? lineFixes[lineFixes.length - 1].new_qty : original,
        storeId: fixKind === 'transfer' ? (d.fromStoreId ?? '') : (changes[0]?.storeId ?? ''),
        toStoreId: fixKind === 'transfer' ? d.toStoreId : null,
      }
    }
    return {
      ...d,
      changes,
      fixable,
      fixes: lineFixes.map(f => ({ person: lookups.userName(f.created_by), at: f.created_at, oldQty: f.old_qty, newQty: f.new_qty, reason: f.reason })),
    }
  })

  const gaps: StockGap[] = []
  const storeIds = new Set([...running.keys(), ...stockNow.keys()])
  for (const storeId of storeIds) {
    const history = running.get(storeId) ?? 0
    const actual = stockNow.get(storeId) ?? 0
    if (history !== actual) gaps.push({ storeId, history, actual })
  }

  return { entries: entries.reverse(), gaps, stockNow: Object.fromEntries(stockNow) }
}

const FIX_WHAT: Record<FixRow['kind'], string> = {
  restock: 'зареждане',
  transfer: 'трансфер',
  correction: 'корекция',
}

/** „в Офис“, „във Варна“: във before в and ф. */
export function inStore(name: string, capital = false): string {
  const vav = /^[вфВФ]/.test(name)
  return `${capital ? 'В' : 'в'}${vav ? 'ъв' : ''} ${name}`
}

/** What a fix to newQty will do, in one sentence, and whether it cannot go through. */
export function fixPreview(
  fix: Fixable,
  newQty: number,
  stockNow: Record<string, number>,
  storeName: (id: string | null) => string,
): { change: number; text: string; blocked: boolean } {
  const change = newQty - fix.current
  if (!Number.isInteger(newQty) || ((fix.kind === 'restock' || fix.kind === 'transfer') && newQty < 0)) {
    return { change: 0, text: 'Бройката трябва да е цяло число, 0 или повече.', blocked: true }
  }
  if (change === 0) return { change, text: `Бройката вече е ${fix.current}: няма какво да се поправи.`, blocked: true }

  const units = Math.abs(change)
  // The store the units leave, if any, and what it holds now.
  let from: string | null
  let text: string
  if (fix.kind === 'transfer') {
    if (change < 0) {
      from = fix.toStoreId
      text = `Ще се върнат ${units} бр. от ${storeName(fix.toStoreId)} ${inStore(storeName(fix.storeId))}.`
    } else {
      from = fix.storeId
      text = `Ще се преместят още ${units} бр. от ${storeName(fix.storeId)} ${inStore(storeName(fix.toStoreId))}.`
    }
  } else if (change < 0) {
    from = fix.storeId
    text = `Ще се извадят ${units} бр. от ${storeName(fix.storeId)}.`
  } else {
    from = null
    text = `Ще се добавят ${units} бр. ${inStore(storeName(fix.storeId))}.`
  }
  if (from) {
    const have = stockNow[from] ?? 0
    if (have < units) {
      return {
        change,
        text: `${inStore(storeName(from), true)} има ${have} бр., а поправката трябва да вземе ${units}. Част от стоката вече е продадена или изпратена: пребройте я и направете ревизия.`,
        blocked: true,
      }
    }
    text += ` Сега там има ${have} бр.`
  }
  return { change, text, blocked: false }
}

/** The filter on the screen. Empty fields are off. */
export type HistoryFilter = { storeId?: string; kind?: HistoryKind | ''; from?: string; to?: string }

/** Sofia calendar day of a timestamp, YYYY-MM-DD. */
export function sofiaDay(iso: string): string {
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
}

export function filterHistory(entries: HistoryEntry[], f: HistoryFilter): HistoryEntry[] {
  return entries.filter(e => {
    if (f.storeId && !e.changes.some(c => c.storeId === f.storeId)) return false
    if (f.kind && e.kind !== f.kind) return false
    if (f.from || f.to) {
      const day = sofiaDay(e.at)
      if (f.from && day < f.from) return false
      if (f.to && day > f.to) return false
    }
    return true
  })
}
