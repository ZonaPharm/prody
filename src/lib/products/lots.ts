// Партида и срок на годност: both live on the delivery line (delivery_items), and
// every stock batch in Офис and in the stores points to its line, so the units still
// in stock tell which lots and expiry dates are on the shelves now.

export const LOT_MAX = 60

/** How many days before the expiry date a lot turns amber. */
export const EXPIRY_SOON_DAYS = 90

const pad = (n: number) => String(n).padStart(2, '0')

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoOf(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2099 || month < 1 || month > 12) return null
  if (day < 1 || day > lastDayOfMonth(year, month)) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

/**
 * What a person types as an expiry date, as YYYY-MM-DD. Packs usually say only the
 * month, so "05.2027", "5/27" and "05-2027" mean the last day of that month;
 * "31.05.2027", "31.5.27" and "2027-05-31" are full dates. Empty → null with ok;
 * anything else is not a date (ok: false).
 */
export function parseExpiry(text: string): { ok: true; iso: string | null } | { ok: false } {
  const t = text.trim()
  if (t === '') return { ok: true, iso: null }
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  if (m) {
    const iso = isoOf(Number(m[1]), Number(m[2]), Number(m[3]))
    return iso ? { ok: true, iso } : { ok: false }
  }
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(t)
  if (m) {
    const iso = isoOf(year(m[3]), Number(m[2]), Number(m[1]))
    return iso ? { ok: true, iso } : { ok: false }
  }
  m = /^(\d{1,2})[./-](\d{2}|\d{4})$/.exec(t)
  if (m) {
    const y = year(m[2])
    const mo = Number(m[1])
    if (mo < 1 || mo > 12) return { ok: false }
    const iso = isoOf(y, mo, lastDayOfMonth(y, mo))
    return iso ? { ok: true, iso } : { ok: false }
  }
  return { ok: false }
}

/**
 * Puts the dots in while someone types only digits, because a phone's number pad
 * has no dot (Владимир, 15.12.2026): 0527 → 05.27, 052027 → 05.2027,
 * 310527 → 31.05.27, 31052027 → 31.05.2027. Six digits are a month and a year
 * when the year starts with 20, else a day, a month and a short year. Text a
 * person wrote with their own short parts (5.2027) stays as typed; a comma
 * (the Bulgarian decimal pad) counts as a dot.
 */
