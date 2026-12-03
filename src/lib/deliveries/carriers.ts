/**
 * Courier companies a trip can go with instead of our own driver (migration
 * 20261203_courier_trips). The waybill number is typed by hand for now; later the
 * courier's API fills it in.
 */

export const CARRIERS = ['speedy', 'econt', 'pigeon'] as const
export type Carrier = (typeof CARRIERS)[number]

export const CARRIER_NAME: Record<Carrier, string> = {
  speedy: 'Спиди',
  econt: 'Еконт',
  pigeon: 'Пиджън',
}

export function isCarrier(v: unknown): v is Carrier {
  return typeof v === 'string' && (CARRIERS as readonly string[]).includes(v)
}

/** "Спиди", or "наш шофьор" for a trip without a courier. */
export function carrierName(c: string | null | undefined): string {
  return isCarrier(c) ? CARRIER_NAME[c] : 'наш шофьор'
}

/** The same rule as set_shipment_waybill: digits, Latin letters and dashes, up to 40. */
export function normaliseWaybill(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  return /^[A-Za-z0-9-]{1,40}$/.test(v) ? v : null
}

/**
 * The courier's public tracking page for a waybill. Pigeon has one tracking page
 * without the number in the address: the number is shown next to it to copy.
 */
export function trackingUrl(c: string | null | undefined, waybill: string | null | undefined): string | null {
  if (!isCarrier(c) || !waybill) return null
  const n = encodeURIComponent(waybill)
  switch (c) {
    case 'econt':
      return `https://www.econt.com/services/track-shipment/${n}`
    case 'speedy':
      return `https://www.speedy.bg/bg/track-shipment?shipmentNumber=${n}`
    case 'pigeon':
      return 'https://track.pigeonexpress.com/'
  }
}

/**
 * Where a shipment that has left is, as people read it. Our own driver: the stock is in
 * the store from sending, as before. A courier: "Изпратена" while the courier has it,
 * "Получена" once it reached the store (courier's report or the store's checklist).
 */
export type Whereabouts = 'with_driver' | 'with_courier' | 'arrived'

export function whereabouts(s: { carrier?: string | null; arrived_at?: string | null }): Whereabouts {
  if (!isCarrier(s.carrier)) return 'with_driver'
  return s.arrived_at ? 'arrived' : 'with_courier'
}

/** The label of a shipment in status 'sent' (before the checklist). */
export function sentLabel(s: { carrier?: string | null; arrived_at?: string | null }): string {
  switch (whereabouts(s)) {
    case 'with_driver': return 'На път'
    case 'with_courier': return `Изпратена · ${CARRIER_NAME[s.carrier as Carrier]}`
    case 'arrived': return 'Получена · за проверка'
  }
}
