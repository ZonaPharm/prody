import type { PigeonKeys } from './keys'
import { CourierError, type CourierClient, type CourierOffice, type CreateInput, type Party, type PickupInput, type TrackResult } from './types'

/**
 * Пиджън Експрес through its REST API v1 (https://api-docs.pigeonexpress.com/,
 * OpenAPI 1.0.34; sandbox at api-demo.pigeonexpress.com). Every call carries the
 * X-API-Key and X-API-Secret headers. Errors are read by HTTP status and the
 * `errors` keys, never by the text, as their documentation asks; the text is only shown.
 *
 * Addresses: a town is Пиджън's city id (looked up by post code, then by name), and
 * the street goes as free text in `additional_info`, as their own WooCommerce plugin does.
 */

const TIMEOUT_MS = 20_000
/** Towns and offices change rarely; kept for six hours per server instance. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const cityCache = new Map<string, { at: number; id: number | null }>()
const officeCache = new Map<string, { at: number; offices: CourierOffice[] }>()

/** Their code for "delivered to the receiver". An office or a locker is NOT delivered: the parcel waits there. */
export const PIGEON_DELIVERED = 'shipment_delivered_to_recipient'

/**
 * Box size, cm. Пиджън wants each package's size; our boxes have none in Prody,
 * so all are taken as this usual pharmacy carton. PIGEON_BOX_CM="40x30x30" overrides.
 */
const DEFAULT_BOX_CM = { length: 40, width: 30, height: 30 }

type Fetch = typeof fetch

/** "0888 123 456" → "359888123456", the way Пиджън's own plugin sends Bulgarian phones. */
export function pigeonPhone(phone: string): string {
  let d = phone.replace(/\D+/g, '')
  if (d.startsWith('00359')) d = d.slice(2)
  if ((d.length === 9 || d.length === 10) && d.startsWith('0')) d = '359' + d.slice(1)
  if (d.length === 9 && (d[0] === '8' || d[0] === '9')) d = '359' + d
  return d
}

