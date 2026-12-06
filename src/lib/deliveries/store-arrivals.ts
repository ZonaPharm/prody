/**
 * "Получено" on the store's "Пратки": everything that came into one store, so any
 * seller of the store sees what arrived while they were away and what they accepted.
 *
 * Two kinds of arrival:
 *  - a shipment from Офис, accepted (and signed) by someone in the store;
 *  - stock an admin put straight into the store with the old screens: "Прехвърли"
 *    from another store (transfer_in without a shipment) or "Зареди" (restock).
 *    Nobody in the store signs for those, so until now the sellers never saw them.
 *
 * Pure logic here (grouping, filters, "new for me"); the reads are in store-arrivals-data.ts.
 * No prices: sellers must not see purchase prices, so nothing here carries a cost.
 */

/** One stock_movements row put into the store by an admin (no shipment). */
export type DirectMovement = {
  type: 'transfer_in' | 'restock'
  product_id: string
  product_name: string
  quantity: number
  source_store_id: string | null
  source_store_name: string | null
  created_by: string | null
  created_by_name: string | null
  created_at: string
}

/** Several direct movements by the same person, from the same place, the same day: one card. */
export type DirectArrival = {
  kind: 'direct'
  key: string
  type: 'transfer_in' | 'restock'
  at: string
  from: string | null
  by: string | null
  by_id: string | null
  units: number
  lines: { name: string; qty: number }[]
}

/** A shipment from Офис that the store has accepted. */
export type ShipmentArrival = {
  kind: 'shipment'
  key: string
  id: string
  at: string
  received_by: string | null
}

export type Arrival = ShipmentArrival | DirectArrival

export type ArrivalFilter = 'all' | 'new' | 'mine'

export const ARRIVAL_FILTERS: { key: ArrivalFilter; label: string }[] = [
  { key: 'all', label: 'Всички' },
  { key: 'new', label: 'Ново за мен' },
  { key: 'mine', label: 'Приети от мен' },
]

export function parseArrivalFilter(v: string | undefined | null): ArrivalFilter {
  return v === 'new' || v === 'mine' ? v : 'all'
}

/** "2026-12-06" in Sofia for a timestamp: direct movements are grouped per Sofia day. */
export function sofiaDay(ts: string): string {
  return new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
}

/**
 * The old screens move one product per click, so a morning of "Прехвърли" is tens of
 * rows. Group them per (Sofia day, kind, from, who) and add up the same product.
 * The card's time is the latest movement in it. Newest first.
 */
export function groupDirect(rows: DirectMovement[]): DirectArrival[] {
  const groups = new Map<string, DirectArrival & { byProduct: Map<string, { name: string; qty: number }> }>()
  for (const r of rows) {
    if (r.quantity <= 0) continue
    const key = [sofiaDay(r.created_at), r.type, r.source_store_id ?? '-', r.created_by ?? '-'].join('|')
    let g = groups.get(key)
    if (!g) {
      g = {
        kind: 'direct', key, type: r.type, at: r.created_at,
        from: r.type === 'transfer_in' ? r.source_store_name : null,
        by: r.created_by_name, by_id: r.created_by, units: 0, lines: [], byProduct: new Map(),
      }
      groups.set(key, g)
    }
    if (r.created_at > g.at) g.at = r.created_at
    g.units += r.quantity
    const p = g.byProduct.get(r.product_id) ?? { name: r.product_name, qty: 0 }
    p.qty += r.quantity
    g.byProduct.set(r.product_id, p)
  }
  return [...groups.values()]
    .map(({ byProduct, ...g }) => ({ ...g, lines: [...byProduct.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'bg')) }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** Shipments and direct arrivals in one list, newest first. */
export function mergeArrivals(shipments: ShipmentArrival[], direct: DirectArrival[]): Arrival[] {
  return [...shipments, ...direct].sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Is this something the person has not seen in the store yet: it came after
 * `since` (the end of their previous shift) and somebody else took it in.
 */
export function isNewFor(a: Arrival, userId: string, since: string | null): boolean {
  if (!since || a.at <= since) return false
  return a.kind === 'shipment' ? a.received_by !== userId : true
}

export function filterArrivals(list: Arrival[], filter: ArrivalFilter, userId: string, since: string | null): Arrival[] {
  if (filter === 'mine') return list.filter(a => a.kind === 'shipment' && a.received_by === userId)
  if (filter === 'new') return list.filter(a => isNewFor(a, userId, since))
  return list
}

/**
 * When the person's previous shift ended: their last sale before today (Sofia).
 * Without one (new account, or never sells), the last 7 days count as new.
 */
export function previousShiftEnd(lastSaleBeforeToday: string | null, now: Date = new Date()): string {
  if (lastSaleBeforeToday) return lastSaleBeforeToday
  return new Date(now.getTime() - 7 * 86400000).toISOString()
}

/** "Прехвърлено от Офис" / "Заредено от администратор" — the card's title. */
export function directTitle(a: Pick<DirectArrival, 'type' | 'from'>): string {
  return a.type === 'restock' ? 'Заредено от администратор' : `Прехвърлено${a.from ? ` от ${a.from}` : ''}`
}

/** "Крем 4 бр., Серум 3 бр. и още 2" */
export function linesText(lines: { name: string; qty: number }[] | undefined): string {
  if (!lines?.length) return ''
  const head = lines.slice(0, 2).map(l => `${l.name} ${l.qty} бр.`).join(', ')
  return lines.length > 2 ? `${head} и още ${lines.length - 2}` : head
}

/** "2 пратки и 1 прехвърляне, 35 бр." for the "while you were away" box. */
export function newSummary(list: Arrival[], unitsOf: (a: Arrival) => number): string {
  const ships = list.filter(a => a.kind === 'shipment').length
  const direct = list.length - ships
  const parts: string[] = []
  if (ships) parts.push(`${ships} ${ships === 1 ? 'пратка' : 'пратки'}`)
  if (direct) parts.push(`${direct} ${direct === 1 ? 'прехвърляне' : 'прехвърляния'}`)
  const units = list.reduce((n, a) => n + unitsOf(a), 0)
  return `${parts.join(' и ')}, ${units} бр.`
}