export function expiryDots(text: string): string {
  const cleaned = text.replace(/,/g, '.').replace(/[^0-9./-]/g, '')
  const groups = cleaned.split(/[./-]/)
  if (groups.slice(0, -1).some(g => g.length !== 2)) return cleaned.slice(0, 10)
  const d = cleaned.replace(/\D/g, '').slice(0, 8)
  if (d.length <= 2) return d
  if (d.length < 6 || (d.length === 6 && d.slice(2, 4) === '20')) return `${d.slice(0, 2)}.${d.slice(2)}`
  return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`
}

/** 2027-05-31 → "05.2027" (the last day of a month reads as the month, as on the pack); else "15.05.2027". */
export function formatExpiry(iso: string): string {
  const [y, mo, d] = iso.slice(0, 10).split('-').map(Number)
  if (d === lastDayOfMonth(y, mo)) return `${pad(mo)}.${y}`
  return `${pad(d)}.${pad(mo)}.${y}`
}

export type ExpiryTone = 'expired' | 'soon' | 'ok'

/** Past the date (red), within EXPIRY_SOON_DAYS (amber), else ok. today is YYYY-MM-DD. */
export function expiryTone(iso: string, today: string): ExpiryTone {
  const day = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
  const days = Math.round((day(iso) - day(today)) / 86_400_000)
  if (days < 0) return 'expired'
  if (days <= EXPIRY_SOON_DAYS) return 'soon'
  return 'ok'
}

export const EXPIRY_TONE: Record<ExpiryTone, { box: string; text: string; word: string }> = {
  expired: { box: 'border-red-200 bg-red-50', text: 'text-red-700', word: 'изтекъл' },
  soon: { box: 'border-amber-300 bg-amber-50', text: 'text-amber-800', word: 'изтича скоро' },
  ok: { box: 'border-slate-200 bg-slate-50', text: 'text-slate-700', word: '' },
}

/** One stock batch as the catalogue reads it, with its delivery line's lot and expiry. */
export type BatchLotRow = {
  quantity_remaining: number
  store_name?: string | null
  lot_number?: string | null
  expiry_date?: string | null
}

export type LotInStock = {
  lot_number: string | null
  expiry_date: string | null
  qty: number
  stores: { store_name: string; qty: number }[]
}

/**
 * The lots still in stock: batches with units left and a lot or an expiry date,
 * one row per lot + date, soonest date first (no date last). Batches without
 * either (stock from before, or nothing typed in) are left out, so a product with
 * none shows nothing.
 */
export function lotsInStock(batches: BatchLotRow[]): LotInStock[] {
  const map = new Map<string, LotInStock>()
  for (const b of batches) {
    if (!(b.quantity_remaining > 0)) continue
    const lot = b.lot_number?.trim() || null
    const exp = b.expiry_date ? b.expiry_date.slice(0, 10) : null
    if (!lot && !exp) continue
    const key = `${lot ?? ''}|${exp ?? ''}`
    let row = map.get(key)
    if (!row) {
      row = { lot_number: lot, expiry_date: exp, qty: 0, stores: [] }
      map.set(key, row)
    }
    row.qty += b.quantity_remaining
    const name = b.store_name ?? '—'
    const s = row.stores.find(x => x.store_name === name)
    if (s) s.qty += b.quantity_remaining
    else row.stores.push({ store_name: name, qty: b.quantity_remaining })
  }
  return [...map.values()].sort((a, b) => {
    if (a.expiry_date !== b.expiry_date) {
      if (!a.expiry_date) return 1
      if (!b.expiry_date) return -1
      return a.expiry_date < b.expiry_date ? -1 : 1
    }
    return (a.lot_number ?? '').localeCompare(b.lot_number ?? '', 'bg')
  })
}

/** "Партида A123 · годен до 05.2027", or only the part that is there. */
export function lotLabel(l: { lot_number: string | null; expiry_date: string | null }): string {
  const parts: string[] = []
  if (l.lot_number) parts.push(`Партида ${l.lot_number}`)
  if (l.expiry_date) parts.push(`годен до ${formatExpiry(l.expiry_date)}`)
  const s = parts.join(' · ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export type Lot = { lot_number: string | null; expiry_date: string | null }

/** True when a batch has a delivery line (embedded as an object or a one-item list). */
export function hasDeliveryLine(item: unknown): boolean {
  return Array.isArray(item) ? item.length > 0 && item[0] != null : item != null
}

/**
 * The lot of one batch: its delivery line's, or for stock without a delivery line
 * (from before the deliveries) the product's „наличност без доставка“ values.
 */
export function batchLot(item: unknown, withoutDelivery?: Partial<Lot> | null): Lot {
  if (hasDeliveryLine(item)) return lotOf(item)
  return { lot_number: withoutDelivery?.lot_number ?? null, expiry_date: withoutDelivery?.expiry_date ?? null }
}

/** The product's values for stock without a delivery line (columns legacy_lot_number / legacy_expiry_date). */
export function withoutDeliveryLot(product: { legacy_lot_number?: string | null; legacy_expiry_date?: string | null } | null | undefined): Lot {
  return { lot_number: product?.legacy_lot_number ?? null, expiry_date: product?.legacy_expiry_date ?? null }
}

/** PostgREST embeds a to-one relation as an object, sometimes as a one-item list. */
export function lotOf(item: unknown): { lot_number: string | null; expiry_date: string | null } {
  const i = (Array.isArray(item) ? item[0] : item) as { lot_number?: string | null; expiry_date?: string | null } | null | undefined
  return { lot_number: i?.lot_number ?? null, expiry_date: i?.expiry_date ?? null }
}