/** "40x30x30" → box size; anything else → the default. */
export function boxSize(text: string | undefined): { length: number; width: number; height: number } {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[xх×*]\s*(\d+(?:\.\d+)?)\s*[xх×*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(text ?? '')
  if (!m) return DEFAULT_BOX_CM
  const [length, width, height] = [m[1], m[2], m[3]].map(Number)
  return length > 0 && width > 0 && height > 0 ? { length, width, height } : DEFAULT_BOX_CM
}

/** The boxes as Пиджън's packages: the weight shared evenly, at least 0.1 kg each. */
export function packagesOf(parcels: number, weightKg: number, box = DEFAULT_BOX_CM) {
  const n = Math.max(1, Math.floor(parcels))
  const each = Math.max(0.1, Math.round((weightKg / n) * 100) / 100)
  return Array.from({ length: n }, () => ({ weight: each, ...box }))
}

/** A 422 says why per field; the messages are already in Bulgarian. */
export function pigeonErrorText(body: any): string {
  const parts: string[] = []
  const errors = body?.errors
  if (errors && typeof errors === 'object' && !Array.isArray(errors)) {
    for (const list of Object.values(errors)) {
      for (const m of Array.isArray(list) ? list : [list]) {
        if (typeof m === 'string' && m.trim() && !parts.includes(m.trim())) parts.push(m.trim())
      }
    }
  }
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  if (parts.length === 0 && message) parts.push(message)
  return parts.length ? parts.join('; ') : 'неизвестна грешка'
}

/** "гр. Варна" → "варна", for comparing town names. */
const townKey = (name: string) => name.trim().toLowerCase().replace(/^(гр\.|град|с\.|село)\s*/u, '').replace(/\s+/g, ' ')

export function pigeonClient(keys: PigeonKeys, fetchImpl: Fetch = fetch, env: Record<string, string | undefined> = process.env): CourierClient {
  const box = boxSize(env.PIGEON_BOX_CM)
  const headers = { 'X-API-Key': keys.apiKey, 'X-API-Secret': keys.apiSecret, Accept: 'application/json' }

  async function send(path: string, init: { method?: string; body?: unknown; accept?: string } = {}): Promise<Response> {
    let res: Response
    try {
      res = await fetchImpl(`${keys.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          ...headers,
          ...(init.accept ? { Accept: init.accept } : {}),
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      throw new CourierError(`Пиджън не отговаря${e instanceof Error && e.name === 'TimeoutError' ? ' (изтече времето)' : ''}. Опитайте пак или въведете товарителницата на ръка.`)
    }
    if (res.ok) return res
    let json: any = null
    try {
      json = await res.json()
    } catch {
      // not JSON
    }
    if (res.status === 401) {
      // As their plugin does: say which environment the keys were tried against.
      // Their own words go along (missing vs invalid), and the key length: a key and a
      // secret pasted into the wrong boxes or cut short show there. Nothing of the key itself.
      const demo = keys.baseUrl.includes('api-demo.')
      const said = typeof json?.message === 'string' && json.message.trim() ? ` Пиджън: „${json.message.trim()}“.` : ''
      const lengths = ` (ключ ${keys.apiKey.length} знака, секрет ${keys.apiSecret.length} знака)`
      throw new CourierError((demo
        ? 'Пиджън не прие ключа в тестовата среда (PIGEON_DEMO=1). Ако ключовете са за реалната, махнете PIGEON_DEMO; иначе проверете PIGEON_API_KEY и PIGEON_API_SECRET'
        : 'Пиджън не прие ключа в реалната среда. Ако ключовете са тестови, добавете PIGEON_DEMO=1; иначе проверете PIGEON_API_KEY и PIGEON_API_SECRET') + lengths + '.' + said)
    }
    if (res.status === 409) throw new CourierError('Пиджън още обработва същата заявка. Изчакайте няколко секунди и опитайте пак.')
    if (res.status === 429) throw new CourierError('Пиджън: твърде много заявки. Опитайте след минута.')
    throw new CourierError(`Пиджън: ${json ? pigeonErrorText(json) : `грешка ${res.status}`}`)
  }

  async function call<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const res = await send(path, init)
    try {
      return (await res.json()) as T
    } catch {
      throw new CourierError('Пиджън върна неразбираем отговор')
    }
  }

  /** Пиджън's id of a town: by post code first, then by name. */
  async function cityId(city: string, postCode: string): Promise<number> {
    const key = `${keys.baseUrl}|${townKey(city)}|${postCode.trim()}`
    const hit = cityCache.get(key)
    if (hit && Date.now() - hit.at < CACHE_TTL_MS && hit.id) return hit.id
    const want = townKey(city)
    const pick = (rows: any[]): number | null => {
      const named = rows.filter(r => townKey(String(r?.name ?? '')) === want)
      const list = named.length ? named : postCode.trim() && rows.length === 1 ? rows : []
      const town = list.find(r => r?.type === 'град') ?? list[0]
      return typeof town?.id === 'number' ? town.id : null
    }
    let id: number | null = null
    if (postCode.trim()) {
      const out = await call(`/cities?postal_code=${encodeURIComponent(postCode.trim())}&per_page=100`)
      id = pick(Array.isArray(out?.data) ? out.data : [])
    }
    if (!id && want) {
      const out = await call(`/cities?name=${encodeURIComponent(city.trim())}&per_page=100`)
      id = pick(Array.isArray(out?.data) ? out.data : [])
    }
    if (!id) throw new CourierError(`Пиджън не познава град ${city}${postCode ? ` (п.к. ${postCode})` : ''}. Проверете града и пощенския код (Настройки → Магазини).`)
    cityCache.set(key, { at: Date.now(), id })
    return id
  }

  async function addressOf(p: Party) {
    return {
      city_id: await cityId(p.city, p.postCode),
      // No street id: the street and number go as text (at least 3 letters).
      additional_info: p.street.length >= 3 ? p.street : `${p.street} ${p.city}`.trim(),
      postal_code: p.postCode || null,
      contact_name: p.contact || null,
      contact_phone: p.phone ? pigeonPhone(p.phone) : null,
    }
  }

  return {
    carrier: 'pigeon',

    async createWaybill(input: CreateInput) {
      const officeId = input.dropoffOffice ? Number(input.dropoffOffice) : null
      if (officeId !== null && !Number.isInteger(officeId)) {
        throw new CourierError('Изберете отново офиса на Пиджън, където ще занесете кашоните („Предаване“)')
      }
      const body = {
        receiver_name: input.receiver.name,
        receiver_phone: pigeonPhone(input.receiver.phone),
        ...(officeId !== null
          ? { pickup_type: 'office', pickup_office_id: officeId }
          : { pickup_type: 'address', pickup_address: await addressOf(input.sender) }),
        delivery_type: 'address',
        delivery_address: await addressOf(input.receiver),
        packages: packagesOf(input.parcels, input.weightKg, box),
        inventory_items: [{ description: input.description.slice(0, 200), quantity: Math.max(1, Math.floor(input.parcels)) }],
        service_type: 'standard',
        who_pays: 'sender',
        external_reference: input.reference.slice(0, 100),
      }
      // The price first: it checks the whole request without creating anything.
      const quote = await call('/shipments/calculate', { method: 'POST', body })
      const out = await call('/shipments', { method: 'POST', body })
      const number = out?.data?.reference_number
      if (!number) throw new CourierError('Пиджън не върна номер на товарителница')
      const price = quote?.data?.total_price
      return {
        number: String(number),
        price: typeof price === 'number' ? price : null,
        currency: typeof quote?.data?.currency === 'string' ? quote.data.currency : null,
      }
    },

    async cancelWaybill(number: string) {
      await call(`/shipments/${encodeURIComponent(number)}/cancel`, { method: 'POST' })
    },

    async label(number: string) {
      // A4: the label on a page for an ordinary office printer.
      const res = await send(`/shipments/${encodeURIComponent(number)}/label?format=a4`, { accept: 'application/pdf' })
      const type = res.headers.get('content-type') ?? ''
      if (!type.includes('pdf') && !type.includes('octet-stream')) throw new CourierError('Пиджън не върна етикет за тази товарителница')
      return { pdf: await res.arrayBuffer() }
    },

    async track(numbers: string[]): Promise<TrackResult[]> {
      const rows: TrackResult[] = []
      for (let i = 0; i < numbers.length; i += 100) {
        const out = await call('/shipments/track/bulk', { method: 'POST', body: { references: numbers.slice(i, i + 100) } })
        const data = out?.data && typeof out.data === 'object' ? out.data : {}
        for (const [ref, s] of Object.entries<any>(data)) {
          if (!s?.found) continue
          const events: any[] = Array.isArray(s.tracking) ? s.tracking : []
          const last = events.reduce<any>((a, e) => (!a || String(e?.created_at ?? '') >= String(a?.created_at ?? '') ? e : a), null)
          const delivered = s.status_code === PIGEON_DELIVERED
          const at = (delivered ? s.delivery_date : null) ?? last?.created_at ?? null
          rows.push({
            number: String(s.reference_number ?? ref),
            status: String(s.status ?? last?.status ?? ''),
            delivered,
            at: at ? new Date(at).toISOString() : null,
          })
        }
      }
      return rows
    },

    async offices(city: string): Promise<CourierOffice[]> {
      const key = `${keys.baseUrl}|${townKey(city)}`
      const hit = officeCache.get(key)
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.offices
      const query = city.trim() ? `&city_id=${await cityId(city, '')}` : ''
      const offices: CourierOffice[] = []
      for (let page = 1; page <= 20; page++) {
        const out = await call(`/offices?type=office&per_page=100&page=${page}${query}`)
        for (const o of Array.isArray(out?.data) ? out.data : []) {
          if (typeof o?.id !== 'number') continue
          offices.push({ code: String(o.id), name: String(o.name ?? o.id), address: String(o.address ?? '').replace(/\s+/g, ' ').trim() })
        }
        if (!out?.meta?.last_page || page >= out.meta.last_page) break
      }
      officeCache.set(key, { at: Date.now(), offices })
      return offices
    },

    async requestPickup(input: PickupInput) {
      const out = await call('/courier-requests', {
        method: 'POST',
        body: {
          pickup_city_id: await cityId(input.sender.city, input.sender.postCode),
          pickup_additional_info: input.sender.street,
          requested_pickup_date: input.date,
          requested_pickup_time_type: 'interval',
          requested_pickup_time_from: input.from,
          requested_pickup_time_to: input.to,
          contact_name: input.sender.contact || undefined,
          contact_phone: input.sender.phone ? pigeonPhone(input.sender.phone) : undefined,
          company_name: input.sender.name,
          shipment_references: input.numbers,
          package_type: 'standard',
          estimated_weight: input.weightKg,
        },
      })
      const id = out?.data?.request_number
      const status = out?.data?.status?.code
      const warning = status === 'courier_request_no_zone_courier' ? String(out?.data?.status?.name ?? 'Няма куриер за този район') : null
      return { id: id ? String(id) : null, warning }
    },
  }
}
